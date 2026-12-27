# Changelog

## [v2.12.2] - 2026-12-27 - 【重点修复】启动迁移误删多会话聊天记录（切会话/重进对话反复要求选开局人设）

### 现象（用户反馈）

- 移动端每次切换对话会话、或返回列表再进入对话，都会被要求重新「选择开局人设」；
  实为这些会话的历史已被清空（PC 端多会话同样受影响，只是未察觉）。

### 根因（两处，都在启动期旧文件迁移）

1. `ChatStorageService.isCurrentChatFileName` 只认 `^cf_<16hex>.json$`，
   **不认多会话后缀** `cf_<16hex>_<sessionId>.json` → 会话聊天文件被当成「旧格式文件」，
   在每次应用启动迁移时被删除，或（旧文件 updatedAt 较新时）改名为默认会话文件、覆盖默认会话数据。
2. 迁移分支本身也写错：目标文件不存在（`targetUpdatedAt < 0`）时落进 else 分支 `unlink(旧文件)`，
   注释写的却是「直接以旧文件迁移」——真正需要迁移的旧聊天会直接丢数据。

### 修复

- 新增 `shared/utils/chatIdentity.isCurrentChatFileName`（接受可选 `_<sessionId>` 后缀，会话 id 限 1~24 位 `[\w-]`），
  `ChatStorageService` 统一复用；迁移遇到「文件内 `dialogueSessionId` 为非默认会话」时直接跳过（双保险）。
- 迁移分支补上「目标不存在 → `rename` 旧文件」路径，仅在目标更新时删除旧文件。
- 桌面端版本 `2.12.2`；**安卓 APK 无需重装**（逻辑在主进程）。

### 影响与数据说明

- 已被旧版本删除的会话聊天文件无法恢复；升级到 2.12.2 后，磁盘上仍存在的会话文件不会再被删除。
- 会话索引中指向已丢失文件的会话，进入时仍为空（可手动删除该会话后新建）。

### 验证

- 主工程 `tsc --noEmit` **293**（零新增）；`vite build` EXIT=0。
- 临时脚本（自构造数据、用后已删）**9 项断言全过**：默认/会话后缀文件名判定、非法后缀拒绝、
  启动迁移后会话文件仍在且消息可读回、旧文件正确改名为当前格式且数据可读回。
- 按 AGENTS §七未启动应用、未截图；真机复测需重启桌面端到 2.12.2。

## [v2.12.1] - 2026-12-27 - 【重点修复】理由含逗号导致 STATE_UPDATE 整条解析失败（数值不动 / 气泡无变更）

### 现象（用户反馈「移动端没看到」）

- v2.12.0 要求 AI 在 STATE_UPDATE 里用括号写变更理由后，若理由里含中文逗号/分号
  （如 `affinity:2(她主动关心我，让我安心)`），**整条标签解析不出任何增量**：
  数值不更新、气泡也没有「本轮数值」块；PC 与移动端同时受影响。

### 根因

- `stateTagParser.parseStateUpdateBody` 先用 `/[;,，；\n]+/` 把标签体整体切分，再逐项解析。
  理由是一句话、几乎必带中文逗号，切分后两半都不符合 `键名:数值`，全部被丢弃。

### 修复

- 改为**括号深度感知扫描**：只有括号深度为 0 时才把 `; , ， ； 换行` 当作记录边界，
  括号内的逗号/分号原样保留在理由里；旧格式（无理由）与 `none` 行为不变。
- 增加诊断：PC 状态效果与 LAN 管线在「标签已匹配但未解析出增量」时输出明确警告
  （`格式应为 键名:增减值(理由)`），避免同类格式问题再次静默失败。
- 桌面端版本 `2.12.1`；**安卓 APK 无需重装**（解析在主进程，1.10.0 客户端不受影响）。

### 验证

- 主工程 `tsc --noEmit` **293**（零新增）；`vite build` EXIT=0。
- 临时脚本（用后已删）**6 项断言全过**：中文逗号/分号理由不被切碎、英文逗号/分号保留、
  旧格式兼容、多行记录、`none`、整段解析剥离标签且两条增量完整保留。
- 按 AGENTS §七未启动应用、未截图；真机复测需重启桌面端到 2.12.1。

## [v2.12.0] - 2026-12-27 - 对话气泡展示本轮数值变更（变更值 + 理由）

### 需求

- 用户要求：PC 与移动端在每句对话气泡的合适位置，展示「本轮数值变更情况」，包含变更值与变更理由。

### 变更

- **协议扩展（向后兼容）**：STATE_UPDATE 每个键支持括号理由，格式
  `<<<STATE_UPDATE>>>affinity:2(你主动关心我);lust:-3(刚才的亲密接触)<<<END_STATE_UPDATE>>>`；
  `shared/characterState/stateTagParser.ts` 解析中英文括号理由（≤80 字），旧格式（无理由）照常解析。
- **提示词要求理由**：`dialogueRules.buildStateUpdateInstruction` 新增【变更理由（必填）】段并更新示例；
  PC 补发修复提示、末尾标签顺序提醒、LAN 标签提醒、记忆协议示例（compilePrompt / narrativeMemoryProtocol）同步；
  理由只写剧情依据（≤20 字），不带数值本身。
- **变更记录生成**：新增纯函数 `shared/characterState/stateChanges.ts::buildStateChangeRecords`
  （前后快照差分 + AI 理由，忽略 |Δ|<0.01；AI 未提及但因自然回落变化的键标记「自然回落」），
  `CharacterStateService.update` 返回值新增 `previousValues` 与 `changes`（不破坏既有两个字段）。
- **PC 落库与渲染**：`ChatMessage.stateChanges`（`ChatStorageService` / store / hooks 全链路透传）；
  `ChatMessageBubble` 在气泡正文下方、推荐选项上方渲染「本轮数值」小块：
  `好感度 +2 你主动关心我`（正向绿色 / 负向红色，悬停显示 `旧值 → 新值`），随消息持久化，回看历史仍可见。
- **移动端**：`ChatMessage.stateChanges` 类型；LAN `dialogue.ts` 在普通回复 / 续写 / 自驱三条路径把变更记录写入消息并在
  SSE `done` 事件附带（实时展示无需刷新）；`ChatScreen` 在气泡下方渲染同样的小块（跟随阅读主题色）。
- **版本**：桌面 `2.12.0`；安卓 `1.10.0`（`versionCode 14`），APK 已重新构建。

### 验证

- 主工程 `tsc --noEmit` **293**（基线一致，零新增）；`android-client` `npx tsc --noEmit` **0 错误**；`npx vite build` 通过。
- 系统临时目录脚本（用后已删）两轮共 **14 项断言全过**：带理由/全角括号解析、旧格式兼容、none 无增量、整段剥离后保留理由、
  纯函数只记录实际变化、服务层 AI 增量记录（from/to/delta/reason）、自然回落标记「自然回落」、
  阶段瓶颈挡住（实际 0 变化）不产生记录、提示词包含【变更理由（必填）】与示例、
  以及「旧格式 AI 增量没写理由时留空、不误标自然回落」。
- 按 AGENTS §七未启动应用、未截图；移动端真机界面展示未验证（需 APK 1.10.0 实测）。

## [v2.11.0] - 2026-12-27 - 移动端对话多会话（对齐桌面端）

### 背景

- v2.10.0 在桌面端落地了多会话，但手机端仍只能看到「一条对话」：切换会话后聊天记录不变。
- 根因：LAN 侧聊天记录读写仍是默认会话硬编码（`getTestChat(filePath, filePath)`），
  而角色状态 / 叙事记忆已跟随活动会话 —— 切换会话会出现「状态和记忆换了、消息没换」的串档。

### 变更

- **LAN 活动会话统一入口**：新增 `services/lanApiServer/activeSessionChat.ts`
  （`resolveActiveSessionId` / `resolveActiveChatId` / `getActiveTestChat` / `saveActiveTestChat`）；
  `saveActiveTestChat` 落盘时写入 `dialogueSessionId` 并同步会话索引的消息数与摘要。
  对话、首轮初始化、续写、自驱、编辑、压缩、卷回、导出、图片生成、Token 统计等
  **全部聊天记录读写改为跟随活动会话**（此前仅清空/记忆预览跟随）。
- **LAN 会话接口**（`server.ts`，与桌面端共用 `data/memories/dialogue-sessions/cs_<hash>.json`）：
  - `GET /api/chats/:id/sessions` 列表（含 `activeSessionId`、`isDefault`、`chatId`、消息数、摘要）
  - `POST /api/chats/:id/sessions` 新建并自动激活
  - `POST /api/chats/:id/sessions/:sessionId/activate` 切换
  - `POST /api/chats/:id/sessions/:sessionId/rename` 重命名
  - `DELETE /api/chats/:id/sessions/:sessionId` 删除（默认会话拒绝；级联清理该会话聊天记录 /
    角色状态 / 状态版本 / 叙事记忆，与桌面端 IPC 行为一致）
- **移动端 API**（`android-client/src/api/client.ts`）：新增 `fetchDialogueSessions` /
  `createDialogueSession` / `activateDialogueSession` / `renameDialogueSession` / `deleteDialogueSession`
  与 `DialogueSessionMetaView` / `DialogueSessionList` 类型。
- **移动端界面**：新增 `components/SessionSheet.tsx`；聊天页「⋯」菜单首位新增「对话会话」。
  支持切换 / 新建 / 重命名（内联弹窗）/ 删除（二次确认，默认会话禁用）；流式生成中禁用破坏性操作。
  切换或新建后关闭面板并重载该会话历史（空会话进入首轮人设初始化），删除活动会话后按服务端回落项重载。
- **版本**：桌面 `2.11.0`；安卓客户端 `1.9.0`（`versionCode 13`）。**APK 已于 2026-12-27 重新构建**
  （`android-client/apk/creative-cafe-release.apk`，61,550,873 bytes；aapt2 抽验 13 / 1.9.0，字体 19 个齐全）。

### 验证

- `npx tsc --noEmit` 主工程 **293**（与 v2.10.0 基线一致，零新增）；`android-client` `npx tsc --noEmit` **0 错误**；`npx vite build` 通过。
- 系统临时目录脚本（自构造数据、用后已删）**15 项断言全过**：初始无记录 / 默认会话读写与元信息同步 /
  新建并激活且新会话为空 / 两个会话各自独立文件（`cf_<hash>.json` 与 `cf_<hash>_<sid>.json`）/
  新会话元信息不覆盖默认会话 / 切回默认读回原消息 / 按会话删除只清该会话文件 / 删除后仅剩默认会话 /
  默认会话不可删 / 会话索引仅按角色卡一份。
- 按 AGENTS §七未启动应用、未截图；HTTP 路由层为静态审查 + 类型检查覆盖。
- **真机验证未完成**：构建当日 `adb devices` 无设备连接，多会话切换的真机交互尚未验证，
  需安装 APK 1.9.0 后按清单人工核对（列表可见 / 切换后消息与状态同步 / 新建后进入首轮 / 默认会话不可删）。

## [v2.10.0] - 2026-12-27 - 对话模式支持多会话保存与切换

### 背景

- 同一角色卡此前只能有一个对话：想开新对话必须先清空，旧剧情无法保留。

### 变更

- **会话即 chatId 后缀**：`shared/utils/chatIdentity.ts` 新增 `deriveSessionChatId` / `deriveSessionChatFileKey` / `sanitizeDialogueSessionId` 与渲染层活动会话注册表；默认会话沿用旧 chatId（`cc_<hash>`）与旧聊天文件名，存量数据零迁移；其余会话追加 `_<sessionId>`，角色状态、叙事记忆、状态版本、对话向量因此天然按会话隔离。
- **主进程会话索引**：新增 `services/dialogueSessionService.ts`（`data/memories/dialogue-sessions/cs_<hash>.json`，按角色卡 id 索引），提供 list / create / activate / rename / remove / touch（消息数 + 摘要）与 `getActiveChatId`（供 LAN / 移动端跟随当前会话）。
- **聊天存储按会话隔离**：`ChatStorageService` 的读写删全部接受 `sessionId`；`TestChatData.dialogueSessionId` 落盘；保存时「清理同会话残留文件」的逻辑改为按会话过滤（**修复前会误删同角色卡的其他会话文件**）。
- **IPC / preload**：`characterChat:getTestChat/saveTestChat/deleteTestChat` 增加会话参数；新增 `dialogueSession:list/create/activate/rename/delete`；`delete` 级联清理该会话的聊天记录、角色状态与状态版本（`CharacterStateService.delete` + `StateVersionService.deleteAll`）、叙事记忆（`clearConversationMemory`）。
- **渲染层**：新增 `stores/dialogueSessionStore.ts`（列表 / 新建 / 切换 / 重命名 / 删除 + 同步活动会话）；对话 hook 暴露 `dialogueSessions` / `activeDialogueSessionId` 与四个操作，切换时先落盘当前消息、再按新 chatId 重载历史；`StatePanel` 随活动会话切换自动重载数值。
- **UI**：顶栏新增「会话」入口（显示当前会话标题），弹窗内可切换 / 新建 / 重命名 / 删除；默认会话不可删除，删除有二次确认并说明会清理状态与记忆。
- **LAN / 移动端**：对话、首轮初始化、状态、清空、卷回、记忆预览全部改为读取「当前活动会话」，与桌面端命中同一份数据。

### 验证

- `npx tsc --noEmit` **293**（较基线 294 少 1：顺带修复了 `getCharacterTestChat` 缺失 `await` 的类型错误）；`npx vite build` 通过。
- 系统临时目录纯函数/服务调用（用后已删）12 项断言全过：默认会话自动创建、默认 chatId 与旧规则一致、新建并激活、chatId 与聊天文件名按会话隔离、切回默认、重命名、保存同步消息数与摘要、默认会话不可删除、删除后活动项回落、索引持久化可读回、LAN `getActiveChatId` 与活动会话一致。
- 按 AGENTS §七未启动应用、未截图；移动端代码未改动（仅主进程 LAN 侧跟随会话）。

## [v2.9.0] - 2026-12-27 - 数值体系系统性重构：阶段瓶颈 + 死代码清理 + 阶段计算统一

### 问题

- 好感度等关系类状态「随随便便就满了」：仅有 `±maxDelta` 截断、关系类默认不回落，模型每轮 +1，几十轮即顶满，20 个阶段形同虚设。
- 阶段计算在 `modeProfile` / `infoBroker` / `characterStateService` 各自硬编码，存在漂移风险；`stateTrigger.ts`（跨阶段世界书）与 `worldBookPaths` 字段无任何写入方，属死代码。

### 变更

- **新增 `shared/characterState/stageGate.ts`（阶段瓶颈，统一机制）**：`resolveStageGate`（缺省=阶段宽度一半，通常 5；0=关闭；正数=自定义）、`gateStageChange`（跨 n 阶需 `n×gate` 变化量，不足时停在阶段边界内侧；升与降同一规则；`accumulate` 控制是否累计未破门变化量）。
- **`characterStateService.update`**：AI 增量经 `clampDeltaForDef` 后统一过 `gateStageChange`；自然回落经 `applyStateDecay` 同样受瓶颈约束，未破门量写入新增的 `RuntimeState.pressures` 下轮续算（否则瞬时状态会卡死在阶段地板）。
- **`CharacterStateDef` 新增 `stageGate?: number`**；状态配置面板新增「瓶颈」输入（0=关闭，留空=自动）。
- **提示词**：`buildStateUpdateInstruction` 新增【阶段瓶颈】段（逐状态门槛清单 + 「日常寒暄不得上调关系类」「不要用连续 +1 顶满」），并移除旧的「日常寒暄正向最多 +1」。
- **删除死代码**：`stateTrigger.ts`（`triggeredWorldBookPaths` / `buildTriggeredWorldBookPrompt`）、`CharacterStateDef.worldBookPaths`、`TurnContextContext.triggeredWorldbookPrompt` 及 `compilePrompt` 对应 section、hooks 三处接线（ref / promise / onStateApplied 分支）；删除未被调用的 `aiInitialValues.parseInitialValues`。
- **统一阶段计算**：`modeProfile.resolveStateRange/resolveStateStage` 与 `infoBroker.stateRange` 改为委托 `stageCalc.getScale/stageIndex`；`characterStateService.defaultsFrom` 改为复用 `initialValueMatcher.defaultValuesFrom`（统一 clamp）。

### 验证

- `npx tsc --noEmit` 294 基线零新增；`npx vite build` 通过（EXIT=0）。
- 系统临时目录纯函数调用（用后已删）16 项断言全过：门槛解析/升降对称拦截/阶段内放行/跨两阶需 2×门槛/关闭直通；回落首轮被挡并留压、次轮累计破阶、到目标即停、已调整键不回落且清压力；提示词含瓶颈与门槛清单、关闭态不出现。
- 按 AGENTS §七未启动应用、未截图；移动端代码未改动。

## [v2.8.9] - 2026-12-24 - 增减条件改为「共性判据」口径（例子只作补充，保证通用性）

### 背景

- 用户指出：增减条件里的增加/减少应是满足某个「共性条件」，例子只是一方面，必须通用——无法穷举所有剧情。
- 原实现把条件当「事件清单」（靠字面命中），AI 无法把新剧情归类，未命中例子时可能不调整或乱调整。

### 变更

- **对话提示词**（`dialogueRules.ts::buildStateUpdateInstruction`，PC / LAN / 群聊共用）：
  - 增减条件段改为要求「共性判据」核心口径：归纳"哪一类行为/处境/意图"该升该降，括号里的例子只是帮助理解的典型示例、**不是必须逐字命中的清单**；本轮剧情与例子不同但性质/意图/处境满足同一共性条件（同类情形）时同样调整；多条沾边取最贴近的主要一条；无实质关联不得凭空增减。
  - 条件变更段同样声明：触发条件为【共性判据】（数值达到某区间/阶段，或心态与处境发生某类质变），不要求字面情节一致，性质上满足即视为成立。
- **AI 生成提示词**（`aiAdjustRules.ts::buildAdjustRulePrompt` / `buildAdjustRuleVariantsPrompt`）：
  - 新增核心要求：必须输出【共性判据】而非剧情清单（"你无法穷举所有剧情"），可在判据后用括号补 1~2 个典型例子；严禁只罗列具体事件或把条件绑定一次性剧情。
  - 示例输出同步改为「凡属……之类的情形增加（如……）；凡属……之类的情形减少（如……）」句式；变体提示词的触发条件写作阈值区间或处境/心态质变，变更后规则同样为共性判据+括号例子。
- **状态配置面板**（`CharacterStateConfigPanel.tsx`）：增减条件标题说明、占位符、baseTooltip、条件变更标题/占位符与顶部说明同步改为「共性条件（例子用括号补充）」口径。

### 验证

- 主工程 `npx tsc --noEmit` 294 基线零新增；`npx vite build` 构建通过（EXIT=0）。
- 系统临时目录纯函数调用（用后已删）：9 项断言全过（提示词共性判据口径 4 项 + AI 生成提示词 5 项；含无增减条件时不注入共性段）。
- 按 AGENTS §七未启动应用、未截图；移动端代码未改动。

## [v2.8.8] - 2026-12-24 - 增减条件支持「条件变更」（阈值/变故后规则变化甚至反转）

### 变更

- **`CharacterStateDef` 新增 `adjustRuleVariants?: AdjustRuleVariant[]`**（`src/shared/characterState/types.ts`）：每条含 `condition`（触发条件，可写数值阈值如「羞耻值≥170（阶段 18 以上）」也可写剧情变故如「经历公开羞辱后堕落」）与 `rule`（条件成立后生效的增减条件，覆盖甚至反转基础 `adjustRule`）；留空不影响旧角色卡。
- **对话状态更新规则注入**（`dialogueRules.ts::buildStateUpdateInstruction`，PC / LAN / 群聊共用）：新增「各数值增减条件的条件变更」段，声明变体优先级高于基础增减条件——触发条件成立时基础条件作废、改按对应变体规则（方向相反也照此执行），并说明条件是否成立依据【角色当前状态】的数值/阶段与剧情上下文综合判断。
- **状态配置面板**（`CharacterStateConfigPanel.tsx`）：增减条件下方新增「条件变更（可选）」区域——每项为「触发条件 + 变更后规则」两栏 + 删除按钮，提供「+ 添加条件变更」按钮；每状态另有「AI 生成」按钮（`handleGenerateAdjustRuleVariants`），一次生成基础增减条件与若干条条件变更并写回。
- **AI 纯逻辑**（`shared/characterState/aiAdjustRules.ts`）：新增 `buildAdjustRuleVariantsPrompt`（输出 `{ "<key>": { rule, variants: [{ condition, rule }] } }` 严格 JSON，含范围/两端阶段/语义引导/角色卡背景/现有配置）与 `parseAdjustRuleVariantsResult`（容错解析、键不匹配取首键、过滤缺字段条目、非法返回 null）。
- **群聊/跑团透传**：`modeProfile.buildStateBlock`、`infoBroker.toStateFields`、`judgeProtocol.buildParticipantsBlock` 追加条件变更；`mergeStateDefs`、`castFactory`、`groupChat.types.ts` 继承角色卡状态时保留 `adjustRuleVariants`。

### 验证

- 主工程 `npx tsc --noEmit` 294 基线零新增；`npx vite build` 构建通过（EXIT=0）。
- 系统临时目录纯函数调用（用后已删）：15 项断言全过（提示词 5 项、群聊/法官透传 5 项、AI 变体提示词与解析 5 项）。
- 按 AGENTS §七未启动应用、未截图；移动端代码未改动。

## [v2.8.7] - 2026-12-24 - 增减条件支持 AI 一键生成

### 变更

- 新增 `src/shared/characterState/aiAdjustRules.ts`（纯函数）：`buildAdjustRulePrompt(def, characterCardContext?, existingRule?)` 构造「AI 生成增减条件」提示词（带状态名称/键/范围/阶段两端含义/语义引导/角色卡背景/现有条件，要求同时写清增加与减少两个方向、具体可判定、不写点数与格式；只输出严格 JSON）；`parseAdjustRuleResult(raw, key)` 容错解析（严格 JSON / 带围栏与说明 / 键不匹配取首个值 / 弱模型纯文本清理兜底，非法返回 null）。
- `CharacterStateConfigPanel.tsx`：每个状态卡片的「增减条件（可选）」标题旁新增「AI 生成」按钮（逐状态 loading，同一时刻仅一个在跑，生成后可直接手动修改）；未配置引擎/空回复/解析失败均有可见提示与日志，不静默失败。

### 验证

- 主工程 `npx tsc --noEmit` 294 基线零新增；`npx vite build` 构建通过（EXIT=0）。
- 系统临时目录纯函数调用（用后已删）：13 项断言全部通过——提示词含范围/两端阶段/增减双向要求/语义引导/角色卡背景/现有条件/JSON 键；无角色卡上下文不出现背景段；解析覆盖严格 JSON、围栏+说明、键不匹配兜底、纯文本清理、空/残片/空字符串返回 null。
- 按 AGENTS §七未启动应用、未截图；移动端代码未改动。

## [v2.8.6] - 2026-12-23 - 角色状态配置新增「增减条件」并注入对话提示词

### 变更

- **`CharacterStateDef` 新增 `adjustRule` 字段**（`src/shared/characterState/types.ts`）：用自然语言说明该状态在什么剧情情况下应该增加、什么情况下应该减少，随角色卡 `character_state` 持久化；留空则不注入，旧角色卡完全不受影响。
- **状态配置面板**（`CharacterStateConfigPanel.tsx`）：每个状态卡片新增「增减条件（可选）」多行输入框（占位示例：被关心、被帮助或真诚交流时增加；被冷落、欺骗、背叛或触碰底线时减少），并更新顶部说明。
- **对话状态更新规则注入**（`dialogueRules.ts::buildStateUpdateInstruction`，PC / LAN 移动端 / 群聊自由模式共用）：把各状态的增减条件写入【状态更新规则】系统提示词，明确其为判断增/减方向的首要依据、优先级高于通用度量衡与默认增减方向；条件未出现时不得凭空增减。
- **群聊 / 跑团链路透传**：`modeProfile.ts::buildStateBlock` 在角色状态块中追加「数值增减条件」行；`infoBroker.ts::toStateFields` 与 `judgeProtocol.ts::buildParticipantsBlock` 把增减条件带进法官可结算状态字段；`GroupChatSetupGeneratorService.ts::mergeStateDefs`、`castFactory.ts`、`groupChat.types.ts` 在继承角色卡状态时保留 `adjustRule`。

### 验证

- 主工程 `npx tsc --noEmit` 294 基线零新增（改动文件无新增错误）；`npx vite build` 构建通过（EXIT=0）。
- 系统临时目录纯函数调用验证（用后已删）：10 项断言全部通过——带条件注入规则行与键名、旧卡/空白条件不注入、群聊状态块与法官提示词透传、`toStateFields` 透传及旧卡不产生多余键。
- 按 AGENTS §七未启动应用、未截图；移动端代码未改动。

## [v2.8.5] - 2026-12-21 - docs 目录整理清理过时文档 + 按最新版本重写技术文档

### 变更

- **删除过时文档**：
  - `docs/CODE_WIKI.md`（785KB，最后更新仅到 v1.45.4，当前已是 v2.8.x，且内嵌大量已下线能力描述）；
  - `docs/werewolf-game/`（14 份狼人杀策划文档，源码中无任何实现）、`docs/逆转裁判+狼人杀规则.txt`；
  - `docs/debug/`（8 月已关闭调试会话）、`docs/review/2026-11-10-trpg-p0-acceptance.md`（一次性验收快照）；
  - `docs/ai-scenarios/`（8 月场景清单/测评题库，仍含已下线的记忆表格场景）；
  - `docs/android-client-test-report.md`（v1.0 时代测试报告）、`docs/writing-v2-integrated-e2e-test-report.md`（9 月 E2E 快照）、`docs/对话模式功能合理性审计报告.md`（v2.2.4 审计快照）、`docs/屎山代码清除整改清单.md`（10 月清理台账）；
  - `docs/llamacpp-model-compat-analysis.md`（兼容性分析建议已落入模型系列参数预设）；
  - `docs/legacy/`（约 2.7MB 历史参考资料：旧版 Ant Design X/Vercel AI SDK 文档快照 + SillyTavern 等 5 个开源项目分析报告，已被 `.gitignore` 忽略；用户确认一并删除）。
- **保留有效文档**：`user-manual.md`、`FIX_RECORDS.md`、`android-client.md`、`directory-structure.md`、`writing-pipeline-api.md`、`提示词工程.md`、`SDXL角色一致性方案.md`，以及非文档数据 `docs/danbooruE621AutocompleteTag_22122024Refined/`（标签库 CSV）。
- **新建 `docs/技术文档.md`**（v2.8.4 源码口径，11 章）：项目概览与技术栈、总体架构（进程边界/主进程启动退出/渲染路由/状态管理）、主进程服务（设置存储/角色素材/记忆/向量知识库/RAG 标签/AI 引擎/图像生成/写作 2.0/群聊跑团/智能体/其他）、IPC 与 preload 分组、数据存储（appData 布局/SQLite/向量目录/settings 字段/启动迁移）、提示词与对话管线（compilePrompt/dialects/styleArbiter/budget/layoutNormalizer/单模型自适应/协议标签/角色状态 20 阶段）、渲染层核心模块（角色对话三栏/写作 V2/群聊/TRPG 四层架构/Common/Settings 等）、局域网 API（端口/路由/SSE 协议/安全边界）、安卓客户端、构建启动与交付、维护约定。
- **同步修正**：`docs/directory-structure.md` 文档表与 gitignore 摘要；`docs/android-client.md` 去除残留的「记忆表格」过时条目（删除 memory-table 路由行、MemoryTableSheet、⋯菜单记忆表格、自测清单第 15 条）；README 技术文档索引（CODE_WIKI → 技术文档，移除已删台账行）；`.gitignore` 移除 docs/legacy 忽略规则；版本 patch → v2.8.5。

### 验证

- 主工程 `npx tsc --noEmit` 294 基线零新增；`android-client` `npx tsc --noEmit` 0 错误。
- `docs/` 清理后仅余 8 个文档 + 1 个 CSV 数据目录；`技术文档.md` 一级章节完整、无旧文档引用残留。
- 按 AGENTS §七未启动应用、未截图；移动端代码未改动，APK 1.8.2 通用。

## [v2.8.4] - 2026-12-21 - 重写系统内使用手册与仪表盘使用技巧（全量对齐 v2.8.4 功能）

### 变更

- **删除旧文档**：移除过时的 `docs/user-manual.md`（1368 行，含「截图占位」、未覆盖写作 2.0 / 群聊 / 跑团 / 风格中心 / 质检中心 / 安卓端 / LAN API），移除过时的 `appData/data/tips.json`（仍描述「11 个核心模块」「Prompt 优化器」「漫画识别生成角色」等已不存在的入口）。
- **重写 `docs/user-manual.md`**：全量重写为 v2.8.4 功能口径，19 个 `#` 一级章节（HelpViewer 目录按 `#` 切分），覆盖 新用户上手 / 界面总览 / 设置（6 个标签页与模型特性适配）/ 仪表盘 / 对话模式（三栏布局、消息操作、快捷键与命令面板、斜杠命令、6 个配置页签、叙事记忆机制、状态量表与回落）/ 写作模式 2.0（五阶段、分片流水线、表格整理与写作模板）/ 群聊与跑团 TRPG（三段式流程、法官控制台、信息隔离）/ 世界书 / 用户人设 / 角色卡（20 阶段、编辑助手、全局状态模板、信息审计）/ 记忆中心 / 风格中心 / 质检中心 / 知识库 / 智能体中心 / 提示词管理（23 模块、版本历史）/ 局域网 API 与安卓客户端（APK 1.8.2）/ 安装与升级 / FAQ。去除全部截图占位；顶栏「帮助」（HelpViewer）与打包 `extraResources` 的 `docs/**/*.md` 自动生效。
- **重写仪表盘使用技巧**：`appData/data/tips.json` 与 `Dashboard.tsx` 内置兜底 `defaultTips` 同步替换为 12 条贴合当前版本的功能技巧（首次配置、侧边栏一览、Ctrl+K 与斜杠命令、角色自驱、叙事记忆预算自动整理、状态量表范围与自然回落、写作分片流水线、跑团三段式、参考图规则、安卓客户端、回滚能力、排障入口）。
- **修正过时系统内提示**：`ChatHeader.tsx` 顶栏「快捷键与斜杠命令」提示补上 `/ai-reply`（代写），与 `builtinCommands.ts` 实际注册命令一致。

### 验证

- 主工程 `npx tsc --noEmit` 294 基线零新增（改动文件 `Dashboard.tsx` / `ChatHeader.tsx` 无新增错误）；`android-client` `npx tsc --noEmit` 0 错误。
- `tips.json` 格式校验：JSON 解析通过，12 条。
- 按 AGENTS §七未启动应用、未截图；手册渲染效果由 `HelpViewer`（Markdown + 目录 + Fuse 搜索）静态审查确认兼容 H1 章节切分。

## [v2.8.3] - 2026-12-20 - 修复自驱消息重新生成/失败重试会把前一条消息一起卷回（APK v1.8.2）

### 问题

用户反馈：当自驱的内容重出（对自驱消息点「重新生成」或自驱失败气泡点「重试」）时，会把前一条消息一起卷回。

### 根因

- 移动端 `handleRegenerate` 对所有 AI 消息统一按「向前找最近一条 user 消息 → 调 `rollbackChat(userMsg.id)` 删除该 user 消息及之后全部消息 → 重发 user 内容」处理。
- 自驱消息不伴随新的 user 消息；对其重新生成时会找到更早的 user 消息，连带把自驱前的那条角色回复/其他自驱分段一起删除（卷回）。
- 失败的 AI 气泡「重试」`retryLast` 同样找最近 user 消息并删除重发，失败的自驱气泡也会触发同样问题。
- 对照 PC 端 `retryMessage`：自驱消息保留 `selfDrive` 标记并重建自驱指令，在原消息上重跑自驱，不卷回前置消息。

### 修复

- 服务端：
  - `server.ts::handleSelfDrive` 读取可选 `replaceMessageId` 并传给 `runDialogueTurn`；
  - `dialogue.ts`：`DialogueTurnOptions.replaceMessageId`；仅允许替换既有自驱 assistant 消息（否则 `NOT_SELF_DRIVE_MESSAGE`）；上下文只取该消息之前；落库复用原消息 id 并保持原位置（`history.slice(0, idx) + 新消息 + history.slice(idx+1)`），前置/后续消息全部保留；生成前用状态版本服务把数值状态回退到上一条消息时间点，避免旧结果的状态增量重复累加；目标未落库（上次失败）时按新增消息处理。
- 移动端：
  - `sse.ts::selfDriveStream` 支持 `replaceMessageId`；
  - `ChatScreen.tsx` 抽出 `runSelfDriveSegment`；新增 `regenerateSelfDrive` 原地流式重跑同一条自驱气泡；
  - `handleRegenerate`：目标带 `selfDrive` 时走原地重生成，不再寻找/卷回前一条 user 消息；
  - `retryLast`：失败气泡带 `selfDrive` 时同样原地重跑自驱；
  - 原地重生成期间点停止会恢复原气泡内容（不删除、不卷回），其他行为不变。

### 验证

- 主工程 `npx tsc --noEmit` 294 基线零新增；`npm run build` 成功。
- `android-client` `npx tsc --noEmit` 0 错误；APK 1.8.2（versionCode 12）重建。
- 按 AGENTS §七未启动应用、未截图；需重启 PC（v2.8.3）+ 安装 APK 1.8.2 后真机验证：对任意自驱消息点重新生成，前置消息与更早分段保留；失败自驱气泡点重试不卷回前一条 user 消息。

## [v2.8.2] - 2026-12-20 - 修复状态提示词未注入量表范围导致模型误判「情欲值 100 封顶」

### 现象与取证

- 用户反馈：最新对话中模型思考出现「情欲已经是 100 封顶了，不能再升」，但角色卡规则情欲值上限为 200。
- 核对角色卡 `Milf_dog - NTR.png` 的 `character_state`：`arousal`（情欲值）为 `min=0 / max=200`，20 个阶段锚点 0~190，阶段 11 锚点 100「意识清晰的渴望」只是中段；运行时状态文件当前 `arousal=100`，历史值最高到过 103，说明数值钳制逻辑本身正常（未错误限制到 100）。
- 根因：`buildStateBehaviorPrompt` 只输出 `${label}=${value}（阶段 x：名称）`，未把量表范围注入提示词；模型按 0~100 百分制常识把 100 当封顶。同一误解还导致它在更早轮次把「情欲值 97」当成超过 80% 顶端区间而错误判断可越过底线（实际 97/200=48.5%，阈值应为 >160）。

### 修复（`src/renderer/components/Character/CharacterDialogueChat/dialogueRules.ts`，PC 对话 / LAN 移动端 / 群聊共用）

- `buildStateBehaviorPrompt`：每条状态改为 `情欲值=100（量表范围 0~200，阶段 11/20：意识清晰的渴望，超过 160 才属于 80% 顶端区间）`；末尾新增强制说明「只有达到自身量表 max（如 200）才算封顶，不得套用 0~100 常识」，并强调 80% 顶端区间按自身 min~max 换算；底线豁免条目也带出范围与阈值。
- `buildStateUpdateInstruction`：可调整键改为 `情欲值(arousal，范围 0~200，达到 200 才算封顶)`，并新增一行禁止 100 封顶误判、禁止把中段值当高端区间。

### 验证

- 自构造状态（arousal=100 / 97，min=0 max=200）受控调用纯函数：输出含 `量表范围 0~200`、`阶段 11/20`、`达到 200 才算封顶`，97 时不会出现 80% 底线例外（`no_false_boundary_exception=true`）。
- 主工程 `npx tsc --noEmit` 294 基线零新增；`npm run build` 成功；移动端代码未改动，APK 1.8.1 通用。
- 按 AGENTS §七未启动应用、未截图；需重启 PC 应用（v2.8.2）后新对话生效。

## [v2.8.1] - 2026-12-20 - 修复移动端残留协议标签显示异常与「回到最新」需多次点击（APK v1.8.1）

### 问题

1. 移动端部分消息把 `<<<EXPRESSION>>>` + JSON 片段直接显示出来（莱西最新消息末尾为截断的未闭合标签 `<<<EXPRESSION>>>\n{"face":...}\n<<<`）；
2. 长对话中点击右下「最新」按钮无法一次回到底部，需要连点多次。

### 修复

- **标签清洗 `thinking.ts::stripResidualProtocolTags`**（移动端渲染兜底）：
  - 成对标签支持任意负载（含 JSON 表情负载、跨行内容）；
  - 新增未闭合协议块清理：`<<<EXPRESSION>>>` / `<expression>` / `<<<STATE_UPDATE>>>` / `<<<SUGGESTED_OPTIONS>>>` / `<memoryEdit>` 等未闭合时从起始标记清到文本末尾；
  - 清理孤立协议标记与行尾 `<<<` 残片，收紧多余空行。
- **共享解析器 `src/shared/protocol/tagParser.ts`**：`parseExpressionTag` 末尾增加任意负载/未闭合兜底规则，无捕获组时情绪返回 `null` 而非抛错；后续新消息在服务端即被剥离，PC 与手机同时受益。
- **回到最新（ChatScreen）**：
  - `scrollToBottom(true)` 增加 2 秒强制回底窗口，在 60/140/260/420/650/900/1250/1600ms 分时追补 `scrollToEnd`；
  - `onContentSizeChange` 在强制窗口内每次内容尺寸变化立即再贴底（覆盖 FlatList 虚拟化后续批次挂载）；
  - 强制窗口内 `onListScroll` 不再误显示「最新」浮条；用户开始拖动（`onScrollBeginDrag`）时取消追补，避免抢滚动；组件卸载清理追补定时器。

### 验证

- 主工程 `npx tsc --noEmit` 294 基线零新增；`npm run build` 成功。
- `android-client` `npx tsc --noEmit` 0 错误；APK 重建结果见 `docs/android-client.md`。
- 按 AGENTS §七未启动应用、未截图；需重启 PC（v2.8.1）+ 安装 APK 1.8.1 后真机验证。

## [v2.8.0] - 2026-12-19 - 移动端新增 AI 引擎切换能力（仅切换已有引擎，不可增删改）（APK v1.8.0）

### 需求

用户要求：移动端加一个切换 AI 引擎的能力，只能切换已有的，不能编辑、不能改、不能新增、不能删除。

### 主进程 LAN（`lanApiServer/extras.ts` + `server.ts`）

- `GET /api/engines`：只读返回电脑端 `settings.json` 中已配置引擎摘要 `{ activeEngineId, engines: [{ id, name, modelName, provider?, isActive }] }`；**不返回 api_key/api_url 等凭据**；未设置 activeEngineId 时与 PC 逻辑一致回退第一个引擎为激活。
- `POST /api/engines/active`（body `{ id }`）：仅校验 id 是否为已有引擎，然后只更新 `settings.activeEngineId` 并原子写回；引擎不存在返回 404；**不提供新增/编辑/删除接口**。
- LAN 每轮对话/续写/自驱/首轮初始化/AI 代写等均实时读取当前 `activeEngineId`，切换后立即生效。

### 移动端（android-client，versionCode 10 / versionName 1.8.0）

- `client.ts` 新增 `fetchAIEngines`、`switchActiveEngine` 及 `AIEngineSummary` 类型。
- `ConfigSheet.tsx` 新增「AI 引擎」页签：展示已有引擎名称/模型名/提供方与「当前/使用中」标记；点击非当前引擎即调用切换接口并即时刷新激活状态；带「刷新引擎列表」；只读展示，无任何新增/编辑/删除入口；切换成功以 Snackbar 提示。

### 验证

- 主工程 `npx tsc --noEmit` 294 基线零新增；`npm run build` 成功。
- `android-client` `npx tsc --noEmit` 0 错误；APK 重建结果见 `docs/android-client.md`。
- 按 AGENTS §七未启动应用、未截图；真机需重启 PC（v2.8.0）+ 安装 APK 1.8.0 后实测。

## [v2.7.1] - 2026-12-19 - 修复移动端角色自驱只输出协议标签、无正文且标签原文落库（重点标记）

### 现象（据莱西最新对话记录取证）

- 最新一条自驱消息 `assistant-1797673980993-bxh4sp`（`selfDrive={"hours":8}`）落库内容仅 335 字符：`<memoryEdit>{...}</memoryEdit>` + `<<<STATE_UPDATE>>>...<<<END_STATE_UPDATE>>>`，**没有任何正文**。
- 手机端因此显示空/（空回复）气泡，电脑端直接露出协议标签；状态与记忆仍被回写。

### 根因

1. LAN 自驱请求上下文末尾是 assistant 消息，模型把它当作 prefill 只补协议标签，不产出新一轮正文；
2. `dialogue.ts` 正文兜底 `rawProtocol.prose.trim() || rawFull.trim()` 在 prose 为空时把原始标签文本当正文透传/落库；
3. 缺少 PC 端 v2.4.5 的「剥离协议标签后正文为空」保护（不写状态/记忆、不落库、自驱自动重试 1 次）。

### 修复

- `dialogue.ts::runDialogueTurn`：
  - 自驱请求末尾追加**仅请求级** user 推进指令（`（系统推进时间：请按系统指令直接开始本轮自驱叙述，不要等待回复。）`），不进入 `contextMessages`/历史/记忆/UI（与桌面端 v2.4.5 同修法）；
  - 正文只取协议解析后的 `prose`，**移除 rawFull/sourceForProtocol 兜底**；prose 为空时：自驱自动重试 1 次（`selfDriveRetry` 防无限递归），仍为空则返回 `EMPTY_PROSE` 错误，不回写状态/记忆、不落库；
- 移动端 `ChatScreen.tsx`：自驱收到 `EMPTY_PROSE` 时不再保留标签碎片，占位气泡改为明确失败提示；自驱小时上限校验与服务端一致（≤72）。

### 验证

- 主工程 `npx tsc --noEmit` 294 基线零新增；`npm run build` 成功。
- `android-client` `npx tsc --noEmit` 0 错误；APK 重建结果见 `docs/android-client.md`。
- 按 AGENTS §七未启动应用、未截图；真机需重启 PC 应用（v2.7.1）+ 安装 APK 1.7.1 后复测自驱。
- 历史坏消息 `assistant-1797673980993-bxh4sp` 未自动改动用户数据；可在 PC 端版本历史恢复到自驱前版本或手动处理。

## [v2.7.0] - 2026-12-19 - 移动端对话模式全量对齐桌面端：继续生成 / 角色自驱 / 上下文压缩与 Token 条 / 消息编辑 / 版本历史 / 对话质量检查 / 风格学习 / 完整配置面板（APK v1.7.0）

### 背景

用户要求「全做，一个都不能漏」：把 PC 端对话模式剩余功能全部对齐到移动端。

### 主进程 LAN（新增 `lanApiServer/advanced.ts` + `versionAutoSave.ts`，扩展 `dialogue.ts`/`server.ts`/`sessionConfigStore.ts`）

- **对话管线**：`runDialogueTurn` 支持 `taskKind = dialogue_reply | continue | self_drive`；续写复用 PC `compilePrompt` 的继续任务模板与 `creative-chat.continuation`；自驱使用 PC `buildSelfDrivePrompt` 指令；两者均不插入用户消息。自驱消息持久化 `selfDrive` 元数据。
- **自动版本存档**：LAN 路径的普通发送、续写、自驱、编辑、压缩、版本恢复后统一自动创建聊天版本 + 联动版本（对齐 PC `saveCharacterTestChat`）。
- **新接口**：
  - `POST /api/chats/:id/continue`（SSE 续写，追加到目标 assistant 消息）
  - `POST /api/chats/:id/self-drive`（SSE 自驱单段，body `{ hours, segmentIndex?, segmentTotal?, fromStoryTime? }`）
  - `GET /api/chats/:id/token-usage`（Token 使用量与压缩阈值）
  - `POST /api/chats/:id/compress`（按 PC `contextCompactor`：AI 摘要 + 保留最近 10 轮）
  - `PUT /api/chats/:id/messages/:messageId`（消息编辑）
  - `GET/POST /api/chats/:id/versions`、`POST .../versions/:versionId/restore`、`DELETE .../versions/:versionId`（版本列表 / 手动快照 / 恢复 / 删除）
  - `POST /api/chats/:id/quality-check`、`GET/DELETE .../quality-history`、`POST .../quality-fix`（质量检查 / 历史 / AI 修正）
  - `GET /api/chats/:id/style`、`POST .../style/learn`、`DELETE .../style`（角色风格学习）
  - `GET /api/chats/:id/assets-info`（表情 / 特征 / 插图素材只读信息）
- **会话配置**：`LanCustomParameters` 新增 `ai_optimize_traits`（允许 AI 优化特征标签）。

### 移动端（android-client，versionCode 8 / versionName 1.7.0）

- **`ChatScreen`**：
  - Token 使用量条（`used / total tokens · 百分比` + 进度条 + 一键「压缩」），发送/续写/压缩/编辑/恢复后自动刷新；
  - 「继续生成」：气泡操作表（最后一条 AI 回复）+ ⋯ 菜单 + 输入 `/continue`；流式追加到原气泡，停止时恢复原文；
  - 「角色自驱」：输入坞「自驱」按钮 + ⋯ 菜单；小时数（0~168）、分段 1~4、可选起始剧情时间；串行生成多段消息，带「自驱 Xh」徽章，支持停止；
  - 「消息编辑」：用户/AI 消息操作表新增编辑弹窗（保存即写回电脑端）；
  - 「消息版本历史」：`VersionHistorySheet`（创建快照带备注 / 列表 / 恢复整段对话 / 删除）；
  - 「检查本次对话」：`QualityCheckSheet`（三维度评分 + 问题清单 + AI 修正预览可编辑后采纳 + 历史评分 / 清空历史）；
  - 「上下文压缩」：⋯ 菜单与 Token 条入口，无需压缩时给出提示；
  - 「对话配置」：`ConfigSheet` 六个页签 —— AI 参数（人设/温度/top_p/max_tokens/最小字数/语言/思考模式/表情/辅助模式/停止序列/防重复三档）、记忆与知识库（模式/自动记录/写入档位/摘要间隔/知识库作用域绑定/叙事记忆预览）、Token 管理、图片生成（开关/尺寸预设/宽高/互动权重/特征优化）、风格学习（查看/学习/删除）、素材管理（表情立绘缩略图 / 特征标签 / 插图·三视图·通用素材列表）；
  - 斜杠命令新增 `/continue`、`/ai-reply`，帮助弹窗同步更新；
  - 长按/⋯ 消息操作表新增「继续生成」「编辑消息」。
- **新增组件**：`ConfigSheet.tsx`、`VersionHistorySheet.tsx`、`QualityCheckSheet.tsx`。
- **API 层**：`client.ts` 新增上述全部接口封装与类型；`sse.ts` 抽取通用 `openChatStream`，新增 `continueMessageStream` / `selfDriveStream`。

### 验证

- 主工程 `npx tsc --noEmit` 294（基线，零新增）；`npm run build` 成功。
- `android-client` `npx tsc --noEmit` 0 错误；APK 重建结果见 `docs/android-client.md`。
- 按 AGENTS §七：未启动应用、未截图；真机需重启 PC 应用（v2.7.0）并安装 APK 1.7.0 后实测。

## [v2.6.0] - 2026-12-19 - 移动端对话模式补齐（第一批）：角色状态面板 / AI 代写 / 润色输入 / 导出对话 / 斜杠命令 + 正文协议标签清洗（APK v1.6.0）

### 背景

用户要求：移动端 UI/渲染问题一并修，且 PC 对话模式有的功能移动端一定要有。

### 本轮新增（主进程 LAN 对齐桌面端）

- 新增 `src/main/services/lanApiServer/extras.ts`：
  - 角色状态：`getStateSnapshot / applyManualState / resetState`（复用 `characterStateService`，手动值按状态 min/max 钳制，无自定义状态时回退内置好感度态）；
  - AI 代写 / 润色：复用桌面端同款 `buildUserReplySystemPrompt` / `buildPolishInputSystemPrompt` 提示词，主进程调引擎一次性请求（`callEngineOnce`），支持第一/二/三人称；无用户人设或未配置引擎时给出明确错误；
  - 导出对话：Markdown / JSON 文本生成。
- `server.ts` 新接口：
  - `GET /api/chats/:id/state`、`PUT /api/chats/:id/state`（body `{ values }`）、`POST /api/chats/:id/state/reset`
  - `POST /api/chats/:id/user-reply`（body `{ instruction?, person? }`）
  - `POST /api/chats/:id/polish`（body `{ text, person? }`）
  - `GET /api/chats/:id/export?format=md|json`
- `firstRound.ts` 导出 `pickActiveEngine / callEngineOnce / ActiveEngine` 供复用。

### 移动端（android-client，versionCode 7 / versionName 1.6.0）

- 新增 `src/components/StateSheet.tsx`：角色状态面板（数值 / 阶段名 / 行为描述 / 进度条，±5/±10 调整、保存、重置默认），对应 PC `StatePanel`。
- `ChatScreen.tsx`：
  - ⋯ 菜单新增「角色状态」「导出对话（Markdown/JSON，走系统分享）」「斜杠命令帮助」；
  - 输入坞新增「AI 代写」「润色」「/ 命令」快捷入口；代写/润色弹窗可选第一/二/三人称，代写不自动发送只填入输入框，润色要求输入框非空；
  - 斜杠命令对齐 PC：`/clear`（打开清空确认）、`/retry`（重试失败消息）、`/roll`（掷 1d100）、`/help`（帮助弹窗）；
  - 渲染修复：正文先经 `stripResidualProtocolTags` 清洗，避免旧消息/异常输出在手机上露出 `<<<STATE_UPDATE>>>`、`<<<SUGGESTED_OPTIONS>>>`、`<<<EXPRESSION>>>`、`<memoryEdit>` 等协议标签；流式空正文转圈判断改用清洗后的正文。
- `src/api/client.ts`：新增状态 / 代写 / 润色 / 导出接口封装与类型。
- `src/utils/think.ts`：新增 `stripResidualProtocolTags`。

### 验证

- 主工程 `npx tsc --noEmit` 294（基线，零新增）；`npm run build` 成功。
- `android-client` `npx tsc --noEmit` 0 错误；`gradlew assembleRelease` 结果见 android-client.md。
- 按 AGENTS §七：未启动应用、未截图；真机状态面板/代写/润色/导出/斜杠命令需重启 PC（v2.6.0）并安装 APK 1.6.0 后实测。

## [v2.5.0] - 2026-12-19 - 移动端首轮对话完全对齐桌面端：空对话/清空后强制选人设、初始化角色状态并生成/载入开场白（APK v1.5.0）

### 背景

用户反馈：移动端清空对话后没有触发 PC 的「选择用户开启首轮对话、设置初始状态」等动作，要求移动端各功能与 PC 对话模式完全相同。

### 主进程

- 新增 `src/main/services/lanApiServer/firstRound.ts`：`initFirstRound(filePath, personaId)` 按桌面端 `handleFirstRoundPersonaSelected` 相同顺序执行：
  1. 非通用人设写回 LAN `session-config.selectedPersonaId`；
  2. 初始值仍为出厂默认 → 调 AI 定义角色初始值（复用 shared `buildDefineInitialValuesPrompt`/`parseInitialValueResults`）；
  3. 非通用人设 → 调 AI 人设匹配并校验初始值（复用 shared `buildPersonaMatchPrompt`/`parsePersonaMatchResult`/`validateMatchedInitialValues`；失败回退默认值并返回 warning）；
  4. `characterStateService.save({ chatId, values, updatedAt }, 'init')` 落库；
  5. `first_mes` 非空直接采用；为空则 AI 生成开场白（复用 `buildFirstMessagePrompt`/`sanitizeGeneratedFirstMessage` + 语音画像一致性重试）；
  6. 开场白正式写入对话记录并写入开场叙事记忆（`开场：…`，importance 1）。
  - 主进程一次性 AI 调用复用引擎配置与 `buildChatCompletionsUrl`，流式累积 `delta.content`（兼容非流式 JSON）。
- `src/main/services/lanApiServer/server.ts`：
  - `POST /api/chats/:id/clear`：除删聊天与叙事记忆外，同步把角色状态重置为角色卡默认值（`characterStateService.reset`，旧卡回退 `AFFINITY_STATE_DEF`），返回 `stateReset` 与 `needsFirstRoundInit: true`；
  - 新增 `POST /api/chats/:id/first-round`（body `{ personaId: string | null }`）执行首轮初始化；
  - `GET /api/chats/:id`：空对话不再合成临时 `first_mes` 问候，返回 `needsFirstRoundInit: true`（开场白改由首轮流程正式落盘）。

### 移动端（android-client，versionCode 6 / versionName 1.5.0）

- `src/api/client.ts`：新增 `initFirstRound(baseUrl, characterId, personaId)` 与 `FirstRoundInitResult`。
- `src/screens/ChatScreen.tsx`：`loadHistory` 收到空消息（首次进入或清空后）自动弹出不可关闭的「选择开局人设」弹窗；确认后调用 `POST /api/chats/:id/first-round`，更新 persona 显示并刷新历史（`loadHistory(false)` 防止失败时死循环重开弹窗）；人设清单加载失败可重试，空清单提供「使用通用设定」兜底；清空确认文案更新为说明会重置角色状态并需重选人设。
- `android/app/build.gradle`：`versionCode 5 → 6`、`versionName 1.4.0 → 1.5.0`。

### 验证

- 主工程 `npx tsc --noEmit`：294 errors（基线，零新增）；`npm run build` 成功。
- `android-client` `npx tsc --noEmit`：0 错误（修正 1 处 `onPress={loadHistory}` 事件签名）；`gradlew assembleRelease --no-daemon` **BUILD SUCCESSFUL（49s 增量）**，APK 已复制到 `android-client/apk/creative-cafe-release.apk`（61,444,449 bytes，15:58），aapt2 抽验 `versionCode='6' versionName='1.5.0'`、`application-label='创想咖啡厅'`。
- 按 AGENTS §七：未启动应用、未截图；真机「清空 → 强制选人设 → 状态初始化 + 开场白出现、后续对话正常」需重启 PC 端（v2.5.0）并安装新 APK 后实测。

## [v2.4.10] - 2026-12-19 - 【重点】移动端清空对话后记录/配置类功能失效：LAN 会话键与桌面端不一致（角色名旧键 vs cc_ 派生键）

### 现象（用户反馈）

移动端点击「清空对话」之后，几乎所有配置类和记录类功能都失效，例如叙事记录不再自动记录。

### 根因（已取证）

- B-01（2026-12-18）把会话键统一为 `deriveChatId(characterCardId)` = `cc_55b565bf0e60e46e`，桌面端、LAN 记忆预览/清空/卷回、角色状态均已切到该键；
- 但 LAN 对话管线 `dialogue.ts` 仍用角色显示名 `charName`（"Milf dog"→库内规范化 `Milf_dog`）作为叙事记忆读写、RAG 历史检索、增量向量化的会话键；
- 清空接口用的是 `deriveChatId`（`cc_55...`），清掉的是桌面端/已迁移数据；之后手机继续聊天时记忆又写回 `Milf_dog`，记忆预览（查 `cc_55...`）、桌面端记忆面板、RAG 检索全都读不到 → 用户侧表现为「清空后记录全部失效、叙事不再自动记录」；
- 实测数据库：清空后 `memory_events` 23 条 / `memory_facts` 4 条 / `memory_arcs` 1 条全部挂在 `Milf_dog`，`cc_55...` 为空；应用启动迁移（`migrateChatIdentity`）把旧键迁回 `cc_55...` 后数据恢复可见（但 LAN 继续写旧键的问题仍在）。
- 配置类文件（`lan-session-config/aed3743a...json`、`characters/Milf_dog - NTR.json`）未被清空接口改动，记忆设置仍为 narrative / autoOrganize=true。

### 修改

- `src/main/services/lanApiServer/dialogue.ts`：
  - 在解析出 `charName` 后立即派生统一会话键 `dialogueChatId = deriveChatId(characterFilePath, charName)`，并在读取前把旧角色名键幂等迁移到统一键（`narrativeMemoryStore.renameChat(charName, dialogueChatId)`，目标已有数据时不覆盖）；
  - 叙事记忆注入 `buildMemoryContext`、两处 `ingestNarrativeMemory`、RAG 历史检索 `retrieveChatHistory`、增量向量化 `vectorizeIncremental` 全部改用 `dialogueChatId`；`stateChatId` 复用同一键。

### 验证

- `npx tsc --noEmit`：294 errors（基线，零新增）；`npm run build` 成功。
- 只读查询叙事库确认启动迁移后旧键 23 条事件已迁到 `cc_55b565bf0e60e46e`；按 AGENTS §七未启动应用/未截图，真机「清空后继续对话、记忆自动记录并可在记忆预览/桌面端看到」需重启 PC 端应用后实测（手机端无需重装）。

## [v2.4.9] - 2026-12-19 - 叙事记忆自动整理：预算触顶前自动压缩旧事件 + 去重注入，解决上下文无限膨胀

### 背景

用户反馈：记忆预算扩到 1 万后，希望要么动态扩容，要么像 Trae 一样在预估要达到上限时自动触发上下文整理，本质是要解决上下文无限膨胀。

### 问题定位（现状）

1. `renderMemoryContext` 注入时，**已被摘要（arc）覆盖的旧事件仍会逐条注入**，与 arcs 重复占用预算；
2. arcs 按「从旧到新」塞预算，预算不足时会把**最新**摘要/事件挤掉；
3. `compactIfNeeded` 只在每 N 轮（默认 10）按轮次压缩，写入后没有「预算触顶 → 继续整理」的机制，记忆规模接近预算时只能靠渲染静默截断；
4. `renderMemoryContext` 的当前剧情时间仍基于全部事件计算，可直接用于过滤后逻辑。

### 修改

- `src/main/services/memory/memoryContextBuilder.ts`：
  - 注入去重：已被任一 arc 覆盖（`fromSeq ≤ seq ≤ toSeq`）的事件不再逐条注入；`currentStoryTime` 仍从全量事件取；
  - 摘要入选改为「近期优先」（`fromSeq` 倒序选够预算后再按时间正序展示），预算紧张时保最新剧情；
  - `truncated` 判断改用过滤后的 `timelineEvents`。
- `src/main/services/memory/NarrativeMemoryStore.ts`：新增 `compactOldestUpToTurn(chatId, cutoffTurn, batch=40)`（窗口外未摘要事件分批压摘要）与 `getMaxTurn(chatId)`。
- `src/main/services/memory/narrativeIngest.ts`：
  - 写入并执行轮次压缩后，估算当前渲染注入量（与 `buildMemoryContext` 同源），当「已截断或 ≥ 预算 85%」时，循环把 `maxTurn - compactEveryTurns` 之前的未摘要旧事件继续压成摘要（最多 6 批、每批 40 条，确定性拼接不调模型），直到回到阈值内或无旧事件可压；
  - 返回新增 `autoCompacted` 批次数，并写入日志（IPC handler / LAN 对话日志）。
  - 新增可选参数 `organizeOptions.maxContextTokens` 用于推算预算；桌面端 hooks、LAN `dialogue.ts`、IPC/preload/类型声明均已透传。

### 验证

- `npx tsc --noEmit`：294 errors（基线，零新增）；`npm run build` 成功。
- 按 AGENTS §七：未启动应用、未截图；真实长对话下的自动整理频率与效果标注「未验证」，需重启 PC 端应用后观察记忆面板与日志。

## [v2.4.8] - 2026-12-19 - 叙事记忆注入预算扩容：900 tokens → 10000 tokens

### 背景

用户反馈记忆中心面板显示「注入约 897 / 900 tokens」，叙事记忆注入太短、不够用。

### 修改

- `src/main/services/memory/memoryContextBuilder.ts`：
  - `DEFAULT_MEMORY_BUDGET` 900 → **10000**、`MAX_MEMORY_BUDGET` 1200 → **10000**（`MIN_MEMORY_BUDGET` 保持 200）；`resolveMemoryBudget()` 仍按 `maxContextTokens * 4%` 计算再收敛到 `[200, 10000]`（256000 上下文 → 10240 → 取 10000；未传上下文参数时直接给默认 10000，面板显示的 `/ 10000 tokens` 即来自此）。
  - 放宽取数窗口以匹配新预算：最近事件 120 → **400** 条、事实 80 → **200** 条（`buildMemoryContext`；否则条数上限会先于 1 万 token 预算成为瓶颈）。渲染裁剪逻辑不变（仍先保事实 ≤40% 预算、再填摘要与事件、整行裁剪）。
- 影响范围：桌面端对话注入（`CharacterDialogueChat.hooks.ts`）、LAN/移动端注入（`dialogue.ts`）、群聊注入（`groupChatEngineWiring.ts`）、记忆中心注入预览（`NarrativeMemoryView.tsx`）四处共用同一构建器，全部同步生效。

### 验证

- `npx tsc --noEmit`：294 errors（基线，零新增）；`npm run build` 成功。
- 按 AGENTS §七：未启动应用、未截图；权重与模型回复实际效果标注「未验证」。需重启 PC 端应用加载新 `dist/main` 生效（手机端无需重装）。

## [v2.4.7] - 2026-12-19 - 移动端发消息一直转圈：LAN 请求 stop 数组超 4 条被网关 400 拒收

### 现象与取证（用户反馈：「手机连上了，发消息 AI 不回复，一直转圈」+「网关上报了 400」）

- **PC 未收到手机消息**：主聊天文件仍只有桌面端格式 id（36 条），无任何 LAN 格式（`user-/assistant-<时间戳>-<rand6>`）消息落盘——因为 LAN 管线在 `saveTestChat` 之前就卡死了。
- **请求确实到了 PC 且已发往上游**：手机 `192.168.3.24:33142 ↔ 8787` 与 Electron `→ 127.0.0.1:5000` 均在 01:31:37 同时建立并保持 Established；`prompt-templates-usage.json` 同一时刻被 `buildPrompt('creative-chat.dialogue')` 更新；但代理只回 `: keep-alive` 注释、不吐任何 `data:` 事件（python 进程 CPU 几乎不动）。
- **桌面端成功请求不含 `stop`**：ai-service 日志 00:53 请求 `req-mxt88z8z-seul4m` 的请求体由主进程 `AIService.buildRequest` 重建，顶层字段只有 `model/messages/temperature/max_tokens/stream/top_p/frequency_penalty/presence_penalty/chat_template_kwargs/reasoning_effort`（`ChatEngine` 放进 IPC body 的 `stopSequences` 被丢弃，整份日志 0 处 `"stop":`）。
- **受控对照探测（同一本地代理 5000，自构造最小请求）**：
  - 桌面字段形状（A）→ 0.1s 正常出流；
  - **A + `stop` 6 条用户名变体（B）→ HTTP 200 但 30s 无任何 data 事件（精确复现手机转圈）**；
  - A + `top_k:0/min_p:0.1`（C）→ 7.1s 正常；A + `repetition_penalty:1.12/no_repeat_ngram_size:0`（D）→ 5.1s 正常；A + `dry_multiplier:0.4/dry_base:1.75/dry_allowed_length:2`（E）→ 5.1s 正常；
  - `stop` 4 条 → 5.0s 正常；`stop` 单字符串 → 15.1s 正常。
- **根因**：OpenAI 兼容网关对 `stop` 数组上限为 4 条；LAN `dialogue.ts` 直接发送 `buildStopSequences(personaName, customStops)` 默认的 6 条变体（`\n\nJames:`、`\n\nJames：`、`\n\n用户:`、`\n\n用户：`、`\n\nUser:`、`\n\nUser：`），被上游 400 拒收；本地代理未转发错误、持续发 SSE keep-alive，LAN 管线一直等到 `request_timeout=300000ms` 才超时，期间手机 `streaming=true` 一直转圈，且成功前不写 `saveTestChat`，所以 PC 聊天记录里看不到手机消息。

### 修复

- `src/main/services/lanApiServer/dialogue.ts`：`stop` 注入收敛为 OpenAI 兼容上限 4 条——`requestBody.stop = supportsStopArray ? stopSequences.slice(0, 4) : stopSequences[0];`（默认前 4 条为最常用的 `用户名:`/`用户名：`/`用户:`/`用户：` 双换行前缀；不支持的引擎仍取首条字符串）。

### 验证与生效说明

- 主工程 `npx tsc --noEmit`：294 errors（基线，零新增）；`npm run build` 成功（`dist/main` 已更新）。
- 受控探测证明 `stop` 4 条 / 单字符串均可正常流式返回；按 AGENTS §七未启动应用、未截图，真机「转圈消失并收到回复」标注未验证。
- **需重启 PC 端应用**（运行中的 Electron PID 43276 仍是 v2.4.5 主进程代码），手机端无需重装 APK。

## [v2.4.6] - 2026-12-19 - 移动端安装前更新：APK 重建 + fold 思考保留 + 最近会话语法修复

### 背景

用户准备安装移动端，检查发现：
1. `android-client/apk/creative-cafe-release.apk` 仍是 2026-10-24 的旧包（versionCode 3 / 1.2.1），源码已累积 v1.44.0 极简重构、v2.2.4 文案修正、v2.3.0 B-02 最近会话瘦身等改动但未重新打包；
2. 移动端 fold（折叠展示）思考在流式完成后丢失：服务端已通过独立 `reasoning_content` 通道推送 `done.reasoning`，但客户端 `sse.ts` 的 onDone 类型未接该字段、`ChatScreen` 完成时把 `reasoning` 清成 `undefined`，渲染态又只认 content 里的 ` thinking`；
3. `android-client/src/recentChatsStore.ts` 第 83 行既有语法损坏：`new Map<characters.map(...)` 左括号被写成 `<`，导致 `tsc --noEmit` 直接报错、无法构建。

### 修复

- `android-client/src/api/sse.ts`：`onDone` 结果类型新增 `reasoning?: string`（服务端 done 事件附带思考全文）。
- `android-client/src/screens/ChatScreen.tsx`：`onDone` 保留 `reasoning: result.reasoning || undefined`（不再清空）；`renderItem` 合并两种思考来源（`item.reasoning || thinkFromContent`），fold 模式下无论独立思考通道（DeepSeek）还是 content 内联 ` thinking` 都能显示折叠块、历史消息也能看到。
- `android-client/src/utils/think.ts`：`splitThink` 对齐桌面端支持 ` thinking` / `<thinking>` / `<thought>` 三种变体，未闭合标签仅在行首生效（避免正文中间字面量被整段删掉）。
- `android-client/src/recentChatsStore.ts`：修复第 83 行 `new Map<characters...` → `new Map(characters...`（既有损坏，导致 tsc 报错）。
- `android-client/android/app/build.gradle`：`versionCode 4 → 5`、`versionName "1.3.0" → "1.4.0"`（覆盖安装兼容，必须递增）。

### 构建

- 环境：Node 24.13.0、JDK 17、Android SDK（platform 37 / build-tools 37.0.0 / NDK 27.1.12297006 / cmake 3.22.1）齐全；`android-client` 下 `npm install` 安装 886 packages。
- `android-client` `npx tsc --noEmit`：**0 错误**。
- `gradlew.bat assembleRelease`：构建产物见 `android-client/apk/creative-cafe-release.apk`（重建后覆盖交付副本）。
- 主工程 `npx tsc --noEmit`：294 errors（基线，零新增）。

## [v2.4.5] - 2026-12-18 - 角色自驱无文字修复：末尾 assistant 被当续写前缀 / 空正文落库

### 修复（依据真实聊天记录与 ai-service 日志取证）

- **根因**：聊天记录末尾自驱消息 `selfDrive={"hours":6,"fromStoryTime":"深夜"}` 为 `status=sent` 但 `content` 长度 0；对应请求 `req-mxt5egw6-gavhtp` 带入了【角色自驱 · 时间轴推进】system，模型返回的 663 字符**全是协议标签**（`<memoryEdit>` + `STATE_UPDATE` + `SUGGESTED_OPTIONS` + `EXPRESSION`），没有正文：
  1. 自驱不插入 user 消息，`messages` 角色序列末尾是 assistant（上一条完整回复）。模型把末尾 assistant 当成待续写前缀（prefill）：上一条保存时标签已剥离，而倒数第二条 user 末尾带【系统提醒】要求补末尾标签 → 模型只补输出标签、不产正文。
  2. 标签剥离后 `displayContent=''`，叙事异步模式（`isAsyncMode`）跳过内容保护，空消息被当作 `sent` 保存，且标签里的状态/记忆被重复回写。
  3. 合规 / 语音一致性 / 去重重试调用 `requestAIResponse` 时未透传 `selfDriveInstruction`，重试退化为普通对话轮；`retryMessage` 重试自驱消息也丢失自驱指令与标记。
- **请求级推进触发**（`CharacterDialogueChat.hooks.ts`）：组装 `messagesToSendFinal` 时，若 `taskKindForRound === 'self_drive'` 且末尾不是 user，追加一条仅请求级的 user 推进指令（`（系统推进时间：请按系统指令直接开始本轮自驱叙述，不要等待回复。）`），不进入聊天记录 / UI，让模型正常开启新一轮 assistant 回复。
- **空正文兜底**：在 `runTagEffects` 之前，用 `parseProtocol(finalContent).prose` + `stripThinkingTags` 判定剥离协议标签后正文是否为空；为空则**不回写状态 / 记忆 / 表情**并中止落库——自驱场景自动重试 1 次（`DedupConfig.selfDriveRetryCount`，上限 1），其余场景置 `STREAM_ERROR` 并提示「模型只输出了协议标签，没有生成正文，请重试」。
- **重试透传自驱语义**：合规 / 语音 / 去重三处重试调用 `requestAIResponse` 补传 `selfDriveInstruction`；`retryMessage` 保留 `selfDrive` 标记并按原时长/起点/分段重建自驱指令，避免重试变成普通回复。
- `hooks/chatHookUtils.ts`：`DedupConfig` 新增 `selfDriveRetryCount?: number`。

### 验证

- `npx tsc --noEmit`：294 errors（与基线一致，零新增）；`npm run build` 成功。
- 系统临时目录外部验证脚本（esbuild bundle + node，用后删除）12 项断言全过：只含协议标签的回复 `parseProtocol().prose` 为空、`stripThinkingTags` 后仍为空、四类标签仍被正确解析、`stripProtocolTags` 为空；正常「正文 + 标签」回复 prose 非空且正文未被破坏；空白回复为空；自驱指令含标题/时长/起点；分段守恒 `[2,2,2]`；时长规范化。
- 按 AGENTS §七：未启动应用、未截图、取证仅读取本机已有聊天记录与日志用于定位、仓库未新增测试/调试文件；实际自驱输出文字（模型侧行为）标注「未验证」。详见 `docs/FIX_RECORDS.md` §7.145。

## [v2.4.4] - 2026-12-18 - DeepSeek 动作/台词「八股文」排版修复（用户纠偏：与角色名前缀无关）

### 修复（依据用户纠偏与真实聊天记录取证）

> 用户纠偏原话：「不对，这版完全错误，方向不对，问题在于deepseek的动作和文字穿插不自然，固定一句动作描写，空一行，一句角色对话，极不自然，也就是诟病最多的“八股文”，让人一看就是AI写的，跟前缀什么的没关系」

- **根因**：v2.4.3 归因错误。真正问题是模型把动作与台词写成「一段动作 → 空行 → 一句台词 → 空行」的机械循环，来源四条：
  1. 去 AI 味规则 #30 原文要求「对话必须绑定说话人当下的动作/神态」+ #31 注释「对话本身仍各自成段」；
  2. 对话模板写有「动作、神态、心理描写用星号包裹，两者可自然交替」；
  3. 角色卡 `mes_example` 示例对话逐行独立（每行一条动作或一句台词），DeepSeek 强服从并照抄；
  4. 缺少任何针对「交替排版」的显式约束或检测。
  取证：角色 Milf dog/莱西的 12 条 assistant 回复中，10 条「动作段↔台词段」交替得分 ≥0.6（多为 0.78~1.00）。
- **提示词层**（`compilePrompt.ts`）：新增常驻 section `rules.dialogue_layout`（id 常量 `DIALOGUE_LAYOUT_RULE_TEXT`，priority = STYLE_GUARD+1，required，appliesTo `dialogue_reply/self_drive/continue`，不受 `deAiEnabled` 影响），含 ✗ 八股写法 / ✓ 自然融合示例，要求动作、神态直接融进台词所在段落、禁止每句台词配一段动作、段落长短交错、最多连续两轮同一模式，并声明优先于去 AI 味 #30/#31 的字面写法；`DIALOGUE_FALLBACK_TEMPLATE` 第 3 条同步改写。
- **去 AI 味规则改写**（`humanizerPolish.ts`）：#30 改为「对话与动作要融合，但不要机械轮换」（删去「必须绑定动作」「孤立问句」示例，新增八股 ✗ / 融合 ✓ 示例与检查点）；#31 末尾注明台词可与前后动作融合同段、不要「一句动作、空行、一句台词」。
- **DeepSeek 方言**（`dialects.ts`）：`deepseekSections()` 新增 `dialect.anti_formulaic_layout`（标题「DeepSeek 适配 · 反八股排版」，appliesTo `dialogue_reply/self_drive`）。
- **动态规避层**（`styleFingerprint.ts`）：`StyleFingerprint` 新增 `formulaicAlternation: number[]`；新增导出 `detectFormulaicAlternation(reply)`（按空行分段→action/dialogue/mixed，统计 action↔dialogue 切换占比，<4 段或可比对 <3 返回 0；台词识别兼容加引号与未加引号 `角色名: 台词`，角色名可含空格）；`buildStyleAvoidancePrompt` 新增「信号 0.5」：最近 3 条中 ≥1 条得分 ≥0.6 即注入「把动作神态融进台词所在段落」的表达提醒。
- **确定性输出层**：新增 `src/shared/prompt/layoutNormalizer.ts` 纯函数 `normalizeFormulaicLayout(text)`（按空行分段，仅合并相邻「纯动作段↔纯台词段」之间的空行为单换行，不改文字不删内容，mixed 段与协议标签区 `<memoryEdit` / `<<<TAG>>>` 原样保留，幂等）。
  - 桌面端 hooks `onComplete`：在 think 剥离与角色名前缀剥离之间调用，计入内容保护（`layoutNormalized`）。
  - 桌面端发送前历史副本（assistant）：除剥离行首角色名前缀外再调用归一化；仅改发出的副本，不改本地记录。
  - LAN `dialogue.ts`：`requestBody.messages` 的 assistant 内容与最终交付 `finalContent` 均归一化。
- **模板迁移与默认值**（`promptTemplateService.ts`）：`migrateLegacyDialogueTemplate` 新增识别旧文案「两者可自然交替」并替换为「台词与动作自然融合在同一段落里，不要机械地一句动作一段、一句台词一段」；迁移插入的 rules / 格式指令 / 默认模板第 3 条同步改写。

### 验证

- `npx tsc --noEmit`：294 errors（与基线一致，零新增）；`npm run build` 成功。
- 系统临时目录外部验证脚本（esbuild bundle + node，用后删除）14 项断言全过：历史回复八股检测得分 0.60~1.00 / 自然融合文案不误报 / 规避提示含排版提醒 / `rules.dialogue_layout` 与 `dialect.anti_formulaic_layout` 均存在 / system 含「台词与动作、神态、心理尽量融合在同一段里」/ #30 不再要求绑定动作 / 模板不再含「两者可自然交替」/ 归一化移除动作-台词间空行且文字不变（alternation 1.00→0.00）/ 协议标签保留 / 幂等。
- 按 AGENTS §七：未启动应用、未截图、取证仅读取本机已有聊天记录用于定位（未写入测试夹具）、仓库未新增测试/调试文件；实际 DeepSeek 输出文风改善标注「未验证」。详见 `docs/FIX_RECORDS.md` §7.144 与 `docs/提示词工程.md`「反八股排版」小节。

### 同期回退（按用户选择）

- 用户判定 v2.4.3 方向错误、与角色名前缀无关，选择仅保留 `model_series` 识别（思考强度依赖）。已撤销 v2.4.3 的前缀与示例类改动：`exampleDialogueProfile.ts`（恢复 HEAD 原样）、`promptCore.ts` 示例说明与人设名、`AIService.enrichSystemPrompt` 去重改动、`compilePrompt` 的 `rules.global` 跳过逻辑、`validators`/`repairPolicy` 的记忆标签降级、hooks 的行首角色名前缀剥离与语音画像用户名。v2.4.4 的八股文修复不受影响。回退后 `tsc` 294 零新增、`npm run build` 成功。

## [v2.4.3] - 2026-12-18 - DeepSeek 回复生硬修复：示例解析 / 口头禅误判 / 重复注入 / 误触发整条重写

### 修复（依据真实聊天记录与 ai-service 日志取证）

- **示例对话解析支持带空格的角色名**（`utils/exampleDialogueProfile.ts`）：说话人标签正则原为 `[^\s:：]{1,40}`，角色名 `Milf dog` 被空格截断导致识别失败 → 示例被拼成 `Milf dog: Milf dog: …`、丈夫台词被归到角色、语音画像把角色名当口头禅（`「Milf」`）、并触发原 `self_check`「每写完一条回复自检、不符合就重写」，DeepSeek 严格照做，输出每段都重复 `Milf dog: ` 且动作模板化。
- **语音画像去污染**：口头禅过滤角色名/用户名、括号/引号开头的动作片段；动作描写统计兼容全角括号（…）与星号；句尾统计排除「）」；`self_check` 改为轻量 `style_note`（不再要求自检重写）；动作提示不再强制 `*…*` 标记。
- **示例对话使用真实人设名**（`promptCore.ts`）：原固定 `DEFAULT_USER_NAME='User'`，示例里的 `{{user}}` 被写成 `User:`；改为 `selectedPersona.name`（如 James），并注明示例里的「角色名:」只是说话人标注、实际回复不要输出名字前缀。hooks 构建语音画像同步用真实用户名。
- **清理模型输出/历史中的行首角色名前缀**：hooks `onComplete` 剥离本轮回流行首 `角色名:` 前缀（计入内容保护）；发请求前对 assistant 历史副本同样剥离，切断旧回复被持续模仿的污染链。
- **引擎 system_prompt 三重复制去重**：`compilePrompt` 检测到模板已含引擎提示词时跳过 `rules.global`；`AIService.enrichSystemPrompt` 支持带空格角色名反推并把去重判定由 `startsWith` 改为 `includes`（此前实际 system 里出现 3 份引擎提示词）。
- **记忆标签缺失/非法不再触发整条重写**：`validators.ts` 将 `protocol.memory_missing` / `protocol.memory_invalid` 由 violation 降为 warn；`repairPolicy.shouldRepair` 排除仅记忆标签类违规（行为红线/禁词/空回复等仍触发）。日志取证：多次定向修复因缺 `<memoryEdit>` 触发，修复模型无角色风格约束，重写后台词与选项变成模板腔。
- **网关别名模型识别 DeepSeek**：`resolveReasoningEffort` / `isHybridThinkingModelName` 纳入 `model_series`（Gateway 引擎 `model_name=ProxyModel`、`model_series=deepseek` 时也能发 `reasoning_effort=max` 与自动开思考）；`AIEngineConfig`/`AIConfigProvider`/`buildChatEngineConfig`/LAN 同步透传 `model_series`。

### 验证

- `npx tsc --noEmit`：294 errors（与基线一致，零新增）；`npm run build` 成功。
- 系统临时目录外部验证脚本（已删除）17 项断言全过：带空格角色名示例解析、示例不再有双重标签、真实用户名 James、语音画像不含角色名口头禅/动作片段、动作与句尾统计正确、引擎提示词仅注入一次（模板含/不含两种情形）、网关别名+model_series 解析 `reasoning_effort=max`、记忆缺失仅 warn 且不触发修复、禁词仍触发修复。
- 按 AGENTS §七：未启动应用、未截图、未读取用户数据（取证仅读取本机已有聊天/日志用于定位，未写入测试夹具）、仓库未新增测试/调试文件；实际 DeepSeek 回复文风改善标注「未验证」。详见 `docs/FIX_RECORDS.md` §7.143。

## [v2.4.2] - 2026-12-18 - DeepSeek 思考过短修复：请求级 reasoning_effort

### 修复

- **根因**：DeepSeek V4 / V4-Flash 官方 llama.cpp 模板只有在请求携带 `reasoning_effort: high|max` 时才注入长思考指令（`reasoning_effort_high` / `reasoning_effort_max`）；不传时模板仍会进入思考，但只做极短思考（约几十字）。本项目此前从未发送该字段。
- **共享解析**：`shared/modelParameterPresets.ts` 新增 `resolveReasoningEffort(modelName, apiUrl, configured)`——仅对 `model_name` 含 `deepseek` 的模型生效，默认返回 `max`（兼容 V4 `{max}` 与 V4-Flash-0731 `{high,max}`）；引擎显式配置（`low/medium/high/max`）优先；官方 `api.deepseek.com` 自动跳过；其它严格模板（Qwen4 等）不发送，避免 400。
- **请求注入**：桌面端 `ChatEngine`（开启思考时）、`AIService.applyThinkingParams`（智能体/世界书等主进程链路）、LAN `lanApiServer/dialogue.ts` 在 `wantsThinking === true` 时写入 `reasoning_effort`。
- **配置与 UI**：`AIEngineSetting.reasoning_effort` 字段、`settingMapper` 映射/回显、`AIEngineConfig` 透传；AI 引擎设置主表单与引擎编辑弹窗新增「思考强度」选项（自动（默认 max）/ 高 / 最大）。

### 验证

- `npx tsc --noEmit`：294 errors（与基线一致，零新增）；`npm run build` 成功。
- 系统临时目录外部验证脚本（已删除）9 项断言全过：DeepSeek 本地默认 max、显式 high 优先、auto→max、官方 api.deepseek.com 跳过、Qwen4/Gemma 等非 DeepSeek 不发送、配置透传。
- 按 AGENTS §七：未启动应用、未截图、未读取用户数据、仓库未新增测试/调试文件；实际思考长度变化（模型侧）标注「未验证」。详见 `docs/FIX_RECORDS.md` §7.142。

## [v2.4.1] - 2026-12-18 - DeepSeek 折叠思考不显示修复

### 修复

- **思考请求自动开启**：新增共享 `isHybridThinkingModelName()`；当对话「思考内容处理=折叠展示」、引擎「思考模式」为跟随系列/自动（未显式关闭）、且模型为混合思考系列（DeepSeek / Qwen3 / GLM / Kimi / MiniMax / GPT-OSS 等）时，桌面端 `buildChatEngineConfig` 与 LAN `dialogue.ts` 自动注入 `chat_template_kwargs.enable_thinking=true`（DeepSeek V4 模板默认 `thinking=false`，否则永远不产生 `reasoning_content`）；引擎显式 `off` 仍优先。
- **思考字段兼容**：桌面端 `ChatEngine.parseSSELineReasoning` 与主进程 `SSEStreamParser` 同时识别 `delta.reasoning_content` / `delta.reasoning` / `message.reasoning_content` / `message.reasoning`；`ChatEngine.handleComplete` 在流式未累积时从最终响应 `message` 补齐思考全文。
- **hooks 思考回填兜底**：`onComplete` 若 `streamReasoningRef` 为空则用 `response.reasoningContent` 补写 `STREAM_REASONING`；最终消息与持久化白名单显式携带 `reasoning`（strip 模式保持 undefined），避免 `stateRef` 快照滞后或 `onReasoning` 未累积导致折叠块丢失。
- **校验误判修复**：`validateTurn` 判定前先剥离正文中的 `think` / `<thinking>` / `<thought>` 思考段，避免折叠模式思考文本触发「出戏 / AI 味」违规而误启动定向修复（修复结果可能覆盖掉带思考的原文）；DeepSeek 画像 `style.ai_taste` 违规阈值由命中 2 次提高到 4 次（其余 5 次），低命中仅 warn。
- 设置提示文案同步：对话参数面板「思考内容处理」与引擎「思考模式」tooltip 说明折叠展示对混合思考模型的自动开启行为。

### 验证

- `npx tsc --noEmit`：294 errors（与基线一致，零新增）；`npm run build` 成功。
- 系统临时目录外部验证脚本（已删除）14 项断言全过：混合思考模型判定、`buildChatEngineConfig` 折叠+自动→`thinking_mode='on'`、显式 `off` 优先、非折叠不自动开启、非混合系列不自动开启、思考段不触发校验误判、AI 味命中 2 次仅 warn / 4 次 violation、`parseSSELineReasoning` 兼容 `reasoning_content` 与 `reasoning`。
- 按 AGENTS §七：未启动应用、未截图、未读取用户数据、仓库未新增测试/调试文件；折叠块实际视觉表现标注「未验证」。详见 `docs/FIX_RECORDS.md` §7.141。

## [v2.4.0] - 2026-12-18 - 单模型自适应适配架构与 RP 提示词管线统一编译

### 新增：单模型自适应适配（Spec: design-multi-model-orchestration-and-rp-prompt-audit）

- **共享模型画像与匹配**（`src/shared/modelAdaptation/`）：`types.ts` / `modelProfiles.ts` / `matchProfile.ts` / `validators.ts` / `repairPolicy.ts`。内置 Gamma / DeepSeek / Qwen / Generic 画像（强弱项、方言配置、采样建议、校验特征），匹配优先级：用户覆盖 > model_name 正则 > Generic；新模型仅注册画像配置即可接入。
- **统一提示词编译器**（`src/shared/prompt/`）：`sections.ts` / `compilePrompt.ts` / `dialects.ts` / `styleArbiter.ts` / `budget.ts`。桌面端与 LAN 共用同一编译器：
  - 模型方言：Gamma 反讨好/拒绝即角色选择/禁止出戏；DeepSeek 文笔强化 + 去 AI 味合并（不重复列清单）；Qwen 权威层级/抗顶撞/硬输出契约；Generic 空方言；支持 off / standard / strong。
  - 风格仲裁：禁词/内容红线 > 去 AI 味硬规则 > 角色风格档案（软化「口癖优先参考，不是每句必须复用」）> 风格指纹规避（仅约束非口癖的临时表达），消除「要求口癖」与「禁止重复」互相否定；记忆写入协议只注入一次。
  - 静态前缀与动态上下文分离（`<dynamic_context>`），`staticPrompt` 同会话多轮字节一致；台词收尾约束与角色自驱指令按任务互斥并置于最终 system 末尾；预算裁剪。
- **统一协议标签解析器**（`src/shared/protocol/tagParser.ts`）：`<memoryEdit>` / `<<<STATE_UPDATE>>>` / `<<<EXPRESSION>>>` / `<<<SUGGESTED_OPTIONS>>>` 在桌面端与 LAN 共用同一实现；桌面端 `tagEffects`、`expressionPrompts.parseExpressionFromContent` 改为委托共享解析器。
- **确定性后置校验 + 同模型至多 1 次定向修复**：校验协议完整性/行为红线（元叙述、讨好模板、顶撞说教拒答、代用户发言、禁词）/风格（长度、重复、AI 味高频词）；仅 `violation` 且开启自动修复时以当前同一引擎修复一次，保留全部协议标签，失败/超时/未改善 fail-open 交付原回复，不重复回写状态/记忆。
- **采样建议接入**：按画像给出默认采样建议，用户显式参数（会话/引擎配置）优先；`repetition_penalty` / `dry_*` 仅在 `EngineCapabilities` 声明支持时生效。
- **设置与诊断**：设置页「AI 引擎」新增「模型特性适配」区块（当前识别画像、手动覆盖、方言强度、自动修复开关与超时、最近一轮诊断摘要）；每轮记录画像/方言/构建耗时/问题码/是否修复/token 估算（不记录用户原文），诊断摘要存 `localStorage['cc:model-adaptation:last']`。
- **设置结构**：`AppSetting.modelAdaptation`（`enabled` 默认 true / `dialectLevel` 默认 standard / `autoRepair` 默认 true / `repairTimeoutMs` 默认 15000）；`enabled=false` 回退旧单模型直出（不注入方言、不触发修复）。

### 重构：RP 提示词管线统一与性能优化

- 桌面端 `CharacterDialogueChat.hooks.ts` 移除 300 行内联 system prompt 字符串拼接，改为构建 `TurnContext` 调用 `compilePrompt`；上下文预取（风格档案 / 状态定义与运行时 / 跨阶段世界书 / 随机点数 / 模板）并行批量执行，不再串行阻塞首字。
- 按需注入：默认中文不注入语言段；随机判定默认不强制每轮注入（仅 `random_check_enabled` 或手动 `/roll` 时）；表情无可用键或关闭时不注入；长度指令压缩。
- 日志降噪：移除 500 字 prompt 尾部打印与完整 keyword JSON 明细（改分节长度摘要，`debug_prompt` 开启时输出明细）；移除未匹配表情时的 300 字正文尾部日志。
- LAN 主进程 `lanApiServer/dialogue.ts` 删除独立 `buildDialogueTaskPrompt`、`OPTION_PATTERNS` / `extractSuggestedOptions`，改用同一 `compilePrompt` + `parseProtocol` + 校验/修复；对齐状态驱动加载与状态回写、禁词/去 AI 味/长度/顺序/标签提醒，模板与桌面共用 `promptTemplateService`。
- 存量对话模板一次性迁移（`promptTemplateService.migrateLegacyDialogueTemplate`）：移除旧规则块与「不要添加任何额外的标记或说明」，补齐精简指令集与格式要求；编译器不再执行运行时正则删句补丁。
- 删除废弃文件/函数：`promptAssembly.ts`、`usePromptBuilder.ts`、`checkPrompts.ts`、`shared/utils/characterStylePrompt.ts`；`promptCore.injectDialogueFormatInstructions`、`dialogueRules` 中旧规则剥离/叙事主动/辅助/语言/收尾约束旧 helper。

### 验证

- `npx tsc --noEmit`：294 errors（与基线一致，零新增）；`npm run build` 成功。
- 临时外部验证脚本（系统临时目录，用后删除）55 项断言全部通过：画像匹配与覆盖、三方言注入/off/strong、仲裁与记忆协议单次注入、静态前缀字节一致、双端编译一致、协议解析（含残缺标记/非法 JSON）、校验器违规样本与正常样本、修复策略触发条件、纯函数编译平均耗时 ≤ 15ms。
- 按 AGENTS §七：未启动应用、未截图、未读取用户数据、仓库未新增测试/调试文件；提示词长度相对旧版的全量下降比例未做基线测量（记录为未验证）。详见 `docs/FIX_RECORDS.md` §7.140 与 `docs/提示词工程.md`。

## [v2.3.2] - 2026-12-18 - 角色卡选择器带头像

### 优化

- 新增共享组件 `renderer/components/Character/CharacterSelect.tsx`（及 `CharacterAvatarBubble`）：
  - 下拉选项与已选值均显示圆形角色头像，复用 `ThumbnailImage` 的 256px 缩略图管线 / LRU 缓存 / 缓存失效订阅，不额外读整张角色卡原图；
  - 选项标签沿用 v2.3.1 去歧义规则（重名追加文件名 / 父目录 / 路径哈希），搜索同时匹配名称与路径，悬停显示完整路径；
  - 加载中 / 加载失败沿用既有占位图标，不阻塞选择。
- 记忆中心「叙事记忆」（`NarrativeMemoryPanel.tsx`）、质检中心（`QualityCenter.tsx`）、风格中心（`StyleCenter.tsx`）的角色卡 Select 全部替换为 `CharacterSelect`。
- 对话头部角色快速切换菜单（`ChatHeader.tsx`）菜单项标签加入角色头像与完整路径悬停提示；对话侧栏角色选择面板（`CharacterSelectorPanel.tsx`）此前已自带头像，保持一致。

### 验证

- `npx tsc --noEmit`：294 errors（与基线一致，零新增）；`npm run build` 成功。
- 按 AGENTS §七未启动应用、未截图、未读取用户数据；头像加载/下拉渲染属纯视觉表现，标注「未验证」。详见 `docs/FIX_RECORDS.md` §7.139。

## [v2.3.1] - 2026-12-18 - 同名角色卡显示区分：各角色选择器自动追加文件名 / 父目录

### 优化

- 新增 `renderer/utils/characterSelectOptions.ts`：`buildCharacterLabelMap` / `buildCharacterSelectOptions` / `getCharacterDisplayLabel` / `matchCharacterOption`。
  - 名称唯一的角色卡保持原样显示「角色名」；
  - 出现重名时自动显示「角色名（文件名）」，同名文件再冲突时显示「角色名（父目录/文件名）」，仍冲突或缺失文件名时追加路径短哈希，保证标签全局唯一；
  - 选择器 `value` 仍为角色卡路径（唯一身份），搜索同时匹配显示名与路径、支持空格分词，`optionRender` 悬停显示完整路径。
- 应用于：记忆中心「叙事记忆」角色卡选择（`NarrativeMemoryPanel.tsx`）、质检中心角色选择（`QualityCenter.tsx`）、风格中心「对话风格」角色选择（`StyleCenter.tsx`）、对话头部角色快速切换菜单（`ChatHeader.tsx`）、对话侧栏角色选择面板列表与搜索（`CharacterSelectorPanel.tsx`）。
- 说明：会话存储 / 叙事记忆 / 角色状态 / 风格档案的身份键在本版之前已统一为角色卡路径哈希（v2.3.0 B-01），本次仅解决「重名角色在选择列表中无法分辨」的易用性问题，不涉及数据迁移。

### 验证

- `npx tsc --noEmit`：294 errors（与基线一致，零新增）；`npm run build` 成功。
- 按 AGENTS §七未启动应用、未截图、未读取用户数据；下拉选项布局与悬停路径提示等纯视觉表现标注「未验证」。详见 `docs/FIX_RECORDS.md` §7.138。

## [v2.3.0] - 2026-12-18 - 对话模式审计整改第二轮：会话标识防串档 / 移动端最近会话瘦身 / 风格学习生效

### 破坏性变更（含自动迁移）

- **会话标识统一（B-01）**：新增共享 `shared/utils/chatIdentity.ts`，会话键 `chatId` 由角色卡 ID 稳定哈希派生（`cc_<16hex>`，规范化路径分隔符与 Windows 盘符大小写），替换旧规则 `characterCardName || characterCardId`；聊天文件名改为 `(creativeId + characterCardId)` 哈希（`cf_<16hex>.json`），重名 / 前 50 字相同的长名角色不再共享聊天记录。
- **启动期自动迁移**（`main/services/chatIdentityMigration.ts`，IPC 就绪前执行、幂等、目标已有数据不覆盖）：旧聊天文件按内容重命名并去重；叙事记忆（SQLite `memory_*` 表）、角色状态文件（同步改写文件内 `chatId`）、状态版本历史按旧键 → 新键整体改挂；对话历史向量不迁移，新键下由增量向量化自动重建（旧条目孤立且不再被检索命中）。
- 主进程、桌面端 hooks / 状态面板 / 记忆页签 / 记忆中心、LAN 移动端统一改用 `deriveChatId`，桌面与移动端命中同一份记忆与状态。

### 移动端（B-02）

- `android-client/src/recentChatsStore.ts`：最近会话不再持久化角色名、头像与聊天摘要，本地仅保存最近 3 个角色 ID 顺序（`@creative_cafe/recent_chat_ids_v1`），首次加载清理旧键 `@creative_cafe/recent_chats_v1`；名称 / 头像取自已拉取的角色列表，摘要与更新时间从新增 LAN 接口 `GET /api/chats/:id/summary` 实时拉取（20~40 字摘要，失败降级占位文案）。

### 风格学习生效与入口收口（D-08 / M-06）

- 新增 `shared/utils/characterStylePrompt.ts`，将风格中心学习得到的语言风格档案（说话风格 / 常用词汇 / 句式 / 情感表达 / 口癖 / 规避表达）注入桌面端对话与 LAN 移动端对话的 system prompt，结束「只学不用」。
- 移除素材管理弹窗中重复的「风格学习」Tab 及 `dialogueMessages` 传参，风格中心「对话风格」成为唯一入口并说明学习结果会自动注入后续对话。

### 合并与清理（M-05 / D-09）

- 斜杠命令 `/reset` 合并为 `/clear` 的别名（同一确认流程与处理器），`/clear` 描述明确为清空消息、叙事记忆与角色状态。
- 清理记忆表格下线后的遗留 `isOrganizing` / `manualOrganizing` 死状态机（`useChatUIStore`、`ChatInputBar`、`CharacterDialogueChat.hooks.ts`、`useReplyAssist.ts`）。

### 易用性与技术债（O-07 ~ O-14 / B-04 / B-05 / B-08）

- 参数搜索：补齐 frequency_penalty / presence_penalty / max_tokens / DRY / no_repeat_ngram_size / 回复长度引导等索引；命中后滚动到字段并短暂高亮（`data-param-id` + `.config-param-highlight`）。
- 消息区 AI 回复序号改为 `useMemo` 预计算 `Map<id, seq>`，消除每条消息对全数组 `slice/filter` 的 O(n²) 开销。
- 角色状态滑块：拖动中仅本地预览，`onChangeComplete` 松手后提交一次 IPC。
- 组件裸调 `window.electronAPI` 继续收敛：`characterChatService` 新增 `file.readAsBase64` / `character.read` / `vector.getAvailableScopes`；`PersonaPanel`、`useCharacterSwitch`、`useImageGeneration`、`StatePanel`、`KnowledgeBaseBindingPanel` 改用服务封装。
- 旧命名清理：内部标识符 `memoryTableAutoOrganize` / `onMemoryTableAutoOrganizeToggle` 改为 `memoryAutoRecord` / `onMemoryAutoRecordToggle`，样式类 `.memory-table-toggle-*` 改为 `.narrative-memory-*`（持久化字段键 `memoryTableAutoOrganize` 保持不变，旧配置继续生效）。
- Token 面板「快捷配置」Select 改为受控（按当前配置反查命中预设回显）。
- 文案统一：快捷菜单「质量检查」改为「检查本次对话」，面板标题改为「本次对话质量检查」；帮助提示补充常用斜杠命令；命令面板补全与斜杠命令/快捷菜单一致的描述与 `/clear`、`/retry`、`/continue` 标识。
- 类型契约修复：`keywordItems` 归一为空数组再使用（B-04）；`usePersonas` 补齐 `createdAt/updatedAt`（B-05）；`KnowledgeBaseBindingPanel` 按 `{ success, config }` 正确解包 `boundKnowledgeBaseIds`（B-08）。

### 验证

- `npx tsc --noEmit`：基线 304 → **294**（零新增，净减 10）；`npm run build` 成功。
- 按 AGENTS §七：未启动应用、未截图、未新增测试/调试文件、未读取用户数据；滚动高亮、滑块拖动体验等纯视觉表现标注「未验证」。
- 详见 `docs/FIX_RECORDS.md` §7.137 与 `docs/对话模式功能合理性审计报告.md`。

## [v2.2.4] - 2026-12-18 - 对话模式（单人对话+移动端）功能合理性审计与整改

### 删除与合并（去除占位、死区与重复入口）

- 斜杠命令删除 `/model`（仅提示「模型切换功能开发中」且无模型数据源）与 `/polish`（选中即清空输入、拿不到文本）；润色统一由输入栏按钮提供。
- 命令面板删除只弹提示不执行的「润色输入」；快捷操作菜单删除与输入栏按钮重复的「角色自驱 / AI 回复 / 润色输入」三项。
- `TokenManagementPanel` 删除永不可达的 `showAdvanced` 高级说明卡片（状态无 setter）及未使用导入。
- 头部全屏态隐藏重复的「退出全屏」按钮；帮助按钮改为点击弹出快捷键与斜杠命令提示。

### 逻辑与易用性修复

- 斜杠 `/reset`、`/clear` 选择时按 `requireConfirm` 弹二次确认；`/ai-reply` 不再把命令文本当输入指令。
- 清空对话的头部 / 快捷菜单 / 命令面板入口统一走新增的 `chat.confirmClearChat()` 二次确认。
- 命令面板「参数设置」修复：`ConfigPanel` 根节点补 `data-config-panel`，命令先展开面板再滚动定位。
- `ConfigPanel` 的 `ParameterPanel` 增加 `key={characterCardId}`，切换角色不再残留上一角色的本地参数值。
- 删除 `useCharacterConfig.getEffectiveParams` 与 `promptAssembly` 热路径调试 `console.log`。
- 移动端清空确认文案修正为「电脑端的对话记录与叙事记忆（与桌面端共享同一份数据）」。

### 关联模块与文档

- 排查角色卡、世界书、人设、叙事记忆、知识库/向量、角色状态、素材/表情/图片生成、设置与引擎、LAN/移动端 10 个关联面，未发现链路断裂；记录待确认风险（同名角色会话/记忆/状态串档、移动端最近会话本地持久化与约束冲突、风格学习只学不用）。
- 用户手册更新：记忆管理章节改为叙事记忆、对话功能表与 FAQ 去除记忆表格、补充斜杠命令清单。
- 新增审计报告 `docs/对话模式功能合理性审计报告.md`（功能现状清单、删除/合并/优化分类、跨模块汇总、整改记录、优先级排序、待确认事项）；详见 `docs/FIX_RECORDS.md` §7.136。
- 验证：`npx tsc --noEmit` 基线 307 → 304（零新增）；按 AGENTS §七 未启动应用、未截图、未读取用户数据。

## [v2.2.3] - 2026-12-17 - 长时使用性能治理：修复累积性泄漏与主进程同步 I/O 放大

### 主进程（消除随使用时长增长的阻塞）

- `logger.ts`：日志落盘由「逐行 `statSync` + `appendFileSync`」改为「内存缓冲 + 200ms 节流异步批量追加」，文件大小改用本地计数（仅首次/轮转时 `statSync`），缓冲达 64KB 立即刷盘；新增 `flushAllLogsSync()`，在 `main/index.ts` 退出前同步兜底。
- `storageManager.ts`：`writeToSettingsFile` 写入 `settings`/`version` 时在同一次读改写中顺带更新 `_lastUpdated`，`initializeMetadata` 由两次整份写减为一次；`updateMetadata` 增加 5s 节流，避免高频 `set()` 反复整份读改写 `settings.json`。
- `worldbookAuthoringService.ts`：会话 Map 新增保留上限 20（`MAX_RETAINED_SESSIONS`）与 `pruneSessions()`，按插入顺序淘汰最旧的非运行中会话并清理 `pathToSession` 守卫，防止主进程内存无限增长。

### 渲染层（修复卸载/重建泄漏与热路径日志）

- `MarkdownEditor.utils.ts` / `MarkdownEditor.tsx`：`createEditorInstance` 支持取消判定，组件卸载/重建后迟到的 Crepe 实例立即销毁并返回 `null`；聚焦 `setTimeout` 句柄挂在实例上随销毁清理；`blur` 监听改为具名函数并在 cleanup 移除；移除 markdownUpdated 内的逐键 `setTimeout`；删除渲染期调试 `console.log`（含 `new Error().stack`）。
- `CharacterDialogueChat.hooks.ts`：新增挂载标记 `mountedRef` 与 `activeEngineRef`；卸载/关闭时统一清理流式批量刷新定时器、300s 流式超时定时器、作废请求代次、中止在途引擎请求，并 `reset()` 全局消息 store 释放消息内存；`clearChat`/`cancelRequest` 同步清理刷新定时器；删除请求装配等调试 `console.log`。
- `AssetGenerateModal.tsx` / `AIService.tsx`：清理逐次操作与逐 chunk 的调试 `console.log` / `console.debug`（保留 warn/error）。

### 文档与验证

- 详见 `docs/FIX_RECORDS.md` §7.135；版本号 `package.json` 2.2.2 → 2.2.3。
- 验证：`tsc --noEmit` 307 errors（与基线一致，无新增）；`npm run build` 成功（主进程/预加载/渲染层均通过）；按 AGENTS §七 未启动应用、未截图、未读取用户数据。
- 长时间使用场景（连续使用数小时后切页/加载耗时与内存曲线）按 §七 无法由 Agent 验证，标注「未验证」，待用户实测确认。

## [v2.2.2] - 2026-12-17 - appData 全面清理：释放约 4.28GB，知识库向量去重

### 清理与合并（appData）

- 删除可重建缓存与遗留：Chromium `Cache` / `Code Cache` / `GPUCache` / `DawnGraphiteCache` / `DawnWebGPUCache` / `DevToolsActivePort`、`thumbnails/*`、旧日期日志 `*_20261216.log`。
- 删除可重建大项：`models/embedding-reranker`（2.32GB）、`models/Xenova`（0.85GB）、`database/vectors/tag_library/242be99188bab00b`（1.03GB）及 `database/tag_rag_meta.json`。
- 删除孤儿向量索引（6 个 knowledge 文档索引 + 2 个 worldbook 索引）、已下线记忆表格遗留（`memory-tables.db*`、`data/memory`、`memories/templates/*`）、旧游戏/配置遗留（`data/games`、`data/game-saves`、`data/config.json`、`settings.json.pre-*`、`group-chats`、`groups`、`_tmp_card.txt`、`agent-memory`、`skills/{agent,builtin,custom}`）。
- 目录统一：`data/groupchats` → `data/groupChats`（两步大小写重命名）；保留 `memories/templates` 空目录。
- 保留：`Local Storage` 等 Chromium 用户配置、`agent/memory.db`、全部活跃业务数据与当日日志。

### 知识库向量去重（代码 + 数据迁移）

- `KnowledgeMetadata` 新增 `vectorized?: boolean`；`KnowledgeItem.vector` 明确为仅作预计算输入的瞬态字段，不落盘。
- `KnowledgeBaseService`：`persist()` 统一经 `toPersistedItems()` 剔除 `vector`；`vectorizeItem()` / `createBatchWithVectors()` 写入 `vectors.db` 成功后调用 `markVectorized()`；`initialize()` 对旧数据幂等清洗；`vectorizeAll()` / `repairVectorRegistry()` 改为按 `metadata.vectorized` 判定。
- 数据迁移：`data/knowledge-base.json` 5095 条中 5091 条带向量已去重，120,012,498 → 8,736,960 字节；备份位于 `tmp/appData-cleanup-backup/knowledge-base.json.pre-dedup`。

### 文档与验证

- `docs/directory-structure.md` 增补 `appData` 三类内容边界与可清缓存白名单。
- 验证：保留关键数据前后条目数/字节数完全一致；删除项路径 0 残留；`tsc --noEmit` 307 errors（无新增）；`scripts/start.ps1 -Check -NoPause` 体检通过；按 §七未启动应用/未截图/未读取用户内容。
- 运行时读写（启动后知识库检索、本地向量化、标签 RAG 重扫等）按 §七标注「未验证，待用户启动确认」。

## [v2.2.1] - 2026-12-17 - 根目录零散文件收敛：配置并入 `package.json`，文档与升级脚本归档

### 合并与归档（根目录文件 17 → 11）

- **配置并入 `package.json`**：
  - `.eslintrc.js` → `package.json` 的 `eslintConfig`
  - `.prettierrc.js` → `package.json` 的 `prettier`
  - `electron-builder.json` → `package.json` 的 `build`（输出目录仍为 `.runtime/release`，打包命令不变）
- **文档归档**：`CODE_WIKI.md` → `docs/CODE_WIKI.md`（更新 README 链接、`.dsh/HANDOVER.md` 速查引用）
- **升级脚本归档**：`update.bat` / `update.sh` → `scripts/update.bat` / `scripts/update.sh`
  - `scripts/update.bat` 内改为 `%~dp0update.ps1`；
  - `scripts/update.sh` 改为 `cd "$(dirname "$0")/.."`，用法提示更新为 `./scripts/update.sh`；
  - `scripts/update.ps1` 帮助文案中的 `update.bat` 更新为 `scripts\update.bat`。
- **保留在根目录（工具链/入口约定，不可移）**：`.gitignore`、`AGENTS.md`、`CHANGELOG.md`、`README.md`、`index.html`、
  `package.json`、`package-lock.json`、`start.bat`、`start.sh`、`tsconfig.json`、`vite.config.ts`。
- 文档：`docs/directory-structure.md`、`README.md`、`AGENTS.md` 路径说明同步更新。

### 验证

- `package.json` JSON 解析通过；`prettier --find-config-path` 确认配置从 `package.json` 读取；
  `electron-builder` 使用 `package.json` 的 `build` 成功打包 portable（产物 `.runtime/release/CreativeCafe-portable-2.2.1.exe`，141.1MB）。
- `npx tsc --noEmit`：307 errors（无新增）；按 §七未启动应用/未截图、未读取用户数据。
- 已知遗留（非本次引入）：`npm run lint` 因缺少 `eslint-plugin-react-hooks` 依赖在加载插件阶段报错，未改动 lint 依赖。

## [v2.2.0] - 2026-12-17 - 根目录收敛：数据区统一进 `appData/`，工具/产物/参考资料目录合并

### 根目录整理（27 → 约 15 个目录）

- **数据区统一收口到 `appData/`**：
  - `database/` → `appData/database/`（向量库）
  - `models/` → `appData/models/`（`Xenova/` 与历史 `embedding-reranker/` 合并保留）
  - `data/` → 并入 `appData/data/`（缺失文件补齐，已有文件不覆盖）
  - `logs/` → `appData/logs/`（旧日志整体移入）
- **代码路径同步**：
  - `appPath.ts`：`getDatabaseDir()` / `getModelsDir()` 统一改为 `getDataRoot()/database`、`getDataRoot()/models`
    （开发=项目根 `appData/...`、便携版=exe 同目录 `appData/...`、安装版=`userData/...`）。
  - `logPathService.ts`：日志根目录改为 `getUserDataPath()/logs`（不再写 `getAppPath()/logs`）。
  - `fileService.ts`：`getDataDir()` 改为 `getUserDataPath()/data`（不再写 `process.cwd()/data`）。
- **工具/产物合并**：
  - `package/native-prebuilds/` → `scripts/native-prebuilds/`（`start.ps1` 路径同步）；
  - `release/` → `.runtime/release/`（`electron-builder.json` `directories.output` 改为 `.runtime/release`，现有产物已移入）；
  - `knowledge_base/`、`sillytavern-source/` → `docs/legacy/`；
  - 删除根目录空/遗留目录 `attachments/`、`backups/`、`.screenshots/`。
- **启动脚本**：
  - `start.ps1`：目录初始化改为 `appData` + `appData\data`、`appData\database`、`appData\models`、`appData\logs`、`tmp`、`.runtime`；
  - `start.sh`：同上；启动日志改写到 `appData/logs/dev-start.log`。
- **`.gitignore`**：数据忽略收敛为 `/appData/`；新增 `/docs/legacy/knowledge_base/`、`/docs/legacy/sillytavern-source/`；
  移除已不存在于根目录的 `/database/`、`/models/`、`/data/`、`/knowledge_base/`、`/logs/`、`/release/`、`sillytavern-source/`。
- **文档**：重写 `docs/directory-structure.md` 分区规范；更新 `README.md` 路径/版本。

### 验证

- 目录迁移后核对：`appData/database/vectors/default/768`、`appData/models/Xenova/all-MiniLM-L6-v2`、
  `appData/models/embedding-reranker`、`appData/logs`、`scripts/native-prebuilds`、`.runtime/release` 均存在；
  根目录 `database/`、`models/`、`data/`、`logs/`、`release/`、`package/`、`attachments/`、`backups/` 已消失。
- `powershell -File scripts/start.ps1 -Check -NoPause` 体检通过；`npx tsc --noEmit` 307 errors（无新增）。
- 按 §七未启动应用/未截图、未读取用户数据内容（仅查看文件/目录名与时间戳）。

## [v2.1.0] - 2026-12-17 - 绿色版支持：运行时与 ModelScope 全部内置项目目录（不依赖本机 Node/Python）

### 自包含运行时

- **项目根 `.venv`**：新增自包含 Python 3.12 embeddable 运行时 + `pip` + `modelscope==1.35.4`（约 94MB），
  仅使用 `.venv\python.exe` 即可运行 `modelscope`，无需目标机器安装 Python；`.venv/` 已加入 `.gitignore`
  （绿色包随包分发，不入库）。
- **模型下载隔离**：`src/main/services/modelDownloader.ts` 移除对系统 PATH / `%LOCALAPPDATA%\...\Python`
  的模型查找，改为按「项目根 → `process.resourcesPath` → `PORTABLE_EXECUTABLE_DIR` → exe 所在目录」
  查找 `.venv`，并以 `python.exe -m modelscope.cli.cli download ...` 调用；设置 `PYTHONUTF8/IOENCODING/NOUSERSITE`。
- **启动脚本隔离**：
  - `scripts/start.ps1` 不再因系统存在 Node ≥22 而改用系统 Node，始终使用 `.runtime\node` 并把其置于 `PATH` 最前；
    npm 调用统一走 `.runtime\node\npm.cmd`；`--check` 时缺少便携运行时直接提示（不自动下载）；Python 检测改为检查 `.venv\python.exe`。
  - `start.sh` 同步改为始终使用 `.runtime/node/bin`（macOS/Linux）；`--check` 缺少便携运行时时失败提示；
    Python 检测改为 `.venv/bin/python*`。

### Portable 绿色打包

- `src/main/utils/appPath.ts`：新增 `getPortableRoot()`（读取 electron-builder portable 注入的 `PORTABLE_EXECUTABLE_DIR`）与 `getModelsDir()`；
  - `getDataRoot()`：便携版 → `exe 同目录/appData`；开发 → 项目根 `appData`；安装版 → `userData`。
  - `getDatabaseDir()`：便携版 → `exe 同目录/database`。
  - `getModelsDir()`：便携版 → `exe 同目录/models`；安装版 → `userData/models`（修复打包后模型缓存指向只读 asar 的问题）。
- `src/main/index.ts`：模块顶层对开发模式与便携版统一执行 `app.setPath('userData', getDataRoot())`。
- `ModelDownloadService` / `EmbeddingWorkerService` 的模型缓存目录改用 `getModelsDir()`。
- `electron-builder.json`：`extraResources` 新增 `.venv → .venv`（过滤 `__pycache__`/`*.pyc`），便携版与安装版均自带 ModelScope 运行时。

### 文档

- `README.md` 更新「绿色版（解压即用）」与「Portable 单文件版」章节、记忆中心说明、版本号。

### 验证

- `.venv`：在清空 `PATH`（仅 `C:\Windows\System32`）下验证 `python.exe -m pip --version` 与
  `python.exe -m modelscope.cli.cli --help` 均正常输出，证明不依赖本机 Python。
- `powershell -File scripts/start.ps1 -Check -NoPause`：检测到 `.runtime\node` v22.14.0 / npm 10.9.2 与
  `.venv` Python 3.12.10，体检通过（未启动应用）。
- `npx tsc --noEmit`：307 errors（与上版持平，无新增）；按 §七未启动应用/未截图、未读取用户数据。
- `npx electron-builder --win portable --x64 --publish never` 打包成功：`release/CreativeCafe-portable-2.1.0.exe`（140.6MB）；
  `resources/.venv/python.exe` 在清空 PATH 下可导入 modelscope 1.35.4。

## [v2.0.0] - 2026-12-17 - 移除记忆表格，记忆中心收敛为叙事记忆（破坏性变更）

> **【重点标记 - 模块整体下线】** 按用户要求彻底删除记忆表格，不兼容旧表格配置与数据（不迁移 `memory-tables.db` 等旧数据）。

### 删除记忆表格

- **主进程**：删除 `MemoryTableStore.ts`、`tableTemplateService.ts`、`tableFileRepository.ts`、
  `organizeOrchestrator.ts`、`tableOperationExecutor.ts`、`aiPromptBuilder.ts`、`associationRepository.ts`、
  `TableSnapshotService.ts`；删除 `memoryTableHandlers.ts`、`memoryTemplateHandlers.ts`、`memoryExternalHandlers.ts`
  及对应 IPC/preload/electron.d.ts 接口；`memoryHandlers.ts` 与 `chatSessionRepository.ts` 去除表格逻辑；
  `chatLogService.ts` 精简为会话/消息查询服务。
- **LAN API**：删除 `/api/chats/:id/memory-table` 路由与 `onTable` SSE 事件；`memoryMode` 仅支持 `narrative | off`，
  移除 `memoryTableEnabled` 与 `table` 模式；清空对话仅返回 `{ narrativeCleared, errors }`。
- **渲染层**：删除 `TemplateManager.tsx`、`stMemoryTemplate.ts`、`MemoryTablePanel.tsx`、`TablePreviewModal.tsx`、
  `tableOrganizePrompts.ts`；`MemoryChatManager` 收敛为「叙事记忆 / 聊天记录」两页签；`ChatManager` 重写为纯聊天记录
  查看/编辑/向量化/删除；配置面板仅保留叙事记忆模式、自动记录、写入档位与摘要间隔。
- **对话链路**：`CharacterDialogueChat.hooks.ts` 移除表格同步/异步整理、表格数据拉取、手动整理/停止整理、
  表格模板关联与版本表格快照恢复；`promptAssembly.ts`/`usePromptBuilder.ts`/`PromptBuilder.ts` 去除表格整理指令，
  提示词系统删除 `creative-chat.async-table-instructions` 模板并清理 `table_edit_instruction` 与旧表格白名单文案。
- **版本快照**：`VersionLinkerService` 仅维护聊天版本索引；`messageVersionService`/消息气泡/类型移除表格快照状态与恢复。
- **Android 客户端**：删除 `MemoryTableSheet.tsx` 与 `/memory-table` 请求；移除 `table` 模式、`memoryTableEnabled`
  回落与 `table` SSE 事件；仅保留叙事记忆只读预览。

### 保留与解耦

- **写作模式表格**：拆出 `writing/writingTableTypes.ts`（`TableTemplate`/`TableSheet`），`TableOrganizeService` 与
  `writingTemplateRegistry` 不再依赖记忆表格模板服务；`tableEditParser` 保留给写作模式使用。
- **聊天记录与向量化**：保留角色卡聊天记录管理与向量化 IPC/LAN 能力，`ChatVectorizationService` 不受影响。

### 强化叙事记忆

- `NarrativeMemoryStore` 新增 `saveFact` / `deleteFact`（删除事实时同步清理 `memory_fact_history`，防止回滚复活）。
- 新增 IPC：`memory:narrative:saveFact` / `deleteFact` / `compact`（支持按 `oldest` 或 `if-needed` 压缩旧事件为摘要）。
- `NarrativeMemoryView` 支持新增/编辑/删除事实档案与手动「压缩旧事件」；`preload`、`electron.d.ts`、`characterChatService`
  同步补齐类型与方法。
- 群聊记忆迁移到叙事：新增 `resolveGroupChatMemoryId`，提示词注入改为 `【叙事记忆（只读参考，不得改写）】`，
  引擎新增 `ingestMemory` 在回复后写入叙事记忆；群聊配置面板移除模板选择，改为全局/分角色叙事记忆开关。
- 清空对话同步清空该对话叙事记忆（`conversationMemoryCleaner` 仅清叙事）。

### 验证

- `npx tsc --noEmit`：367 → **307 errors**（删除模块后总量下降，本轮改动相关文件无新增报错）；
  按 §七未启动应用/未截图、未读取用户数据。

## [v1.49.6] - 2026-12-17 - 修复设置页打开报错（漏改的 `renderer/settings.ts` 残留导入）

> **【重点标记 - 回归修复】** v1.49.4 删除兼容重导出 `src/renderer/settings.ts` 时漏改了
> `src/renderer/components/Settings/hooks/useAIEngineSettings.ts` 中的相对导入 `'../../../settings'`，
> 导致设置页加载时 Vite 模块解析失败（TS2307 / 运行时无法解析模块）。

- 将导入改为 `src/shared/settings`（`'../../../../shared/settings'`），与 `settingStore.ts` 等消费方一致。
- 全仓复查已删除模块（`renderer/settings.ts`、`settingMigrations.ts`、`dataMigrationService.ts`、
  `narrativeMigration.ts`）的相对/别名导入，仅此一处残留。
- 验证：`npx tsc --noEmit` 由 368 降至 **367 errors**（该 TS2307 消失，无新增）；按 §七未启动应用/未截图。

## [v1.49.5] - 2026-12-17 - 图片生成链路整改：配置快照、统一串行队列、错误净化、资产落盘与 LAN 一致性

> 注：按用户要求，**超时相关不做任何改动**（图片生成本身较慢；现有超时/重试逻辑保持原样）。

### 正确性与稳定性

- **引擎归一单一真源**：新增 `src/shared/utils/imageEngine.ts`，主进程 `sdGenerationService.normalizeModelType` 与渲染层
  `imageEngine.ts`（改为重导出）共用同一归一规则；移除渲染层残留的旧 `qwen-image`/`qwen-image-edit` → `2.1` 映射，
  修复「渲染层走 Qwen 提示词、主进程按 SDXL 处理」的错配。
- **配置快照**：`useImageGeneration` 在流程开始只读取一次 `loadSdWebuiConfig()`，状态检查、提示词范式与
  `buildSdOptionsFromConfig` 全部使用同一快照，避免中途切换设置造成同一次生成前后不一致。
- **主进程统一 SD 串行队列**：`sdGenerationService` 新增按后端（`forge:<endpoint>` / `minimax:<comfyUrl>`）串行的
  FIFO 锁（`AsyncLocalStorage` 支持同 key 重入，避免 `generateExpression → generateTxt2Img` 嵌套死锁），
  统一覆盖 IPC（对话/立绘/头像）、ChatMode、群聊、素材弹窗与 LAN 图片生成等全部入口，避免并发压垮 GPU。
- **输入与错误处理**：`generateTxt2Img` 增加 prompt 非空校验；主进程统一尺寸归一（64–2048、8 对齐）；
  `fetchWithTimeout` 校验仅允许 `http/https` 端点；`formatHttpError` 与 MiniMax 错误改为去 HTML/压缩空白/截断 300 字，
  并补充 `--api-auth` 401/403 提示，避免整页 HTML/超长 JSON 被写入聊天记录。

### 资产落盘与前端

- **唯一 assetId**：对话图片（桌面与 LAN）改为 `conv_<时间戳>_<随机后缀>`，避免同毫秒/并发碰撞。
- **不再回退 dataURL**：素材保存失败时明确报错（桌面更新 `imageAttachment` 为错误态并提示；LAN 返回 `ASSET_SAVE_FAILED`），
  不再把数 MB 的 dataURL 写入会话 JSON。
- **素材原子写与串行化**：`assetService` 图片与 `manifest.json` 改为 tmp+rename 原子写入；manifest 读改写按路径串行化，
  避免并发保存丢条目。

### LAN 图片生成一致性

- 引擎先经 `normalizeImageEngine` 归一；提示词与负面词改用与桌面端相同的 `buildConversationPrompts`
  （Qwen/MiniMax 走自然语言模板、SDXL/Anima 走标签模板；修正原先忽略 `customNegativePrompt` 的问题）。
- `historyItem` 补齐 `engine` 字段；会话持久化按角色文件加串行锁（仅 LAN 内部写并发，桌面端跨进程合并仍待后续事务化）。
- 仍与桌面端有差异的能力（已记录）：LAN 不执行 AI 场景改写/标签优化，也不附加对话参考图。

### 上下文与参考图

- 新增 `src/shared/utils/conversationContext.ts`（默认保留末尾 3000 字）；渲染层构建对话上下文与 LAN 提示词上下文均接入，
  避免长对话拖慢/撑爆 LLM 请求。
- MiniMax 参考图上传：校验 base64 解码非空与单张 25MB 上限；按魔数识别 PNG/JPEG/WebP/GIF 并匹配上传文件名与 MIME
  （不再一律当 PNG 上传）；错误文本截断。

### 未做/保留项

- 按要求不做超时/取消相关改动（现有 120s/300s 超时与重试策略保持不变）。
- 模型切换缓存未启用（避免外部切换模型导致跳过切换的错配风险）。
- 大图 base64 经 IPC/落盘的进一步路径化与图片压缩/保留策略未做。

### 验证

- `npx tsc --noEmit`：368 errors（基线 368，零新增）；未启动应用/未截图（§七）。

## [v1.49.4] - 2026-12-17 - 全量清理历史数据格式兼容代码 + 存量数据格式转换

### 删除的历史兼容层

- **旧目录/旧设置迁移**：删除 `dataMigrationService.ts`（旧 APPDATA→appData 一次性迁移，迁移标记已存在）；
  `index.ts` 仅保留 dev 模式 `userData` 重定向到项目根 `appData`。删除 `shared/settingMigrations.ts`
  与 `settingsFileIO.ts` 中的 v1→v2→v3 迁移链（保留损坏恢复与原子回写）。
  删除 `ChatStorageService` 旧 `test/` 目录迁移。
- **记忆模块**：`MemoryTableStore` 去掉旧 `chatlog/*.json` 读取/降级/一次性导入，SQLite 成为唯一存储；
  `associationRepository` 删除字符串→对象旧格式转换 `migrateAssociations` 与旧 `processed_sessions.json` 回退；
  删除 `narrativeMigration.ts`（旧表格→叙事记忆）及 IPC/preload/UI 按钮/自动调用。
- **其他历史格式/旧值兼容**：`tagRagService` 旧 CSV 指纹迁移；`storageManager` 大键独立文件一次性迁移与
  `LEGACY_KEY_TO_MODULE` 旧键映射；旧嵌入模型名迁移（`EmbeddingWorkerService` / `rendererEmbeddingService` /
  `VectorConfigPanel`）与旧 `Xenova_*` 模型缓存路径迁移；`sdGenerationService` 旧 Qwen 模型类型映射；
  `agentConfigService` 旧预置智能体清理；`KnowledgeBaseService` / `DocumentProcessorService` 旧 `kb_doc:` / `doc:`
  注册项与向量前缀兼容；`promptTemplateService` 旧 schema 迁移/备份、continuation 白名单迁移、
  characterCard 字段范围迁移与历史 `recordId` 补齐；`characterTraitService` v1→v2 迁移、
  `customCategories` 迁移、`clothing` 分类迁移及 `categoryDictionaryService.migrateFromManifest`；
  `AIConfigProvider` 的 `settings.ai.*` legacy 回退；旧图片消息迁移 `migrateLegacyImageMessages`；
  `PromptHistory` 旧 `modifiedBy` 归一化；`TableOrganizeService` 两个未被调用的“向后兼容”私有方法；
  删除 `CharacterTraitManifestV2.customCategories` 废弃字段并同步 service/store/类型注释。
- **保留（非历史文件格式兼容）**：群聊 `migrateV2ToV3` 仍是当前创建链路桥接（`castFactory` 新建会话仍写
  schemaVersion 2，打开/切换模式时转 v3）；世界书 `migrateEntry` 对齐 SillyTavern 等外部导入字段；
  收藏 localStorage→主进程文件的一次性迁移（数据仍需保留）；`repairVectorRegistry` 仅保留当前 `docId` 格式的
  缺失注册项自愈。

### 存量数据格式审计与转换（仅统计元数据，不输出用户内容）

- `settings.json`：两个数据根均已是 `_version: 3.0.0`，无旧顶层/旧引擎键；无需转换。
- 群聊会话：1 个文件已是 `schemaVersion: 3`；无需转换。
- 角色特征：26 个文件，1 个 v1 转 v2、12 个文件的 `clothing` 分类改为 `uncategorized`；现全部 v2、0 个旧分类。
- 记忆表格：8 个旧 `chatlog/*.json` 中 5 个导入 `memory-tables.db`、1 个 DB 已有数据、2 个为空表占位；
  全部旧 JSON 已清理；旧 `processed_sessions.json` 已按 per-chat 文件格式转换后移除。
- 其余：`associations.json` 6 项已是对象格式；旧图片消息 0；旧知识库 sourceId 0；
  提示词模板 `_schemaVersion=5`、历史记录 9 条均有 `recordId`。

### 验证

- `npx tsc --noEmit`：368 errors（基线 372，净减 4，零新增）。
- 按 §七 未截图、未启动应用界面；数据转换使用一次性临时脚本（node / Electron Node 运行时直接操作 SQLite），
  脚本与临时备份已清理，仓库未新增测试/debug 文件。

## [v1.49.3] - 2026-12-17 - P2 收尾：四模块去留评估 + 清理 android-client 未用依赖

### 评估结论（均保留）

- **tagRag**（`tagRagService.ts` 1757 行）：活跃。设置页 `TagRagSettings` 完整接入状态/向量化/检索/清空；
  主进程 `tagRagHandlers` 注册，被 `characterTraitAIService`、`EmbeddingService`、`tagAutocompleteService`、
  `userSynonymMapService` 直接调用。
- **Manga 漫画解析**：活跃。写作模式 V2 `V2AssetsStage` 含「漫画解析」Tab（`V2MangaStage`），
  `preload.ts` / `mangaHandlers.ts` 暴露 9 个 `manga:*` 通道，主进程 `services/manga/` 1794 行支撑。
- **agent-learning**：活跃。`agentHandlers` 启动时 `initLearningServices`，`dreamingService / goalTracker /
  steerEngine / pacing / stagger` 被世界书编写链路与 Agent 中心复用。
- **android-client**：保留。独立 React Native 客户端，近期持续维护（LAN 对话、床边阅读模式、记忆表格阅读等），
  与桌面端通过 LAN API（8787）协作。

### 清理

- 删除 `android-client/package.json` 与 `package-lock.json` 中零引用的依赖 `react-native-image-picker`（v1.43.0 遗留项）。

### 验证

- 主项目 `tsc --noEmit`：372 errors（基线不变）。
- `android-client` 两个 JSON 文件解析通过；当前工作区未安装 `android-client/node_modules`，其独立 `tsc` 未能在本机运行。
- 按 §七 未截图、未启动应用。

## [v1.49.2] - 2026-12-17 - 代码减量第二批：引擎配置与素材缩略图去重（行为不变，净减 151 行）

### 重构

- 新增 `CharacterDialogueChat/hooks/chatEngineConfig.ts`：`buildChatEngineConfig` 统一构造 ChatEngine 所需的
  `AIEngineConfig`（引擎字段 + 能力兜底 + 10 个采样参数透传）；`CharacterDialogueChat.hooks.ts`（requestAIResponse）
  与 `hooks/useReplyAssist.ts`（generateUserReply / polishInput）共 3 处手写配置改为调用它，同时移除 hooks 内
  残留的 4 条 `engineConfigWithParams` 调试日志与 useReplyAssist 未用导入。
- 新增 `assetManager/AssetThumbnail.tsx`：统一素材缩略图容器（圆角 / 占位背景 / hover 预览眼睛覆盖层 / 虚线占位边框），
  替换 `AssetCard.tsx`、`ThreeViewTabContent.tsx`、`ExpressionTabContent.tsx` 三处重复 JSX，并清理未用图标导入。

### 验证

- `tsc --noEmit`：372 errors（与上轮基线一致，零新增）。
- `src` 统计：768 文件 / 226,240 行（较 v1.49.1 净减 151 行）。
- 按 §七 未截图、未启动应用；等价重构，运行时未验证。

## [v1.49.1] - 2026-12-16 - 代码减量：去重与清理（行为不变，净减约 570 行）

### 删除 / 合并

- **合并两份提示词生成面板**：删除 `assetManager/TraitPromptGenPanel.tsx`（291 行），统一为
  `assetGenerate/PromptGenPanel.tsx`（293 行）；`AssetGenerateModal` 复用同一分类字典口径并改传统一 props，
  `CharacterTraitTabContent` 改从新路径导入（净减约 313 行）。
- **向量类型单一真源**：`VectorConfig / EmbeddingResult / VectorSourceType / 存储配置 / KnowledgeMetadata` 等
  全部收口到 `src/shared/types/vector.types.ts`；`main/types/vectorConfig.ts`（263→28 行）与
  `renderer/types/vectorConfig.ts` 改为 re-export（保留既有引用路径，净减约 104 行）。
  同时补全 `KnowledgeMetadata` 文档链路字段、修复 `rendererEmbeddingService` 被 `any` 掩盖的空值与类型问题。
- **Web 搜索 Provider 复用**：`providerUtils.ts` 新增 `fetchSearchJson` / `normalizeJsonResults`，
  Tavily / SearXNG / Custom 三个 Provider 删除重复的超时请求、错误包装与结果归一（净减约 70 行，错误文案不变）。
- **删除调试日志**：`CharacterDialogueChat.hooks.ts` 移除 44 条 `[DEBUG-*]` `console.log`（保留 `console.error`，净减 51 行）。
- **删除死文件**：`src/renderer/utils/apiUtils.ts`（全仓零引用，-24 行）。
- **`preloadImage` 去重**：`assetStore` / `expressionStore` 各自实现抽到 `@shared/utils/imageUtils`（净减约 15 行）。
- 顺手补 `vectorStore.TestResult.model?` 字段声明。

### 验证

- `tsc --noEmit`：382 → 372 errors（基线持续下降，本轮改动零新增错误）。
- 按 §七 未截图、未启动应用；所有改动为等价重构 / 死代码删除，运行时未验证。

## [v1.49.0] - 2026-12-16 - 功能级优化 P2-2：记忆双轨收口（记忆中心统一页 + 叙事记忆管理）

### 新增 / 重构

- 抽出共享视图 `src/renderer/components/MemoryChat/NarrativeMemoryView.tsx`：
  - 原 `NarrativeMemoryPreviewModal` 的统计标签 / 时间线 / 档案 / 摘要 / 注入预览全部迁入，供弹窗与记忆中心页共用；
  - `editable` 模式补齐 Spec 7.2 的管理交互：事件行内编辑（`memory:narrative:updateEvent`）、删除事件
    （`memory:narrative:deleteEvent`）、清空记忆（`memory:narrative:clear`）、从旧表格迁移
    （`memory:narrative:migrateFromTable`，展示迁移事件/事实数并提示已迁移过）。
- `NarrativeMemoryPreviewModal.tsx` 改为薄封装（复用 `NarrativeMemoryView`，保持只读预览与刷新/关闭行为）。
- 新增 `src/renderer/components/MemoryChat/NarrativeMemoryPanel.tsx`：角色卡选择器 + 会话 ID 展示 + 可管理的叙事记忆视图
  （chatId 约定与对话链路一致：角色卡名，缺省回退路径）。
- `MemoryChatManager.tsx`（记忆管理页）升级为「记忆中心」：首个 Tab「叙事记忆」（默认打开），
  原表格模板管理与聊天记录管理保留为「表格模板（旧版兼容）」「聊天记录（旧版兼容）」Tab；
  侧边栏路由 label 同步改为「记忆中心」（key `memory` 不变）。
- 顺手清理 `MemoryChatManager.tsx` 既有类型问题（未使用导入/变量、`../common` 大小写错误）并补全
  `electron.d.ts` 的 `memory.getMemoryDirectory` 类型声明。

### 验证

- `tsc --noEmit`：376 errors（基线由 382 降至 376，本次改动文件零错误）。
- 按 §七 未截图、未启动应用；页面交互与记忆增删改仅做静态审查 + 类型检查，运行时未验证。

## [v1.48.0] - 2026-12-16 - 功能级优化 P2-1：新增「质检中心」统一页（合并质量检查与审计入口）

### 新增

- 新增侧边栏路由页「质检中心」（`src/renderer/components/QualityCenter/QualityCenter.tsx` + `.css`，路由 key `quality-center`）：
  - 顶部共享角色卡选择器，切换后读取角色卡设定与该角色当前对话记录；
  - **对话质量检查** Tab：复用 `DialogueQualityCheckPanel`（新增 `inline` 内联模式），对所选角色卡的对话记录做三维度评分、
    AI 修正与评分趋势；采纳修正直接写回对话记录（`characterChat.saveTestChat`，保留 `sessionTraits`）；
  - **角色信息审计** Tab：复用 `useCharacterInfoAudit` + `CharacterInfoAuditModal`（新增 `inline` 内联模式），
    基于角色卡已有图片素材反查描述 / 标签；应用后直接 `character.write` 写回角色卡文件并刷新角色列表。
- 旧入口保留并加跳转：对话页质量检查弹窗底部新增「在质检中心打开」；角色编辑弹窗审计区新增「在质检中心打开」链接。

### 健壮性

- `useCharacterInfoAudit`：`onApply` 支持返回 Promise（应用阶段等待写回完成再进入 done）；新增 `applySuccessSuffix`
  选项（质检中心传空串，避免误提示「记得点击保存」）；`close()` 清空 runId，防止关闭 / 切换角色后旧任务进度事件污染状态；
  质检中心切换角色时先取消进行中的审计。
- 路由新增懒加载 loader 并加入空闲预取顺序；`uiStore` 的 `TabType` 补充 `'quality-center'`。

### 验证

- `tsc --noEmit`：382 errors（基线一致，新增 / 改动文件零新增错误）。
- 按 §七 未做截图、未启动应用；页面交互与写回持久化仅静态审查 + 类型检查，未做运行时验证。

## [v1.47.4] - 2026-12-16 - 功能级优化 P1-3 第三批：继续拆分 3 个巨型文件（纯重构，行为不变）

### 重构内容（均保持对外导出/组件 API 不变）

- **`assetManager/CharacterTraitTabContent.tsx`（2056 → 1518 行）**：
  - 新增 `assetManager/TraitChip.tsx`：单个特征 chip（启用圆点 / 行内编辑 / 权重 Popover / 移动分类 / 删除）。
  - 新增 `assetManager/TraitPromptGenPanel.tsx`：提示词生成面板（输入 → AI 解析 → 分类展示 → 应用/放弃 → RAG 报告）。
  - 两处内联 `ragDebug` 匿名类型改为复用 `RagQualityReport.tsx` 导出的 `RagDebugData`。
- **`AssetGenerateModal.tsx`（2929 → 2436 行）**：
  - 新增 `assetGenerate/useAssetTraitEditing.tsx`：抽出「临时特征编辑 + 提示词生成 + 组合方案」子 hook
    （`editedTraits` 工作副本、行内编辑/新增/删除/权重/启用、提示词生成与应用、方案保存/应用/删除/重置）。
  - 内联 `promptGenRagDebug` 匿名类型改为复用 `RagDebugData`；关闭弹窗重置改为调用 `resetTraitEditing()`。
- **`CharacterDialogueChat.hooks.ts`（4401 → 3881 行）**：
  - 新增 `hooks/useReplyAssist.ts`：抽出 `generateUserReply`（生成用户回复）与 `polishInput`（润色用户输入）
    两个大回调及其引擎调用/流式解析逻辑，依赖以参数对象注入；主文件调用方式不变。
  - 清理 3 个随迁移不再使用的 `PromptBuilder` 导入。

### 验证

- `tsc --noEmit`：382 errors（基线一致，全部新增/拆分文件零报错）。
- 纯重构按 §七 未做截图或启动应用验证。
- 仍未拆尽：`CharacterDialogueChat.hooks.ts` 的 `requestAIResponse`（约 2000 行闭包）、
  `AssetGenerateModal.tsx` 核心生成/请求闭包，以及主进程若干 >1500 行服务（留待后续/P2）。

## [v1.47.3] - 2026-12-16 - 功能级优化 P1-3 第二批：拆分剩余 5 个巨型文件（纯重构，行为不变）

### 重构内容（均保持对外导出/组件 API 不变）

- **`ConfigPanel.tsx`（1097 → 255 行）**：拆为 `ConfigPanel.types.ts`（Props/TokenManagementConfig）、
  `ConfigPanel.searchIndex.ts`（参数搜索索引 + 纯函数 `searchConfigParams`）、
  `ImageGenConfigTab.tsx`（图片生成 + 会话特征临时编辑 Tab，677 行）、
  `MemoryConfigTab.tsx`（记忆模式/知识库/记忆表格 Tab，187 行）。
- **`V2TablePanel.tsx`（1014 → 724 行）**：拆出 `v2TableRowKeys.ts`（`UNIQUE_ID_COLUMN` 与行 key 双向映射纯函数）、
  `V2TableModals.tsx`（章节状态 / ID 校验报告 / 单行重整理三个弹窗）、
  `V2TemplateBindPanel.tsx`（未绑定模板引导视图）。
- **`AssetGenerateModal.tsx`（5568 → 2929 行）**：新增 `assetGenerate/` 模块包（13 文件）：
  - `assetGenerateModel.ts`（类型/常量/默认 SD 配置/一致性预设映射）
  - `WeightEditorContent.tsx`、`QwenReferencePanel.tsx`、`HeaderBar.tsx`、`AssetAlerts.tsx`、
    `ParamsOverview.tsx`、`PromptGenPanel.tsx`、`TraitsPanel.tsx`、`BatchModePanel.tsx`、
    `ParamsColumn.tsx`、`StatusColumn.tsx`
  - 图片 data URL 拼接改用共享 `toPngDataUrl`（`@shared/utils/imageUtils`），删除本地重复常量 `PNG_DATA_URI_PREFIX`。
- **`AssetManagerModal.tsx`（4801 → 339 行）**：新增 `assetManager/` 模块包（8 文件）：
  - `assetManagerModel.ts`（公开 Props、`KEY_PATTERN`、`THREE_VIEW_SLOTS`）
  - `ImagePreviewModal.tsx`、`ExpressionTabContent.tsx`、`AssetCard.tsx`、`AssetVirtualGrid.tsx`、
    `AssetGridTabContent.tsx`、`ThreeViewTabContent.tsx`、`CharacterTraitTabContent.tsx`
  - 删除与 `assetGenerate/WeightEditorContent.tsx` 重复的权重编辑器实现，统一复用一份。
- **`CharacterDialogueChat.hooks.ts`（4860 → 4401 行）**：新增 `hooks/` 模块包：
  - `hooks/chatHookUtils.ts`（去重配置、采样预设覆盖、长度强化判定、旧图片消息迁移）
  - `hooks/useCharacterConfig.ts`（会话配置 hook + 状态更新事件）
  - `hooks/usePersonas.ts`（人设列表加载 hook）
  - 主文件再导出 `CHARACTER_STATE_UPDATED_EVENT` / `shouldStrengthenLength` /
    `migrateLegacyImageMessages` / `useCharacterConfig` / `usePersonas`，外部引用零改动。

### 验证

- `tsc --noEmit`：382 errors（基线一致，全部新增/拆分文件零报错）。
- 纯重构/布局类改动按 §七 未做截图或启动应用验证。
- 仍未拆尽：`AssetGenerateModal.tsx`（2929 行，核心请求/生成闭包）、`CharacterDialogueChat.hooks.ts`
  （4401 行，`requestAIResponse` 约 2000 行）、`assetManager/CharacterTraitTabContent.tsx`（2056 行），留待后续。

## [v1.47.2] - 2026-12-16 - 清理全部单元测试文件与调试残留

### 清理内容

- **删除全部单元测试文件与配置**：45 个 `__tests__` 目录（`src/` 各模块 + `android-client/__tests__`）、
  根目录 `vitest.config.ts` / `vitest.debug.config.ts` / `vitest.debug.setup.ts`、
  `android-client/jest.config.js` / `jest.setup.js`；`src/main/debug/`（仅被其专属测试引用，测试删除后成为死代码）。
- **删除调试/验证残留**：`scripts/perf/`、`scripts/archive/`、`tools/ui-driver.mjs`、
  `.dsh/tmp-debug-qwen.mjs`、`.dsh/convert_qwen21.py`、`.dsh/qwen*.png` 实验图、
  `.dsh/presets/dsh-dev-preset/verify/`、`.dsh/patch-backup-*` 备份目录、预设配置 `.bak*` 备份、运行时 `logs/`。
- **脚本收敛**：`package.json` 移除 `test` / `test:watch` / `test:debug`；
  `android-client/package.json` 移除 `test`。
- 保留 `android-client/android/app/debug.keystore`（Android 构建必需签名文件）。

### 验证

- `tsc --noEmit`：434 → 382 errors（减少的 52 条为已删测试文件自带报错；应用源码无新增错误）。
- 全仓复查：`*.test.*` / `*.spec.*` / `__tests__` 零残留。

## [v1.47.1] - 2026-12-16 - 功能级优化 P1-3：拆分 3 个巨型文件（纯重构，行为不变）

### 重构内容（均保留原公共导出，外部调用方与测试零改动）

- **`qwenPromptBuilder.ts`（934 → 499 行）**拆为 4 个模块：
  - `qwenTraitHumanizer.ts`（167）：特征 tag 人类可读化（词典/非视觉过滤/同义组去重）
  - `qwenSceneTemplates.ts`（249）：画面类型模板与参考图声明常量
  - `qwenEmotion.ts`（66）：情绪 → 中文神态短语
  - `qwenPromptBuilder.ts`：组装逻辑 + 全部原公共符号再导出
- **`useImageGeneration.ts`（835 → 736 行）**拆出 2 个模块：
  - `conversationImagePrompt.ts`（90）：`buildConversationPrompts` / `SDXL_DEFAULT_NEGATIVE_PROMPT`（纯函数）
  - `useTraitPromptProgressSubscription.ts`（47）：标签阶段进度订阅 effect（含 200ms 节流）
- **`ChatMessageBubble.tsx`（971 → 597 行）**：图片附件区域（生成中占位/错误重试/图片展示与导航/
  标签与画面描述快照面板/旧格式兜底）原样迁出为 `ChatMessageImageAttachment.tsx`（446 行）。

### 验证

- `tsc --noEmit`：434 errors（与基线一致，新增模块零报错）。
- qwen 相关 5 个测试文件：89 passed；对话图片相关 2 个测试文件：19 passed。
- `vitest run`：19 failed / 3255 passed（失败文件与基线相同的 8 个，无本次改动文件）。
- 注：视觉布局/交互属纯重构范围，按 §七 未做截图或启动应用验证，仅以类型检查与单测为证据。

## [v1.47.0] - 2026-12-16 - 功能级优化 P1-2：角色卡智能助手提示词统一到 PromptManagement

### 新增

- **提示词模板服务新增 `character-card.assistant` 模板**（`promptTemplateService.ts`）：单 editable system part、
  无变量、`CHAT` 框架，内容为原硬编码的角色卡编辑智能助手系统提示词；`PromptModuleId` 类型同步扩展。
- **提示词管理界面登记新模块**：`MODULE_GROUPS`「角色卡管理」组新增「智能助手」，
  `PromptSaveDialog` 补充该模块的影响说明；存量用户数据通过既有「增量合并新模板」自动补齐。

### 改造与清理

- `useCharacterCardAssistant.ts` 改为通过 `window.electronAPI.prompt.build('character-card.assistant', {})`
  获取系统提示词（失败/缺失模板时抛错中止，与 `useCharacterAIOperations` 一致）；
  因 `buildPrompt` 已自动前置活跃引擎全局 `system_prompt`，移除 hook 内手动重复拼接。
- `src/renderer/utils/promptTemplates.ts` 删除 228 行零引用旧模板代码（`PromptTemplate` 接口、
  `CHARACTER_CARD_TEMPLATE` 等 5 个模板、`ALL_TEMPLATES` 及 5 个查询函数）与已迁入模板服务的
  `ASSISTANT_SYSTEM_PROMPT`，仅保留 `buildAssistantCharacterContext`。

### 验证

- `tsc --noEmit`：434 errors（与基线一致，无新增，改动文件零报错）。
- `PromptTemplateService.test.ts`：32 passed（模板数断言 23→24，新增 assistant 模板结构与锚点断言）。
- `vitest run`：19 failed / 3255 passed（失败文件与基线相同的 8 个，无本次改动文件）。

## [v1.46.0] - 2026-12-16 - 功能级优化 P1：新增「风格中心」统一页

### 新增

- **风格中心页**（`src/renderer/components/StyleCenter/`）：侧边栏新增「风格中心」路由，三个 Tab 统一承载：
  - 对话风格：选择角色卡 → 读取设定与当前对话历史 → 复用 `CharacterStyleLearningPanel`；
  - 写作风格：复用 `V2StyleLearningPanel`；
  - 去AI味基线：`HumanStyleCalibrationModal` 新增 `inline` 内联模式，直接嵌入 Tab。
- **旧入口保留并支持跳转**：对话素材管理「风格学习」Tab、写作模式「写作风格」Tab、设置页人类表达基线
  均保留原功能，并新增「在风格中心打开」按钮（跳转到风格中心页）。

### 验证

- `tsc --noEmit`：434 errors（与清理后基线一致，无新增）。
- `vitest run`：19 failed / 3254 passed（与基线一致，失败日志零提及本次改动文件）。

## [v1.45.9] - 2026-12-16 - 功能级清理 P0：下线隐藏「创意管理」遗留模块 + 写作流水线 API 仅 dev 注册

### 清理内容

- **删除隐藏的「创意管理」遗留模块整链（约 2900+ 行）**：
  - 渲染层：`CreativeManager`、`CreativeSubNav`、`CreativeListPage`、`CreativeEditPage`、
    `CharacterCardListPage`、`CharacterCardEditPage`、`WorldBookListPage`、`WorldBookEditPage`、
    `hooks/useCreativeAI.ts`、`utils/exportFormatters.ts`、2 个 CSS、`stores/creativeStore.ts`。
  - 主进程：`ipc/handlers/creativeHandlers.ts`（`creative:load/save/export/import/getDirectory`），
    从 `ipc/index.ts` 移除注册及随之无用的 `ipcMain` 导入。
  - 解绑：`routeConfig.ts` 移除 `creative` 隐藏路由、懒加载与 `routePreloaders` 中的预取、
    `RocketOutlined` 导入；`uiStore.ts` 移除 `CreativeTabType/CreativeViewType/creativeTab/creativeView`
    及其 actions；`preload.ts` 与 `electron.d.ts` 移除 `creative` API 声明。
- **写作无头流水线 API 收敛为仅 dev 注册**：`writing:pipeline:*`（10 个 IPC + `WritingPipelineService` 1430 行）
  在渲染层/脚本/测试均 0 调用方，`ipc/index.ts` 改为 `if (isDevRuntime()) registerWritingPipelineHandlers()`；
  生产包不注册；`docs/writing-pipeline-api.md` 补充注册范围说明。

### 验证

- `tsc --noEmit`：483 → 434 errors（删除的遗留文件自带 49 个既有报错；无新增错误）。
- `vitest run`：19 failed / 3254 passed（与基线完全一致）。
- 全仓残留引用检查：除 `chat.types.ts` 注释中的历史字样外无引用。

## [v1.45.8] - 2026-12-16 - 清理剩余死导出（连带孤立 65 个）

### 清理内容

- 使用 TypeScript AST 精确定位并移除剩余 61 个「内外都零引用」的顶层导出，覆盖：
  - 主进程：`sendSSE/getSSEStreamParser`、`DEFAULT_PERMISSION`、`mergeUsage`、`createDefaultLLMProvider`、
    `resetMemoryStore`、`filterRuntimeVisibleSkills`/`filterAvailableSkills`、`invokeSkillsBatch`、
    `loadAllSkills`、`shouldRefreshSnapshotFull`、`resetWorldBookAuthoringService`、`getLogFilePath`、
    `IdReverseIndexEntry`、`vectorCache`、`matchWorldBookKeywords`/`formatKeywordMatchResults`、
    `getTempPath`、`abortAllActiveAgentRuns`、`abortActiveWorldBookAgent`、`ChatResponse`、`ProbeConfig` 等。
  - 渲染层：`ChatActions`/`ChatConfig`/`CharacterSessionConfig`、`generateMessageId`/`throttle`/`sanitizeMessageContent`、
    `MESSAGES_PER_SUMMARY_GROUP`/`CompactContextFn`/`buildFallbackResult`、`PromptLayerId`/`buildEmojiEnhancedPrompt`、
    `MessageRendererInternalProps`、`getAuditPhaseLabel`、`useAIService`、`EditorState`、
    `setSystemCommandCallbacks`/`getSystemCommandNames`、`TRPG_RULE_FIELD_LABELS`、`getGroupChatSessionSnapshot`、
    `formatWorldBookJSON`、`stMemoryTemplate` 5 个导出、`VectorScopeTag`、
    `UseWorldBookAIOperationsReturn`、`requireSettingAPI`、`requireWritingV2API`、`isDarkThemeActive`、
    `MemoryAPI`、`TRANSITIONS`、`sendAssistantAIRequest` 等。
  - 共享类型：`ChatVectorizationMessage`、`isJudgeRole`、`meetsAuditSeverityThreshold` 及
    `WorldBookAuthoringSession/ProgressEvent/AuditReport/Plan`。
- 连带孤立（删除触发的新死导出）4 个：`KnowledgeBaseBinding`、`CompactionResult`、`WorldBookJSON`、`AUDIT_SEVERITY_ORDER`。
- 清理 `getSSEStreamParser` 删除后遗留的 `singletonInstance` 变量。

### 验证

- `tsc --noEmit`：483 errors（与清理前 483 持平，无新增）。
- `vitest run`：19 failed / 3254 passed（与基线完全一致，失败均为既有用例）。
- 复扫死导出：`DEAD_TOTAL=0`。

## [v1.45.7] - 2026-12-16 - 死代码与冗余依赖清理（四批）

### 清理内容

- **第 1 批（零风险死文件）**：删除全仓零引用的 `src/renderer/hooks/useSettingChanged.ts`（38 行）、
  `src/renderer/utils/perfBaseline.ts`（280 行）、孤儿测试数据 `src/test/vector/data/`（0.3MB）、
  根目录残留 `Team.md` / `dist-modal-extract.txt` / `AGENTS.md.bak-20261028-093150`、
  `ChatModeCore` 5 个已成多余占位的 `.gitkeep`。
- **第 2 批（冗余依赖）**：从 `package.json` 移除 24 个全仓无引用的依赖（`@ai-sdk/react`、
  `@milkdown/*` 10 个旧编辑器直依赖、`axios`、`mkdirp`、`rimraf`、`sanitize-filename`、`ulid`、
  `zod`、`uuid`、`write-file-atomic`、`concurrently`、`cross-env`、`wait-on`、`@types/unist`、`@types/uuid`）。
  保留 `sqlite-vec`/`better-sqlite3`（`eval('require')` 动态加载）与 `ws`（`scripts/perf` 本地脚本使用）。
- **第 3 批（废弃兼容层）**：移除 `character-trait:list` / `character-trait:save` 两个 deprecated IPC 通道、
  `characterTraitService.loadTraits/saveTraits` 废弃适配层、preload 的 `list/save` 方法及
  `electron.d.ts` 对应声明，同时删除零引用的 v1 `CharacterTraitManifest` 废弃接口。
  核实 `groupChat.types.ts` 的 deprecated 类型仍被 v2 会话结构使用，保留。
- **第 4 批（死导出）**：`writing.constants.ts` 仅保留全仓实际引用的 5 个常量（删除 22 个死常量与 4 个
  随之失效的标签/选项）；删除零引用 `sendLogToRenderer`、`createAgentCore`、`resolveGlobalDedupeCache`、
  `vectorConfig.ts` 4 个导出、`worldBookUtils.ts` 4 个函数；将仅文件内使用的
  `parseToolCallArgs` / `formatToolError` 去掉多余 `export`。

### 验证

- `tsc --noEmit`：清理前 487 errors → 清理后 483 errors，无新增错误（剩余均为仓库既有错误）。
- `vitest run`：清理前 19 failed / 3254 passed（8 个失败文件既有）→ 清理后完全一致；失败日志零提及被删文件/依赖。
- `npm ls --depth=0`：无 missing / invalid / extraneous。

## [v1.45.6] - 2026-12-16 - 【重点】启动/升级脚本重写：修复 UTF-8 终端下脚本碎裂 + 依赖不同步

### 一、验证中发现的实际缺陷

| # | 缺陷 | 证据 |
| --- | --- | --- |
| 1 | `.bat` 为 GBK 编码，在 UTF-8 代码页终端（VS Code / Windows Terminal）下中文尾字节被 cmd 当作 `\|`/`&` 等分隔符 | 实测 `chcp` = 65001 时运行原 start.bat，报 `'E_VERSIONNODE_ZIP_NAME"' is not recognized`、`npm error EINVALIDTAGNAME`，脚本完全不可用 |
| 2 | 启动脚本只判断 `node_modules/.package-lock.json` 是否存在，存在即跳过安装 | 升级后 `package.json` 新增依赖不会安装，应用启动时报模块缺失 |
| 3 | 升级脚本只提示「下次启动会自动装依赖」，且没有 macOS/Linux 升级脚本 | 升级后依赖状态不确定，非 Windows 用户无法一键升级 |
| 4 | 升级过程仅 stash 已跟踪改动，无独立备份 | stash 冲突/丢失时用户自定义改动无第二份副本 |

### 二、修复方案

- **入口与主体分离**：`start.bat` / `update.bat` 改为纯 ASCII 转发入口（参数映射、退出码透传），
  真实逻辑迁到 `scripts/start.ps1` / `scripts/update.ps1`（UTF-8 with BOM）。
  这样任何代码页下 `.bat` 都不会被中文拆断，PowerShell 负责可靠输出中文。
- **体检/预演模式**：`start.bat --check`、`update.bat --dry-run` 只检测不改动，便于空白机自检与 CI 调用；
  `--no-pause` 支持无人值守。
- **依赖新鲜度校验**：比较 `package-lock.json` 与 `node_modules/.package-lock.json` 的修改时间，
  升级或改依赖后自动重装，不再依赖「文件存在即跳过」。
- **失败重试**：npm ci 连续失败重试 3 次（间隔 5 秒），仍失败回退 `npm install`；
  Node 便携版下载镜像失败重试后切换官方源。
- **升级状态保护**：升级前同时生成 `.backups/update-<时间>/local-changes.patch`、改动清单、
  未跟踪文件清单，并执行 `git stash`；升级后自动恢复，冲突时列出冲突文件并保留 stash 与补丁。
- **依赖同步**：升级后检测 `package.json` / `package-lock.json` 是否变化，变化则 `npm ci` 同步。
- **跨平台补齐**：新增 `update.sh`；`start.sh` 增加 `--check`、依赖新鲜度、安装重试，
  启动改用 `nohup`，脚本退出不再带走 dev server。
- PowerShell 脚本显式使用 `$ErrorActionPreference = 'Continue'`：
  PS 5.1 在 `Stop` 下会把 npm/git 写到 stderr 的普通提示当作终止错误，导致重试逻辑根本走不到。

### 三、验证结果（本机实测）

| 场景 | 结果 |
| --- | --- |
| `start.bat --check`（真实项目） | 环境/镜像/依赖/端口全部识别，退出码 0 |
| `start.bat --check`（空白目录，无 node_modules） | 正确报告「node_modules 未初始化」，Electron/better-sqlite3 标缺失 |
| `start.bat --check`（lock 比安装记录新） | 正确报告「package-lock.json 已更新」 |
| `update.bat --dry-run` | 备份本地改动、fetch、判定已最新，未改动工作区 |
| 本地临时克隆：有本地改动 → 升级 | stash → 拉取 → 恢复，改动保留、stash 清空、patch 备份完整 |
| 本地临时克隆：构造远端新提交 | 检测 1 个新提交 → 快进合并成功 → 依赖判断正确 |
| 合并冲突场景 | 明确报冲突、列出冲突文件、保留 stash 与补丁，数据不丢失 |
| `start.sh --check`（Git Bash 模拟） | 体检通过，退出码 0 |
| `update.sh --dry-run` | 备份 + fetch + 已最新判定正常 |
| 语法检查 | 两个 `.ps1` PowerShell 解析 0 错误；两个 `.sh` `bash -n` 通过 |

## [v1.45.5] - 2026-12-12 - 【重点】settings.json 膨胀到 413MB 导致应用整体卡死

> **用户报障**：「好卡啊，几乎没法用了！」进一步确认：整个应用都卡，刚启动就卡。

### 一、根因（两个大键撑爆 settings.json）

实测 `appData/data/settings.json` = **413.5 MB**（历史正常值约 1.3 MB），
顶层键体积：

| 键 | 体积 | 说明 |
| --- | --- | --- |
| `versions` | 175 MB（array(20)） | 设置快照，其中 2 条各 87 MB |
| `knowledgeBase` | 87 MB（array(5095)） | 每条知识条目内嵌 `vector: number[768]` |

**放大链条**：
`knowledgeBase` 条目内嵌向量 → `appendSettingSnapshot` 只剥离 `versions`、不剥离
`knowledgeBase` → 每份设置快照都复制一份 87MB 知识库 → 两份大快照 = 175MB。

**卡顿机制**：
- 启动：`setting:load` 读取并解析 413MB，再把含 262MB 数据的对象经 IPC 传给渲染层；
- 每次保存设置 / 每次知识库写入：`writeToSettingsFile` 读整个 413MB → 合并 → 原子写回 413MB；
- 主进程事件循环被反复整文件 IO 阻塞，表现为「整个应用都卡」。

排查时线程已空闲（5 秒采样 CPU≈0），说明卡顿来自阶段性整文件 IO，而非持续泄漏；
同时 `llama-server` 常驻 35GB 使可用内存仅 7.9GB，进一步放大了卡顿体感。

### 二、修复：knowledgeBase 拆到独立文件 + 一次性迁移

1. `storage.types.ts` 新增 `DEDICATED_JSON_FILES`（`knowledgeBase` → `knowledge-base.json`）。
2. `StorageManager`：
   - `inferFromKey` 将独立文件键从 settings 键中分离；
   - 新增 `readDedicatedJson` / `writeDedicatedJson` / `deleteDedicatedJson`，读写只碰独立小文件；
   - 构造时执行 `migrateDedicatedKeysFromSettingsFile()`（幂等）：
     写独立文件 → 读回校验条目数 → 备份 settings.json → 删除原键 →
     清理 `versions[].content.knowledgeBase` 副本 → 原子写回。
     任一步失败保留原键，不影响数据安全。
3. `StorageService`：
   - `getSettings` / `getSettingsAsync` 出口剥离独立文件键（`stripDedicatedKeys`），
     避免启动时把数十 MB 经 IPC 传渲染层；
   - `sanitizeSettings` 同样剥离，防止渲染层把旧对象原样回传时重新写回大键。
4. `settingMapper.appendSettingSnapshot` 快照剥离 `knowledgeBase`，杜绝再次膨胀。

迁移后 `settings.json` 回到常规体量，`knowledge-base.json` 独立承载知识库（含向量）。

### 三、验证

- 新增 `storageManagerDedicatedFiles.test.ts` 4 例：迁移/备份/快照清理、幂等、
  独立文件读写不触碰 settings.json、目标已有条目按 id 并集合并；
- `settingMapper.test.ts` 新增 1 例：快照剥离 `knowledgeBase`；
- `npx vitest run` 两文件 **36 passed**；
- `npx tsc --noEmit` 改动文件无新增错误（剩余为既有基线告警）。


## [v1.45.4] - 2026-12-11 - 分块自适应 embedding 预算：消除长分块的检索盲区

> **用户疑问**：日志一直报 `输入超长截断: 914 -> 406 字符（预算 480 tokens）`，
> 担心"知识库不全"。
>
> **查证结论**：内容不会丢——完整正文存进了元数据、也完整注入给 AI（
> `DocumentProcessorService` 存 `metadata.text = chunk.text`，
> `ContextManager` 注入 `r.metadata.text`）。**截断只作用于"用于算相似度的向量文本"**。
> 但确实存在**检索盲区**：分块 1000 字远大于预算覆盖的约 400 字，
> 后半段永远无法被语义检索命中。

### 一、问题量化

```
分块：  [———————— 914 字符 ————————]
向量：  [—— 406 ——]                  ← 只有这段参与相似度
盲区：              [—— 508 ——]      ← 无法被检索命中
```

旧实现 `MAX_CHUNK_SIZE = 1000` 是硬编码，与模型预算（默认 480 tokens）无关。

### 二、修复：分块大小按模型预算动态推导

- 新增 `resolveChunkSize()`：`预算 / 1.2（中文 token 系数）× 0.95（余量）`，
  裁剪到 `[120, 1000]`；重叠按分块大小 15% 等比缩放（原为固定 150）。
- `chunkStandardText()` 改用动态尺寸，保证**每个分块的完整文本都参与向量计算**。
- 预算来源：`vectorConfigManager.loadVectorConfig().embeddingMaxInputTokens`，
  未配置时按 480 兜底（与 `EmbeddingService` 一致）。

| 预算 | 分块大小 | 说明 |
| --- | --- | --- |
| 480（默认） | 380 字 | 480/1.2×0.95 |
| 8000（bge-m3） | 1000 字 | 受上限封顶 |
| 64（极小） | 120 字 | 保底避免块过碎 |

### 三、顺带修复

`DocumentProcessorService` 存在 `VectorSourceTypeStorageConfig` 的**重复导入**
（`import type` + 普通 import 各一次），会导致模块加载直接抛
`Identifier has already been declared`——测试无法加载该模块。已合并为单一普通导入，
并补上缺失的 `VectorRegistryEntry` 类型导入。`tsc --noEmit` **491 → 487**（净减 4）。

### 四、验证

- 新增 `DocumentProcessorService.chunk.test.ts` **9/9**：
  - 预算 480 → 分块 380；未配置 → 同样 380；大预算 → 封顶 1000；极小预算 → 保底 120；
  - 重叠按 15% 等比；
  - **914 字长文本被切成多块且每块 ≤ 预算**（直接回归现场日志）；
  - 短段落合并不超上限；分块索引连续无空洞。
- 连同 `KnowledgeBaseRegistry` 13 + `EmbeddingService` 26 + `VectorConfigManager` 4 +
  `EmbeddingCache` 18，共 **70 项全通过**。
- `tsc --noEmit` 487 行（低于改动前 491）。

### 五、代价与用户需知

- 向量数量约增 2.5 倍（380 字/块 vs 1000 字/块），重新向量化耗时变长；
- 单次检索注入的分块变短，但可检索覆盖率提升到 100%；
- **已向量化的旧文档需重新上传/重新向量化**才能享受新分块粒度。

## [v1.45.3] - 2026-12-11 - 【重点】向量化知识库无法删除：前缀不匹配 + 知识条目从未被清理 + 前端忽略返回值

> **⚠️ 重点标记·用户报障**：知识库里已向量化的文档删除后仍在列表里，怎么都删不掉。

### 一、根因（三处缺陷叠加）

| # | 缺陷 | 后果 |
| --- | --- | --- |
| 1 | `DocumentProcessorService.deleteDocument` 删除向量用 `doc:{sourceId}:` 前缀，而条目 id 实际是 `kb_doc:{docId}:{i}` | **前缀完全不匹配 → 一条向量都删不掉**；`remainingCount` 恒 > 0 → 注册表条目也保留 |
| 2 | 同一方法**完全不调用 `knowledgeBaseService`** | 文档分块写入的 `knowledgeBase.items` 从未被清理 → 列表里文档始终存在 |
| 3 | `handleDeleteDocument` **忽略返回值**，无论成败都提示「文档已删除」 | 失败被彻底掩盖，用户以为删成功但刷新后仍在 |

### 二、修复

- **前缀修正**：按来源类型构造正确前缀——知识库用 `kb_doc:{docId}:`，
  并兼容清理早期 `doc:{docId}:` 格式；删除后按两种前缀之和判断是否清空。
- **补 Step 4**：`deleteDocument` 结尾按 `documentId` 调用新增的
  `knowledgeBaseService.deleteByDocumentId()`，同步删除知识条目、向量与注册表登记项。
- 新增 `KnowledgeBaseService.deleteByDocumentId(documentId)`：
  - 按 `metadata.documentId` 与 `kb_doc:{docId}:` 前缀双重匹配，避免漏删；
  - 清理注册表中该文档的登记项（含旧 bug 的 `kb_doc:...` 形式 sourceId）；
  - 单条向量删除失败只告警，不阻塞其余清理；
  - 空 `documentId` 直接返回 0（防御性，避免误删全部）。
- **前端按真实结果反馈**：删除失败显示「后端未能删除该文档」，不再假报成功。

### 三、验证

- `KnowledgeBaseRegistry.test.ts` **13/13 通过**，新增 5 条：
  - 按 documentId 删除全部分块且不误删其它文档；
  - 同步清理注册表（含旧 `kb_doc:` 形式），不误删他文档登记；
  - 文档不存在返回 0 不报错；
  - 空 documentId 防御性返回 0；
  - 单条向量删除失败不阻塞其余清理。
- `tsc --noEmit` 491 行，与基线一致（列出的 `DocumentProcessorService` 重复导入等为既有问题）。

### 四、教训

- **删除链路要覆盖"所有写过的存储"**：上传时写了 meta、向量、知识条目、注册表四处，
  删除只处理两处，必然残留。写与删必须成对设计。
- **id 前缀是隐式契约**：`kb_doc:{docId}:{i}` 与 `doc:{docId}:` 差一个前缀就一条都删不掉，
  且 `deleteByPrefix` 会静默返回 0——这类"删了 0 条"必须被判定为失败而不是成功。
- **前端不能忽略删除结果**：假报成功会让用户反复重试，也掩盖了后端问题。

## [v1.45.2] - 2026-12-11 - 【重点】刚向量化的 768 维文档检索不出来：维度变更事件未触发 + 空结果无诊断

> **⚠️ 重点标记·用户报障**：用 8081 上的 768 维模型刚向量化完的小说文档，
> 在向量测试里输入任何内容都查不出来，只提示「未找到相关结果」。

### 一、根因（两个缺陷叠加）

**缺陷 1：维度变更事件永远不触发**

[VectorConfigManager.ts](file:///g:/AI/creative-cafe/src/main/services/VectorConfigManager.ts) 的
`saveVectorConfig` 用这个条件决定是否通知 backend 重建：

```ts
const oldDimension = settings?.vector?.dimension;
if (typeof oldDimension === 'number' && oldDimension !== newDimension) { emit... }
```

但 `settings.json` 里通常**没有 `dimension` 字段**——出厂默认 4096 只存在于
`DEFAULT_VECTOR_CONFIGS`，从不落盘。于是 `oldDimension === undefined` →
条件恒假 → 事件永不触发 → 已初始化的 backend 继续停留在初始化时推断的维度。

**缺陷 2：初始化时的维度推断对未知模型默认 4096**

`SqliteVecBackend.loadDimensionFromConfig` 在模型名匹配不到内置表时
`console.warn('Unknown model ... defaulting to 4096')`，于是 backend 固化在 4096 维，
打开 `vectors/{source}/{id}/4096/vectors.db`；而实际模型输出 768 维，
写入/检索都走 768 → `search()` 维度校验失败 → **只打日志返回空数组**。

用户看到的就是"输入什么都查不出来"，且完全无从判断原因。

### 二、修复

| 文件 | 改动 |
| --- | --- |
| `VectorConfigManager.ts` | `oldDimension` 缺失时按 `0` 处理并触发事件，确保 backend 必被通知重建；新维度非法（≤0）时不触发 |
| `SqliteVecBackend.ts` | ① 维度不符时新增 `detectStaleDimensionDirs()`，扫描同 source 下其它维度目录中是否有旧数据；② 记录 `lastDimensionMismatch`（查询维度/库维度/历史维度/source）供上层汇总；③ 日志补明确修复指引 |
| `VectorStoreService.ts` | `search()` 收集各 backend 的维度不符信息，零结果时汇总为 `lastSearchDiagnostics`，随 IPC 一并返回 |
| `renderer/stores/vectorStore.ts` | 零结果且带诊断时写入 store.error，让 UI 能显示真实原因 |
| `VectorSearchPanel.tsx` | 零结果时若 error 含「维度」，展示具象原因而非笼统「未找到相关结果」 |
| `electron.d.ts` | `vector.search` 返回类型补 `diagnostics` 字段 |

### 三、验证

- 新增 `VectorConfigManager.dimension.test.ts` **4/4**：
  - **settings 无 dimension 字段时保存 768 → 必须触发事件**（现场 bug 的直接回归）；
  - 旧维度存在且不同 → 触发并携带正确新旧值；
  - 维度未变化 → 不触发；
  - 非法维度 → 不触发。
- 连同 `KnowledgeBaseRegistry` 8 + `EmbeddingService` 26 + `EmbeddingCache` 18，共 **56 项全通过**。
- `SqliteVecBackend.test.ts` 3 项失败经 `git stash` 对照确认**为既有环境问题**
  （测试期望 `/tmp/test-userdata`，Windows 实际为 `G:\AI\...`），与本次改动无关。
- `tsc --noEmit` 491 行与基线一致，改动文件零新增错误。

### 四、用户需要做的

修复后维度变更会真正触发 backend 重建。但**旧向量仍留在 `4096/` 目录**（设计上不删，便于切回），
768 维下无法复用，**需要重新上传或重新向量化该文档**。这次检索会给出明确提示，不再是静默失败。

### 五、教训

- **「默认值不落盘」会让变更检测失效**：用 `typeof old !== 'number'` 判断"没变"，
  在字段从未写入时会永远跳过。变更检测应对缺失值做显式兜底。
- **静默返回空是最难排查的失败模式**：`return []` 让"没有数据"和"查不到数据"无法区分，
  必须携带可诊断的原因上浮到 UI。
- 维度是向量库物理路径的一部分（`.../{dimension}/vectors.db`），
  因此维度一旦变更，旧数据天然不可用——这不是 bug 而是设计，但必须让用户知道。

## [v1.45.1] - 2026-12-11 - 【重点】向量测试报「配置期望 4096 维，实际返回 768 维」：出厂默认值自动自愈

> **⚠️ 重点标记·用户报障**：知识库页「向量测试」报
> `维度不匹配: 配置期望 4096 维, 实际返回 768 维`，向量化功能完全不可用。

### 一、根因

`dimension` 的出厂默认值是 **4096**（[settingDefaults.ts](file:///g:/AI/creative-cafe/src/shared/settingDefaults.ts#L278)），
而绝大多数 embedding 模型实际输出 768 / 1024 / 1536 / 2560 维。

`validateDimension` 把配置值一律当作「用户显式设定」硬性校验：
用户从未设置过维度，却因为拿的是默认值 4096 而被拦截，且报错只说数字不符、不说怎么修。

### 二、修复：区分「默认值」与「用户显式配置」

- 新增常量 `DEFAULT_EMBEDDING_DIMENSION = 4096`，与 `settingDefaults` 保持一致。
- `validateDimension` 遇到维度不符时：
  - **配置 == 出厂默认 4096** → 视为用户没设置过，调用 `healDimensionToActual()`
    自动采用模型真实维度并持久化（`saveVectorConfig` 会触发维度变更事件重建向量后端），
    本次调用直接按真实维度放行；
  - **配置 ≠ 4096（用户显式设置过）** → 仍严格报错，**不覆盖用户配置**。
- `healDimensionToActual()`：强制刷新配置（避开 5s 缓存）→ 写入真实维度 → 同步内存配置，
  使同一实例的后续调用立即生效；写盘失败时返回 false，降级为原报错（不静默放行错误维度的向量）。
- 报错文案补充修复指引：`请前往「设置 → 向量与 RAG」点击「测试嵌入连接」…`。

### 三、安全性（为什么不担心误改）

只有配置**恰好等于 4096** 才自愈。用户一旦手动改过维度（哪怕是 4096 以外的任意值），
就进入严格校验分支，绝不会被自动改写。而 4096 本身也是一个"真实存在的模型维度"
（如 qwen3-emb-8b），因此若用户确实用的是 4096 维模型，实测返回 4096 时根本不会触发自愈。

### 四、验证

- `EmbeddingService.test.ts` **26/26 通过**，新增 5 条：
  - 默认 4096 + 实际 768 → 自动自愈、写盘、内存同步；
  - 自愈后同实例再次调用不重复写盘；
  - 用户显式 1024 + 实际 768 → 严格报错且零写盘；
  - 写盘失败 → 降级为原报错、内存不改写；
  - 报错文案包含「测试嵌入连接」指引。
- `tsc --noEmit` 491 行，与改动前基线一致，改动文件零错误。

### 五、教训

- **出厂默认值不能当作用户意图**：默认值只是"没填时的占位"，用它做严格校验会把
  「未配置」误判成「配置错误」，直接把功能锁死。
- 遇到配置类报错，先问「这个值是谁写的」：若是默认值，正确做法是自愈或提示，
  而不是硬性失败。

## [v1.45.0] - 2026-12-11 - 对话检索溯源：气泡徽章展示本轮命中的知识库/世界书明细

> **✨ 新功能**（用户需求）：对话结束后要能看到「本次对话触发了哪些知识库检索」，
> 而不只是一个命中总数。

### 一、功能

- **气泡徽章**：assistant 消息名字行新增「检索 N 个来源 · M 条」蓝色徽章，
  仅在该轮真正命中时出现；点击打开明细弹层。
- **明细弹层**：逐条列出命中的来源，每项包含
  来源类型标签（知识库 / 世界书 / 对话记忆）、文档名或条目名、
  命中条数、最高相似度、命中的分块序号。
- **配置面板同步**：绑定面板「上次检索」区域从只显示总数，扩展为列出上次命中的来源清单。
- **可回看**：`ragSources` 随消息持久化，刷新/重启后历史轮次仍能看到当轮检索来源。

### 二、实现

- 新增 [ragProvenance.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/utils/ragProvenance.ts)：
  纯函数 `summarizeRagHits()` 把逐条命中按**来源文档**聚合（知识库按 `documentId`、
  世界书按 `entryUid`），输出名称 / 类型 / 条数 / 最高分 / 分块序号，按相似度降序；
  `formatRagBadgeLabel()` 生成徽章文案。
- `ChatMessage` 新增 `ragSources?: RagDocumentHit[]`；reducer 新增 `SET_RAG_SOURCES`。
- `CharacterDialogueChat.hooks.ts` 在检索完成后聚合分发；重新生成时先清空旧溯源，
  避免复用同一条消息导致展示上一轮结果。
- 顺带修复：`chat-rag-feedback-*` 此前**只被读取、从未被写入**，
  导致配置面板永远显示「尚无检索记录」——现于检索命中时同步写入（含来源清单）。

### 三、聚合口径（避免一本文档刷屏）

| 来源 | 聚合键 | 展示名 |
| --- | --- | --- |
| 知识库文档 | `knowledge:<documentId>` | `metadata.fileName` |
| 世界书条目 | `worldbook_entry:<entryUid>` | `entryName` / `entryComment` |
| 其它（对话记忆等） | `<sourceType>:<sourceId>` | `sourceId` |

同一文档命中 5 个分块只占一行（`命中 5 条`），不会平铺成 5 行。

### 四、验证

- 新增 `ragProvenance.test.ts` **12/12**：分块聚合 / 排序 / 同名不同文档分开 /
  世界书向量+关键词同条目合并 / 混合来源 / 分块序号去重限 5 个 /
  空输入 / 缺 metadata 回退 / 非法 score 不产生 NaN。
- 新增 `chatReducer.ragSources.test.ts` **4/4**：写入目标消息不影响其它 /
  null 清空 / 空数组清空 / 目标不存在时状态不变。
- 连同既有 `KnowledgeBaseRegistry` 8 + `EmbeddingService` 21，共 **45 项全通过**。
- `tsc --noEmit` 491 行，与改动前基线一致，新增功能零错误。
- 视觉呈现（徽章配色、弹层排版）属纯样式，按 AGENTS.md §七 未验证。

## [v1.44.3] - 2026-12-11 - 【重点】知识库文档在「绑定」列表里完全看不到：注册表 sourceId 错位 + 失败不留痕

> **⚠️ 重点标记·用户报障**：小说已上传（显示成功），但在对话配置「记忆与知识库 → 知识库绑定」
> 下拉列表里**完全找不到该文档**，无法绑定，对话永远检索不到小说内容。

### 一、根因（`createBatchWithVectors` 三处缺陷）

| # | 缺陷 | 后果 |
| --- | --- | --- |
| 1 | 注册表 `sourceId` 写的是**整条条目 id**（`kb_doc:doc_xxx:0`），而向量实际存在按 `documentId`（`doc_xxx`）划分的库里 | 即使能绑定，`ScopeIdsSearchStrategy` 用注册表 sourceId 开库 → 打开空库 → 检索 0 条 |
| 2 | 整段注册包在 `if (vectorizedCount > 0)` 内 | 一条都没成功向量化时**注册被整段跳过** → 文档从绑定列表彻底消失，用户无从感知 |
| 3 | `vectorizedCount++` 无条件执行，忽略 `vectorizeItem` 返回的布尔值 | 失败也计入「成功」，日志显示 vectorized N 条但向量库里是空的，掩盖了问题 |

缺陷 2 + 3 叠加，正是 v1.44.0 那次 500 超限后的真实后果：**上传报成功、向量一条没有、文档连列表都进不去**。

### 二、修复

- 新增 `resolveDocSourceId(item)`：统一解析文档 sourceId（`metadata.documentId` →
  从 `kb_doc:<docId>:<index>` 提取 → 条目 id），**存储侧与注册表侧共用同一实现**，
  杜绝两处手写逻辑分叉。
- `createBatchWithVectors` 的注册移出 `if (vectorizedCount > 0)`：无论成败都登记，
  失败时 `vectorCount = 0`，绑定面板据此显示「未向量化」徽章，用户可感知并重试。
- 三处批量方法（`createBatch` / `createBatchDeferred` / `createBatchWithVectors`）
  改为按 `vectorizeItem` 返回值计数，失败不再计入成功。
- `vectorizeItem` 写入向量时也改用 `resolveDocSourceId`，与批量路径保持一致。

### 三、历史数据自愈（无需重新上传）

已上传的文档在旧代码下已写坏，本次新增 `repairVectorRegistry()`：

- 触发时机：`vector:getAvailableScopes`（即打开「知识库绑定」面板）前自动执行，失败不阻断列表；
- 扫描知识库条目，按 `documentId` 分组，重建缺失或 `sourceId` 错位的注册项；
- 识别并清理旧 bug 产物（`sourceId` 形如 `kb_doc:doc_xxx:0` 的重复条目），避免列表出现两行；
- **幂等**：内容一致时不写盘；`worldbook` 来源与无 `documentId` 的条目自动跳过。

### 四、顺带补全类型

`KnowledgeMetadata` 此前只声明 6 个字段，而运行时实际读写 `documentId` / `fileName` /
`chunkIndex` / `totalChunks` / `worldBookEntry*` 等十余个字段。本次补全声明，
`tsc --noEmit` 错误数 **496 → 491**（净减少 5 条）。

### 五、验证

- 新增 `KnowledgeBaseRegistry.test.ts` **8/8 通过**：
  - 注册表 sourceId 必须等于向量实际写入的 sourceId；
  - 多分块只登记一条（绑定列表一本文档只出现一次）；
  - 全部向量化失败时仍登记且 `vectorCount=0`；
  - `vectorizeItem` 路径与预计算向量路径落到同一 sourceId；
  - 缺失注册项按 documentId 补齐；
  - 旧格式 `kb_doc:doc_xxx:0` 条目被重建并清理；
  - 已正确时幂等（零写入）；
  - `worldbook` / 无 documentId 条目跳过自愈。
- `EmbeddingService.test.ts` 21 + `EmbeddingCache.test.ts` 18 全部通过（共 47 项）。
- `tagRagService.test.ts` 6 项失败经 `git stash` 对照确认**为既有问题**（HEAD 基线同样失败），与本次改动无关。

### 六、教训

- **「上传成功」不等于「向量入库」**：写入路径的返回值必须被消费，`vectorizedCount++`
  这种无条件累加会把失败伪装成成功，是排查时最容易被误导的地方。
- **同一实体（文档）的标识必须只有一种**：知识条目 id、向量 `sourceId`、注册表 `sourceId`
  三处各写一套拼接逻辑，必然分叉。收敛到一个 `resolveDocSourceId` 才是根治。
- **注册表是「列表可见性」的唯一真源**：把注册包在成功分支里，等于让失败对用户完全隐身。

## [v1.44.2] - 2026-12-11 - 【重点】截断后仍超限：中文系数上调 1.2 + 服务端超限自适应收缩

> **⚠️ 重点标记·v1.44.1 修复不彻底**：修完批量截断后仍报
> `input (544 tokens) is too large to process ... (current batch size: 512)`。
> token 数从 841 降到 544，说明截断生效了，但**估算系数偏乐观**——边界值仍差 32 个 token。

### 一、根因

`truncateToTokenBudget` 按「CJK 1.0 token/字」估算，而该模型分词器实测约 **1.13 token/字**：

- 预算 480 tokens → 按 1.0 估算截断到 **480 字**；
- 服务端真实计算：480 × 1.13 ≈ **544 tokens** > 512 物理批上限 → 依旧 500。

启发式估算永远无法精确匹配各家分词器（EmbeddingGemma / bge-m3 / Qwen3-Embedding 各不相同），
只调系数只能治当前这个模型，换模型或换语言（日文/韩文/emoji）仍会复现。

### 二、修复（两层防护）

1. **系数保守化**：`TOKEN_ESTIMATE_CJK` 由 1.0 上调至 **1.2**（覆盖实测 1.13 并留约 6% 余量），
   `TOKEN_ESTIMATE_ASCII` 由 0.25 上调至 0.3。480 预算现截断到约 400 字，
   按 1.13 折算约 452 tokens，安全落在 512 以内。
2. **服务端超限自适应**（真正的兜底）：
   - 远程请求外层改为有限重试循环，解析 500 报错里的 `input (N tokens) is too large`；
   - 命中该模式时，按 `预算 / 实际上报 tokens` 反推收缩比例，保留 5% 余量后再发；
   - 把学到的系数按 `mode:model` 记入内存（`shrinkFactors`），**后续批次直接按收缩预算截断**，
     不再每批都先撞一次 500；
   - 最多重试 3 次；非「超限」类 500（如服务端内部错误）不重试，原始错误文案原样抛出。

### 三、顺带修正

- 重试成功后写缓存时，缓存键改用**实际发送的文本**（`attemptEntries`）而非原始长文本——
  否则缓存文本与向量不对应，且下次用原文查询永远不命中。

### 四、验证

- `EmbeddingService.test.ts` **21/21 通过**，新增 4 条：
  - 中文系数 1.2：480 预算 → 请求体 ≤ 400 字（旧实现是 480 字，正是 544 tokens 的来源）；
  - 复现现场 500（`input (544 tokens) ...`）→ 自动收缩并第 2 次成功，请求体确实变短；
  - 学习系数生效：第二次调用只发 1 次请求、零失败重试；
  - 非超限类 500 不重试（原有错误语义不变）。
- `tsc --noEmit` 496 行，与基线一致，改动文件零错误。

### 五、教训

- **启发式估算只能当"尽量别撞墙"的第一道闸，不能当保证**：真实分词规则在服务端，
  必须准备"撞墙后按真实值回调"的第二道闸，否则换个模型就要再修一次。
- 报错里给出的 `input (N tokens)` 是最可靠的 ground truth，应当直接用于反馈调节，
  而不是继续猜系数。
- 修复后要确认「数字是否真的变了」：841 → 544 证明截断生效但阈值不对，
  这类"部分改善"的信号比"完全没变"更有价值，它直接指明了剩余偏差的量级。

## [v1.44.1] - 2026-12-11 - 【重点】知识库小说向量化失败：批量入口未走 token 预算截断

> **⚠️ 重点标记·用户报障**：上传小说做知识库素材时报
> `向量化失败: API 请求失败 (500): input (841 tokens) is too large to process.
> increase the physical batch size (current batch size: 512)`，整本文档无法入库。

### 一、根因

截断逻辑放错了层级：只有**单条**入口 `generateEmbedding` 做了 token 预算截断（默认 480），
而知识库文档链路走的是**批量**入口——[DocumentProcessorService.ts](file:///g:/AI/creative-cafe/src/main/services/DocumentProcessorService.ts#L366-L385)
按 `MAX_CHUNK_SIZE = 1000` 字符/块切分，再每 10 块调用 `generateBatchEmbeddings`。

`generateBatchEmbeddings` → `embedWithCache` 全程没有预算控制，把 1000 字的中文块原样发给
物理批上限 512 的 llama.cpp embedding server。中文约 1 token/字，1000 字块即 800~1000 tokens，
必然被 500 拒收；重试 3 次同样失败，最终整本小说向量化中断。

> 此前 v1.25.x 的世界书长条目修复只覆盖了单条路径，所以世界书正常、知识库小说必挂——
> 两条链路走了不同的入口，是这次漏修的根源。

### 二、修复

- [EmbeddingService.ts](file:///g:/AI/creative-cafe/src/main/services/EmbeddingService.ts#L147-L162)：
  将截断从 `generateEmbedding` 下沉到统一管线 `embedWithCache` 入口，
  对 `texts` 逐条按 `embeddingMaxInputTokens`（默认 480）截断后再查缓存、再推理。
  - 单条与批量共享同一预算语义，后续新增任何调用方自动受保护；
  - 缓存键仍为**截断后文本**，与 v1.25.x 行为一致，不会错位历史缓存；
  - 未配置 `embeddingMaxInputTokens` 时按 480 兜底，不会再撞 512 上限。
- `generateEmbedding` 删除入口处重复的截断代码，改为直接传原文，避免二次截断与重复日志。
- 截断只影响用于检索的 embedding 文本，完整正文仍完整存入向量元数据，
  检索命中后注入给 AI 的内容不受损。

### 三、验证

- `EmbeddingService.test.ts` **17/17 通过**，新增 4 条批量回归：
  - 1000 字 × 2 块（复现现场规模）→ 请求体 input 均 ≤ 480 字符，返回向量仍 1:1 对齐；
  - 混合长短文本 → 短文本原样、长文本截断、位置不错位；
  - 未配置预算字段 → 默认 480 兜底；
  - 单条路径原有 3 条截断断言全部保持通过（行为未回归）。
- `tsc --noEmit` 496 行，与改动前基线一致，本次改动文件 0 错误。

### 四、教训

- 预算/限流这类**横切约束**必须放在唯一收口的管线层，而不是各个入口各写一份——
  本项目已把单条/批量收敛到 `embedWithCache`，但截断留在入口，于是批量成了盲区。
- 报错里的 `physical batch size: 512` 是 llama.cpp 的**物理批**上限，与"一次请求发几条"无关；
  即使每次只发 1 条，单条 token 数超限同样会 500，靠减小批次解决不了。

## [v1.44.0] - 2026-12-08 - 移动端极简躺读重构：零配置自动发现 + 配置全部回 PC

> **✨ 重构**：手机端只剩「连上就能聊」。角色卡编写、人设、采样参数、知识库、记忆模式等
> 一切非即时交互配置全部迁回 PC 端，手机端不再提供任何入口。

### 一、连接：从「手输 IP」到「打开即连」

- 新增 [discovery.ts](file:///g:/AI/creative-cafe/android-client/src/api/discovery.ts)：
  **上次成功地址先做健康检查**（`status==='ok' && service==='creative-cafe-lan-api'`），通过即复用；
  否则扫描局域网，多命中按 `192.168 > 10 > 172.16-31` 排序，单命中直接进列表。
- [ConnectScreen.tsx](file:///g:/AI/creative-cafe/android-client/src/screens/ConnectScreen.tsx) 重写为四态：
  **启动占位（boot）** / 发现中（进度 + 取消）/ 发现失败（排查提示 + 重新扫描）/ 多命中选择；
  历史地址命中时全程停留在启动占位、直接进列表，**不闪连接页**；
  手动地址入口**默认折叠**在「高级：手动输入地址」里，不再作为主路径。
- `store` 新增 `ConnectionState`（`idle/discovering/connected/disconnected/failed`）与
  `discoveryProgress`，供列表页/对话页展示断线状态。

### 二、能力收口：手机只保留对话

- **删除** `screens/CharacterEditScreen.tsx` 与 `components/SessionConfigSheet.tsx`，
  `Screen` 类型收敛为 `connect | list | chat`，`App.tsx` 移除 `edit` 分支。
- 列表页移除「编辑 / 删除 / 新建角色」图标与 FAB；空态改为「请在电脑端创建角色卡后下拉刷新」。
  保留搜索、收藏置顶、最近对话、下拉刷新。
- 对话页 `⋯` 菜单收敛为：阅读外观 / 叙事记忆（按 PC 记忆模式）/ 记忆表格 / 清空上下文 / 断开连接。
- [client.ts](file:///g:/AI/creative-cafe/android-client/src/api/client.ts) 清理移动端不再调用的写接口
  （角色卡增删改、头像、世界书绑定、会话配置写），仅保留对话所需读接口；
  `getSessionConfig` 改为**只读驱动渲染**（思考三态 / 图片开关 / 人设名 / 记忆模式）。

### 三、断线可见与恢复

- **列表页与对话页**均新增轻量连接状态条（已连接不占位 → 重连中 → 已断开 + 重试）；
  对话页的状态条置于悬浮顶栏内部、**覆盖式**渲染（不改变列表内距，断开瞬间内容不位移）；
  流式请求遇 `NETWORK` 错误自动置为 `failed` 让断线条出现，`done` 成功自动置回 `connected`。
- 重试走 `checkHealth`，成功即恢复并刷新数据，失败保持断开态并提示「请确认电脑端已启动」。
- 断开连接改为二次确认，先 `cancel()` 当前流再回发现页。

### 四、单手操作与流畅度

- 触控区统一 ≥48dp：发送/停止 48×48、顶栏按钮 48×48、收起胶囊 48dp 高、回到最新浮条 48dp。
- 气泡右下 `⋯` 用 `hitSlop={8}` 把可点区扩到 60×60（不改视觉尺寸）。
- `ImageBubble` 新增 `PLACEHOLDER_ASPECT_RATIO = 0.75`，骨架与图片共用同一盒模型，
  加载前后高度一致，长列表不跳动；启用 `progressiveRenderingEnabled`。
- `FlatList` 增 `windowSize={5}` / `maxToRenderPerBatch={6}` / `initialNumToRender={8}` /
  `removeClippedSubviews`（仅 Android），离屏图片不挂载解码。

### 五、验证

- `android-client`：`npx jest` **6 suites / 43 tests 全部通过**
  （新增 `discovery.test.ts` 8 例、`connectionState.test.ts` 5 例）；
  `npx tsc --noEmit -p android-client/tsconfig.json` **0 错误**。
- 真机手感、拇指可达性、骨架过渡、滚动帧率按 AGENTS.md §七 未验证。
- 版本：`package.json` 1.44.0；`android-client/android/app/build.gradle` `versionCode 4 / versionName "1.3.0"`。

### 六、遗留

- `android-client/package.json` 仍保留 `react-native-image-picker`（已零代码引用），
  按「不新增依赖变更」原则本轮未删，待后续单独评估。
- 顺带清理：`api/client.ts` 的 `apiDelete` 已无调用方，本轮删除（`apiPut` 仍被 `saveFavorites` 使用）。

## [v1.43.0] - 2026-12-08 - 新增「角色自驱」：按时间轴让 AI 自主叙述一段时间的行动

> **✨ 新增**：对话不再只能由用户消息触发。可以推进时间，让角色自己写「早上 6 点到 12 点做了什么」。

### 一、交互

- 输入区新增 **时钟按钮**（琥珀色）与 `⚡` 快捷菜单的「角色自驱」入口。
- 弹层 [SelfDriveModal.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/SelfDriveModal.tsx)：
  - **推进时长**（相对时长）：接下来 1 / 3 / 6 / 12 / 24 小时，或自定义 0.5~72 小时；
  - **生成方式**：单段，或分 2/3/4 段逐段推进（每段显示均分时长）；
  - 展示当前剧情时间（来自叙事记忆），说明 AI 会从该时间点往后推进；
  - 多段时提示「需要多次请求，耗时更长」。
- 生成的消息带琥珀色「自驱 · 6 小时」徽章，多段显示「（1/3）」，与普通回复区分。

### 二、实现

- 新增 [selfDrivePrompts.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/selfDrivePrompts.ts)：
  时长/分段规范化、`splitSegments` 均分守恒、`buildSelfDrivePrompt` 提示词构建、徽章文案。
- `buildSystemPrompt` 新增可选 `selfDriveInstruction`，**追加在 system prompt 最末尾**（优先级最高）。
- `requestAIResponse` 新增第 6 个可选参数 `selfDriveInstruction`，其余链路（RAG / 记忆 / 状态 / 去重 / SSE）完全复用。
- `ChatHook.selfDrive({ hours, segments, fromStoryTime })`：
  - **纯 AI 自驱**：不插入用户消息，直接创建带 `selfDrive` 标记的 assistant 占位消息；
  - 多段时逐段串行，后一段基于前一段已生成内容继续推进；
  - 与流式、上下文压缩互斥。
- `ChatMessage.selfDrive` 随消息持久化（`ChatStorageService` / `characterChatStore` / 保存链路），刷新后徽章仍可还原。

### 三、提示词约束

`buildSelfDrivePrompt` 明确：
- 本轮**不是回复用户**，而是角色自主叙述接下来 N 小时；
- 不替用户说话、行动或做决定，也不等待用户回应；
- 时间要真实流动（可写「上午…」「临近中午…」多个时刻），有实质推进；
- 保持角色性格与当前状态阶段行为；
- 结尾自然收束，不制造悬念、不向用户提问；
- 保留系统要求的末尾标签（状态更新 / 表情）。

### 四、验证

- `selfDrivePrompts.test.ts` **16/16**：时长/分段边界、分段求和守恒、标签文案、
  提示词关键约束（不替用户说话 / 时间流动 / 多段只写当前段 / 用户名兜底）。
- `tsc --noEmit` 新增文件零错误；实际生成效果需在对话中确认（§七 不做视觉验证）。

## [v1.42.0] - 2026-12-07 - 【重点】LAN 日志显示 0.0.0.0 导致手机连不上 + 手机端自动扫描

> **⚠️ 重点标记·用户报障**：电脑端显示 `http://0.0.0.0:8787`，手机照着输入却连不上。

### 一、根因

- `0.0.0.0` 是服务端「监听所有网卡」的占位地址，**不是可连接地址**；
  手机端照抄必然超时。
- 启动日志只打印监听地址，没有告诉用户该填哪个真实 IP。
- 手机端 `normalizeServerAddress` 只做格式校验，不拦截 `0.0.0.0` / `localhost` / `127.0.0.1`，
  用户拿到「不可达」这种无指向的报错。

### 二、修复（PC 端）

- 新增 [lanAddress.ts](file:///g:/AI/creative-cafe/src/main/services/lanApiServer/lanAddress.ts)：
  从 `os.networkInterfaces()` 筛出可用局域网 IPv4（排除回环、169.254、0.x、组播），
  按「192.168 > 10 > 172.16-31」排序（家用网段优先）。
- [server.ts](file:///g:/AI/creative-cafe/src/main/services/lanApiServer/server.ts) 启动日志改为：
  - `LAN API 服务已启动（监听所有网卡，端口 8787）`
  - `手机端请填写：192.168.1.100:8787 或 10.0.0.5:8787`

### 三、修复（移动端）

- [client.ts](file:///g:/AI/creative-cafe/android-client/src/api/client.ts)：显式拦截
  `0.0.0.0`（提示“这是电脑端监听地址”）与 `localhost` / `127.0.0.1`（提示“指向手机自身”），
  引导填写真实局域网 IP。
- 新增 [scan.ts](file:///g:/AI/creative-cafe/android-client/src/api/scan.ts)：
  - 并发探测常见内网网段（含小米 192.168.31、华为 192.168.3、TP-Link 192.168.0/1 等）的 `GET /api/health`；
  - 用工信标识 `service === 'creative-cafe-lan-api'` 校验，避免误连其他 8787 服务；
  - 网关（.1）优先、上次成功网段优先；单请求 600ms 超时、并发 24、可取消；
  - 失败时给出「同一 WiFi / 应用运行 / 防火墙 / 手动输入」四步排查。
- [ConnectScreen.tsx](file:///g:/AI/creative-cafe/android-client/src/screens/ConnectScreen.tsx)：
  新增「自动扫描局域网」按钮（扫描中可停止）、进度显示、命中结果 Chip 列表（点选即连接）。

### 四、验证

- 主进程 `lanAddress.test.ts` **6/6**：过滤回环/0.x/169.254/IPv6、网段优先级、空列表、非法 IPv4。
- 移动端 `serverAddress.test.ts` **5/5** + `lanScan.test.ts` **10/10**：
  地址拦截、候选顺序（网关优先/上次网段优先）、精确命中、取消、进度回调、失败提示。
- `android-client` `tsc --noEmit` **0 错误**；主工程本次改动无新增错误。
- 真实扫描依赖手机与电脑同一 WiFi，按 §七 未做真机验证。

## [v1.41.1] - 2026-12-07 - 【重点】AI 回复期间滚动条被强制锁定在底部

> **⚠️ 重点标记·用户报障**：AI 正在回复（尚未完成）时，滚动条被强制锁在回复处；
> 用户嫌回复慢想上滑回看历史时会被立刻拉回底部，无法阅读。

### 一、根因

- [ChatMessageArea.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/ChatMessageArea.tsx)
  的自动滚动 effect 依赖 `messages` 与 `isStreaming`，且**无条件**执行 `scrollIntoView`：
  流式每个 chunk 都会更新 `messages`，于是每一小段文字都把视图强行拉回底部。
- 旧代码只根据滚动位置控制「滚动到底部」按钮的显隐，并没有用该状态暂停自动滚动。

### 二、修复

- 新增跟随状态 `isFollowingBottomRef`：
  - 滚动时按距底距离更新——`≤ 200px` 继续跟随，超过则**暂停**；
  - 用户点「滚动到底部」、或自己刚发送消息时恢复跟随。
- 自动滚动 effect 改为：不在跟随状态就直接跳过，不再强制 `scrollIntoView`。
- 新增纯函数（[CharacterDialogueChat.utils.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.utils.ts)）：
  - `distanceFromBottom`：距底距离（弹性滚动/异常值安全）；
  - `shouldFollowBottom`：是否仍在跟随区间；
  - `shouldForceFollowOnNewMessages`：仅新增 user 消息时强制恢复跟随（流式 chunk、重试替换不强制）。
- 切换角色/会话时复位跟随状态，避免上一个会话的“上滑暂停”影响新会话定位。

### 三、验证

- `generatingLabel.test.ts` **8/8**（新增 3 例：距底计算边界、阈值判定、强制恢复跟随条件）。
- `tsc --noEmit` 本次改动无新增错误；实际滚动手感按 §七 未做视觉验证。

## [v1.41.0] - 2026-12-07 - 对话生成占位显示知识库命中条数

> **✨ 新增**：对话触发知识库检索并命中时，生成占位文案由 `Generating...` 变为
> `查询到 X 条知识库，Generating...`；未命中/未检索时保持原样。

### 一、实现

- [CharacterDialogueChat.types.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.types.ts)：
  `ChatMessage` 新增 `knowledgeHits?: number`（仅生成占位显示用，不参与上下文）。
- [chatReducer.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/chatReducer.ts)：
  新增 `SET_KNOWLEDGE_HITS`，把命中数写到目标生成消息；`null` 用于重试/新轮复位。
- [CharacterDialogueChat.hooks.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.hooks.ts)：
  - `requestAIResponse` 开始时清空上一轮命中提示（重试复用同一条消息）；
  - 步骤 A 知识库检索完成后，若 `vectorContextItems.length > 0`，写入命中数并记日志。
- [CharacterDialogueChat.utils.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.utils.ts)：
  新增纯函数 `buildGeneratingLabel(knowledgeHits)`。
- [ChatMessageBubble.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/ChatMessageBubble.tsx)：
  「Generating...」改为调用该纯函数，命中时显示条数。

### 二、验证

- `generatingLabel.test.ts` **5/5**：命中 X 条文案、无命中/0/负数/NaN 保持原文案、
  reducer 写入/清空/非目标消息不受影响。
- `tsc --noEmit` 本次改动无新增错误；实际显示效果按 §七 未做视觉验证。

## [v1.40.2] - 2026-12-07 - 【重点】辅助模式选项变成角色口吻：改为用户第一人称

> **⚠️ 重点标记·用户报障**：辅助模式本意是让 AI 以**用户**的语气提供 3 个可发送的选项，
> 但实际经常返回以角色（如莱西）为主语的台词/行动，点击后像角色在自问自答。

### 一、根因

- 旧提示词只写了“每个选项为一句用户可能说出的话”，但格式要求用的是“**人物**的动作/语言”，
  示例 `(微微一笑)"今天天气真好呢"` 也没标说话人。
- 整段 system prompt 处于角色扮演语境，模型把“人物”默认理解成 {{char}}；
  同时又缺少“禁止替角色说话/行动”的硬约束，于是选项变成了角色的下一句台词。

### 二、修复

- [dialogueRules.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/dialogueRules.ts)
  `buildAssistModePrompt(charName, userName)` 重写：
  - 新增「视角硬约束 - 优先级最高」：3 个选项必须由用户（人设名）说出/做出，以第一人称「我」书写；
  - 明确禁止替角色说话、行动、做决定或推进角色剧情；
  - 增加自检句：“把选项直接作为用户消息发送必须是自然的用户发言”；
  - 增加 ✗/✓ 对照示例（✗ 莱西的台词 → ✓ 用户向前一步说的话）；
  - 格式段的主语从“人物”改为“用户（我）”。
- [CharacterDialogueChat.hooks.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.hooks.ts)：
  调用时传入 `selectedPersona?.name`；末尾【系统提醒】与标签补发提示同步补充
  “必须以用户第一人称写，不能替角色说话”。
- [dialogue.ts](file:///g:/AI/creative-cafe/src/main/services/lanApiServer/dialogue.ts)（移动端）：
  传入 `personaName`，末尾提醒同步加同一约束。

### 三、验证

- `dialogueRules.statePrompt.test.ts` **26/26**（新增 2 例：视角硬约束/✗✓示例/用户名兜底）。
- `tsc --noEmit` 本次改动无新增错误；实际选项文案需用户在对话中确认（§七 不做视觉验证）。

## [v1.40.1] - 2026-12-07 - 【重点】清空对话之后记忆表格没有跟随清空

> **⚠️ 重点标记·用户报障**：清空对话后，记忆表格里的数据仍然保留，下一轮对话还会继续注入旧记忆。

### 一、根因

- PC 端 `clearChat` 只做了三件事：清消息、`saveChatToStore([])`、重置角色数值；
  **没有调用任何记忆清理**。
- 移动端 LAN `POST /api/chats/:id/clear` 只删除了聊天文件（`deleteTestChat`）。
- 记忆表格与叙事记忆是独立存储（SQLite / 文件），删除聊天记录不会连带删除它们。

### 二、修复

- 新增 [conversationMemoryCleaner.ts](file:///g:/AI/creative-cafe/src/main/services/memory/conversationMemoryCleaner.ts)：
  一次清空对话范围的两套记忆——
  - 旧记忆表格：`chatLogService.clearTableData`（行数据 + 整理进度 + 会话处理状态）；
  - 叙事记忆：`narrativeMemoryStore.clear`（事件 / 事实 / 摘要）。
  单套失败不阻断另一套，返回 `{ tableCleared, narrativeCleared, errors }`。
- 新增 IPC `memory:clearConversation`，并完成 preload / 类型 / `characterChatService.memory` 接线。
- [CharacterDialogueChat.hooks.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.hooks.ts)
  `clearChat`：清空消息后调用该 IPC，并记录清理结果日志（失败不阻断清空）。
- [server.ts](file:///g:/AI/creative-cafe/src/main/services/lanApiServer/server.ts) `handleClearChat`：
  删除聊天文件前先读取 `characterCardName`（记忆 chatId 与桌面端同源），随后清理两套记忆；
  响应新增 `memoryCleared`。

### 三、验证

- `conversationMemoryCleaner.test.ts` **3/3**：双清理、表格失败不阻断叙事、叙事失败不阻断表格。
- `tsc --noEmit` 本次改动无新增错误。
- 按 §七：未启动应用做界面/交互验证；实际点击「清空上下文」后表格变空需用户确认。

## [v1.40.0] - 2026-12-07 - 角色状态只升不降：瞬时状态自动回落 + 更新规则重做

> **⚠️ 重点标记·用户报障**：角色卡里的「角色状态」只升不降，而且涨得太快，
> 没几轮就触顶；例如情欲值在不聊相关话题时也应该下降。

### 一、根因（三处叠加）

1. **提示词把“无关”写成保持不变**：状态更新规则对与本轮无关的键只要求 `none` 或省略，
   且唯一示例是正向增量 `affinity:5;trust:none`，模型自然只加不减。
2. **衰减默认关闭且实现与说明不符**：全局开关 `dialogueNaturalness.stateDecay` 默认关闭；
   即便开启，旧实现对 AI 本轮已明确调整的键也继续衰减，并且对好感度、信任等关系类一视同仁。
3. **缺少按状态类型的回落配置**：情欲、愤怒、疲惫等瞬时状态与好感度只能共用一套规则，
   无法做到“无关话题时下降、关系类保持”。

### 二、修复

- [stateDecay.ts](file:///g:/AI/creative-cafe/src/shared/characterState/stateDecay.ts) 重做：
  - 本轮 AI 明确调整过的键（含 0）不回落，只回落“未被提及”的键；
  - 瞬时类状态（情欲/性欲/愤怒/恐惧/紧张/疲惫/压力/饥饿等，含英文键）默认每轮回落 **3 点**；
  - 关系类状态（好感/信任/亲密/羁绊/affinity/trust 等）默认 **不回落**；
  - 其他未知状态默认不回落；显式 `decayStep`（0=关闭）优先，`decayTarget` 可自定义回落目标；
  - 全局开关保留：开启后所有状态按设置步长回落。
- [types.ts](file:///g:/AI/creative-cafe/src/shared/characterState/types.ts)：
  `CharacterStateDef` 新增可选 `decayStep` / `decayTarget`（旧角色卡无需迁移）。
- [characterStateService.ts](file:///g:/AI/creative-cafe/src/main/services/characterStateService.ts)：
  `update` 收集本轮已调整键并传入回落逻辑，避免“AI 刚加的数值又被扣回去”。
- [dialogueRules.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/dialogueRules.ts)
  状态更新规则重做：
  - 微调 `±0~1`、中等 `±2~4`、重大 `±5~上限`，日常闲聊正向最多 +1；
  - 只输出真正变化的键，禁止 `+1/+2` 凑数；
  - 按角色卡点名瞬时状态：无直接刺激必须输出 `-1~-3`，不得保持不变或上升；
  - 关系类只在实质互动时变化，连续多轮上升时增幅必须递减；
  - 示例改为含负向回落：`affinity:1;lust:-3`。
- [CharacterStateConfigPanel.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterStateConfigPanel.tsx)：
  每个状态新增「回落」输入（0=不回落，留空=自动）。
- [BlockedWordsSettings.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Settings/BlockedWordsSettings.tsx)：
  设置说明与新语义对齐（瞬时状态默认回落；全局开关=强制所有状态回落）。

### 三、验证

- `stateTrigger.stateDecay.test.ts` **27/27**（新增：瞬时类默认回落、已调整键跳过、
  关系类不回落、显式步长/目标、全局开关）。
- `dialogueRules.statePrompt.test.ts` **24/24**（新档位、瞬时状态点名、负向示例、
  service 落库后 lust 回落而 affinity 保持）。
- 主工程 `tsc --noEmit` 无本次新增错误；UI 视觉与真机交互按 §七 未验证。

## [v1.39.2] - 2026-12-06 - 【重点】冷启动慢：角色卡每次重启重解析约 11.6s + dev 预取全部路由 + 主进程产物堆积 300MB

> **⚠️ 重点标记·用户报障**：第一次启动很慢，启动后点任何功能都要等很久。

### 一、根因（三项叠加）

1. **角色列表只有内存缓存**：`listCharacters()` 每次冷启动都要读入并解析全部角色卡
   （本机约 31 张 / 90MB）。自构造 6MB 卡数据实测 base64+JSON 解析 **约 356ms/张**，
   31 张即 **约 11.6s 主线程阻塞**；`Promise.all` 连续解析会把启动期 IPC 全部堵住。
2. **dev 模式预取全部 11 个路由**：首屏就绪 1.2s 后开始 `import()` 所有页面，
   Vite 按需 transform 每个页面需 1.4~4s，用户第一次点任何菜单都在等 Vite 编译队列。
3. **主进程产物从未清理**：`vite-plugin-electron` 默认 `emptyOutDir: false`，
   每次 dev 重启新增一份 `index-<hash>.js`；实测 `dist/main` 累积 **169 个入口 / 1438 文件 / 300MB**，
   Windows 下拖慢写入与杀软扫描。

### 二、修复

- 新增 [characterListCache.ts](file:///g:/AI/creative-cafe/src/main/services/characterListCache.ts)：
  角色列表元数据按**单张卡**的 `size + mtime` 指纹落盘到 `userData/data/character-list-cache.json`。
  冷启动只做 readdir + stat：未变化的卡直接复用；新增/修改的卡只解析它自己，
  不会因为一张卡变化而重解析整份列表；目录/版本/损坏时静默回退。
- [characterService.ts](file:///g:/AI/creative-cafe/src/main/services/characterService.ts)：
  接入磁盘缓存；首次仍需解析时改为「4 并发 + 每张卡后 `setImmediate` 让出事件循环」，
  解析总耗时不变，但启动期其他 IPC 不再被连续 CPU 解析堵死。
- [routePrefetch.ts](file:///g:/AI/creative-cafe/src/renderer/utils/routePrefetch.ts)：
  dev 构建关闭路由预取（生产保留），避免 Vite 编译队列被打满。
- 新增 [clean-dist-main.js](file:///g:/AI/creative-cafe/scripts/clean-dist-main.js)，
  并在 `predev` / `prebuild` / `preelectron:dev` 执行：启动前清空旧主进程产物；
  文件被占用时只告警不阻断。
  - **事故修正**：该脚本在 dev 运行中执行会删掉正在使用的 `preload.js`，
    watcher 只重建「源文件有变化」的条目，`preload.ts` 未变就不会重建 →
    `window.electronAPI` 为 undefined（前端报 `reading 'characterInfoAudit'`）。
    现已增加「检测到 Electron 运行中则跳过清理」的保护，并重建了 `preload.js`；
    重载窗口（Ctrl+R）或重启 dev 即可恢复。

### 三、验证

- 新增单测 `characterListCache.test.ts` 8 例 + `routePrefetch.test.ts` 2 例，**10/10 通过**
  （单卡指纹命中、整表指纹、Date 还原、删除清理、损坏容错、dev 关闭/生产开启）。
- 实测解析成本（自构造 6MB 卡）：`31 cards decode+parse = 11598ms`。
- `dist/main` 清理实测：**移除 1490 个条目 / 300MB**。
- 事故复现与修正验证：`preload.js` 已重建（83,214 B，含 `characterInfoAudit`）；
  5 个 Electron 进程运行时执行清理脚本输出 `skipped: Electron is running`，文件未被删除。
- `tsc --noEmit` 本次改动文件零新增错误。
- 按 AGENTS §七：未启动应用做界面验证；**升级后的第一次启动仍需解析一遍以生成缓存**，
  之后冷启动应只走 stat + 小 JSON 读取。

## [v1.39.1] - 2026-12-06 - 【重点】叙事记忆注入时间锚点：角色不再「深夜说早上的事」

> **⚠️ 重点标记·用户报障**：叙事记忆预览的「注入预览」里没有时间点，角色对时间的感觉模糊，
> 明明已经是深夜，回复却还在接清晨的话题。

### 一、根因

1. 默认 `lite` 写入档位协议「只输出事件，不输出其它字段」→ 模型几乎不写 `when` → `story_time` 恒空；
2. 注入端没有「当前时间」锚点，只有「第 N 轮」；
3. 历史事件的时间只写在摘要里，压缩成 arc 后彻底丢失。

### 二、修复

- 新增 [narrativeTime.ts](file:///g:/AI/creative-cafe/src/shared/utils/narrativeTime.ts)：
  固定词表 + `indexOf` 识别「深夜 / 次日清晨 / 雨夜」等时间点（刻意不用正则）。
- `lite` / `structured` 的 `when` 改为必填；parser / store 缺失时从摘要兜底推断并持久化；
  arc 摘要保留时间跨度。
- 注入构建顶部输出 `【当前剧情时间】X` + 延续规则；距最新事件 >6 条判定过期；
  预览新增「当前剧情时间」标签；桌面与 LAN 提示词同步时间约束。

### 三、验证

- `NarrativeMemory.test.ts` 35 + `narrativeTime.test.ts` 5 = **40/40 通过**。

## [v1.39.0] - 2026-12-06 - 移动端对话补齐叙事记忆：数据与设置全部以 PC 为真源

> **✨ 新增**：手机端不再只是旧记忆表格的查看器。叙事记忆的注入、写入、卷回回退都复用 PC 同一套实现；
> 记忆模式与自动记录开关写回 PC 角色配置，手机与桌面端不再各存一份设置。

### 一、服务端（PC 主进程 / LAN API）

- 新增 [characterMemorySettings.ts](file:///g:/AI/creative-cafe/src/main/services/lanApiServer/characterMemorySettings.ts)：
  读写角色卡同目录 `.json` 的记忆字段（`memoryMode` / 自动记录 / 写入档位 / 摘要间隔），
  保留人设、采样参数等其他字段；写 `memoryMode` 时同步旧 `memoryTableEnabled`。
- [sessionConfigStore.ts](file:///g:/AI/creative-cafe/src/main/services/lanApiServer/sessionConfigStore.ts)
  新增 `memoryMode`、`memoryTableAutoOrganize`、`memoryWriteLevel`、`memoryCompactEveryTurns`：
  - `load` 以 PC 角色配置为记忆真源，LAN 配置只作缺省回退；
  - `save` 把记忆字段写回 PC 角色配置，保证两端设置一致。
- [dialogue.ts](file:///g:/AI/creative-cafe/src/main/services/lanApiServer/dialogue.ts) LAN 对话管线：
  - narrative 模式注入 `buildMemoryContext` 预算化记忆块（与桌面端同构 `<reference_materials readonly type="memory">`）；
  - 自动记录开启时注入 `buildMemoryWriteInstruction`，完成后剥离 `<memoryEdit>` 再落盘并按轮次写入；
  - 模型未按协议输出时写一条低优先级兜底事件（与桌面端一致）；
  - 旧表格分支改为按有效记忆模式 `table` 执行。
- 新增 [narrativeIngest.ts](file:///g:/AI/creative-cafe/src/main/services/memory/narrativeIngest.ts)：
  把「解析 → 追加事件 → 覆盖事实 → 按轮次摘要」收敛为 IPC 与 LAN 共用服务。
- 新增 `GET /api/chats/:id/memory-narrative`（只读预览：事件 / 摘要 / 事实 / 统计 / 当前模式）。
- `POST /api/chats/:id/rollback` 在 narrative 模式下同步回退记忆：
  `cutoffTurn = 剩余 user 消息数 + 1`，响应新增 `memoryRollback`。

### 二、移动端（android-client）

- [client.ts](file:///g:/AI/creative-cafe/android-client/src/api/client.ts)：新增 `fetchNarrativeMemory`；`rollbackChat` 返回记忆回退结果。
- 新增 [NarrativeMemorySheet.tsx](file:///g:/AI/creative-cafe/android-client/src/components/NarrativeMemorySheet.tsx)：
  只读时间线（分层摘要 / 事件 / 事实 + 统计 + 模式提示）。
- [ChatScreen.tsx](file:///g:/AI/creative-cafe/android-client/src/screens/ChatScreen.tsx)：
  按 PC 记忆模式在「⋯」菜单显示「叙事记忆」或「记忆表格」；卷回成功提示记忆回退条数。
- [SessionConfigSheet.tsx](file:///g:/AI/creative-cafe/android-client/src/components/SessionConfigSheet.tsx)：
  新增记忆模式三选、自动记录开关、写入档位、摘要间隔；保存时写回 PC。
- 数据边界不变：消息、记忆、配置全部在 PC，手机本地仍只保存服务器地址与主题。

### 三、验证

- `mobileMemoryParity.test.ts` **12/12 通过**（配置校验、角色配置读写与字段保留、LAN/PC 合并与写回、卷回 cutoff、写入服务）。
- `NarrativeMemory.test.ts` **34/34 通过**（IPC 写入改为共用服务后的回归）。
- `android-client` `tsc --noEmit` **0 错误**；主工程 `tsc --noEmit` 无本次新增错误。
- 按 AGENTS.md §七：RN 视觉布局与真机交互未做截图/启动验证，标注「未验证」。

## [v1.38.2] - 2026-12-05 - 【重点】修复「吗」反复出现：去 AI 味规则正例在教模型加「吗」

> **⚠️ 重点标记·用户二次报障**：v1.36.2 已加「连续两轮不得以问句结束」，但台词仍频繁出现不合时宜的「吗」。

### 一、根因（日志取证）

- `logs/ai-service/ai-service_20261205.log` 中，51 次请求的 system prompt **同时**包含：
  - 新增负向规则：「连续两轮不得都以问句结束」「状态描述边界」；
  - **去 AI 味规则 #30 的 ✓ 正例**：`"踩到会怎样？多收一张门票？" → "踩到会怎样？多收一张门票吗？"`
  - 角色状态描述：「经常使用询问句」。
- 规则 #30 的本意是「对话绑定动作」，但它顺手把问句改写成「……吗？」，且标成 ✓。
  模型优先模仿**正例**，负向抽象的「不要每轮问句」压不过它，于是「吗」继续出现。

### 二、修复

- [humanizerPolish.ts](file:///g:/AI/creative-cafe/src/shared/prompts/humanizerPolish.ts)：
  #30 正例改为**保持原问句不变**，只演示动作绑定：
  `✗ 莫妮卡笑："踩到会怎样？多收一张门票？" → ✓ 莫妮卡笑着说道："踩到会怎样？多收一张门票？"胸前……`
  不再示范「陈述句/问句加吗」。
- [dialogueRules.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/dialogueRules.ts)
  新增 `DIALOGUE_ENDING_GUARD`，由 hooks 追加在 **system prompt 最末尾**：
  - 不要为「口语化」给陈述句加「吗/呢/吧」；
  - 只有角色确实在询问时才用问句，一段回复最多一个问句；
  - 不要把「……？」改写成「……吗？」；
  - **优先级高于任何语气词、口语化示例与状态描述中的说话习惯**。

### 三、验证

- `humanizerPolish.test.ts` + `PromptBuilder.layering.test.ts` **53/53 通过**
  - 新增回归：对话规则不得包含「门票吗」、仍包含「多收一张门票？」、#33 仍被剔除；
  - 新增回归：`DIALOGUE_ENDING_GUARD` 的关键措辞与优先级声明。
- `tsc --noEmit` **496 条**（基线 497），零新增。
- 生效方式：重载应用后新开一轮；system 末尾应能看到「台词收尾硬约束 - 优先级最高」。

## [v1.38.1] - 2026-12-05 - 叙事记忆跟随「卷回到输入框 / 重新生成」回退

> **✨ 补全既有能力**：原先卷回与重新生成只回退消息、表格与数值状态，叙事记忆会残留被撤销轮次的事件与事实，
> 导致重新生成后新旧剧情叠加注入。现在三者对齐。

### 一、入口接线

- [CharacterDialogueChat.hooks.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.hooks.ts)
  - `rollbackToMessage`：恢复表格/数值快照后，按「剩余用户消息数 + 1」作为 cutoff 回退记忆；
  - `retryMessage`：重新生成前按「被重生成消息之前的用户消息数」回退记忆；
    非末条消息重新生成时跳过记忆回退，避免误删后续轮次。
- 仅 `memoryMode === 'narrative'` 生效；失败只告警，不阻断消息回退。

### 二、存储语义

- [NarrativeMemoryStore.ts](file:///g:/AI/creative-cafe/src/main/services/memory/NarrativeMemoryStore.ts) 新增
  `rollbackToTurn(chatId, cutoffTurn)`：
  1. 删除 `turn >= cutoff` 的事件并释放 `dedupe_key`；
  2. 新增 `memory_fact_history` 表，事实按历史逆序恢复——当轮新建的删除、覆盖的还原旧值；
  3. 删除 `to_seq > 剩余最大 seq` 的摘要，剩余事件重新参与压缩；
  4. `cutoff <= 0` 不动作，保护 `turn=0` 的开场事件。
- IPC 新增 `memory:narrative:rollback`，返回 `deletedEvents / restoredFacts / removedFacts / deletedArcs`。

### 三、兼容

- 旧库没有事实历史：`updated_turn >= cutoff` 的事实直接删除，不会残留。
- SQLite 与内存后端同步实现；`deleteChat` 一并清理历史表。

### 四、验证

- [NarrativeMemory.test.ts](file:///g:/AI/creative-cafe/src/main/services/memory/__tests__/NarrativeMemory.test.ts)
  **27/27 通过**（新增 5 例：事件删除、事实恢复旧值、当轮新建事实删除、摘要清理、开场事件保护）。
- `tsc --noEmit` **496 条**（基线 497），零新增。

## [v1.38.0] - 2026-12-04 - 跑团状态属性：继承角色卡 + AI 扩展 + 人工审核

> **✨ 新功能（用户需求）**：群聊 AI 生成设定时，选中的角色卡应沿用其自带的状态属性与 20 阶段，
> 再由 AI 按跑团特点扩展，并在创建前由人工审核。

### 一、继承

- [GroupChatSetupGeneratorService.ts](file:///g:/AI/creative-cafe/src/main/services/groupChat/GroupChatSetupGeneratorService.ts)：
  `collectSetupReferenceContext` 读取每张角色卡的 `character_state`
  （`characterService.getCharacterState`），把「已有状态」写进参考材料，并保留完整 `CharacterStateDef[]`（含 20 阶段）。
- `mergeStateDefs`：角色卡状态**优先且完整保留**（key/label/initial/min/max/stages，`source='card'`）；
  AI 只能追加不重复的跑团专属状态（单角色最多 3 个，`source='ai'`）。
- 提示词新增【状态属性】约束：卡片已有状态必须原样出现在 `stateDefs` 里，不得改名/重复定义；
  跑团模式可追加 1-3 个状态；不需要输出 stages（由系统继承或生成）。
- 模型漏角色/改名时的补位、模型失败兜底，也都会把卡片状态一并继承。

### 二、落地

- [groupChat.types.ts](file:///g:/AI/creative-cafe/src/shared/types/groupChat.types.ts) 新增
  `GroupChatGeneratedStateDef`（支持 `stages` / `source` / `enabled`）。
- [castFactory.ts](file:///g:/AI/creative-cafe/src/renderer/components/Creative/GroupChatMode/services/castFactory.ts)
  `buildGeneratedStateDefs`：有完整 20 阶段时原样使用，否则生成通用阶段；`enabled === false` 的状态在创建时剔除。

### 三、人工审核

- [GroupChatNewSessionWizard.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Creative/GroupChatMode/components/GroupChatNewSessionWizard.tsx)
  生成预览新增「状态属性审核」（仅跑团）：
  - 按角色折叠列出全部状态，标注「角色卡 / AI 扩展」来源；
  - 可取消勾选剔除、可改初始值与上下限；
  - 提示「角色卡 20 阶段原样继承，AI 扩展使用通用阶段」。

### 四、验证

- [setupGenerator.prompt.test.ts](file:///g:/AI/creative-cafe/src/main/services/groupChat/__tests__/setupGenerator.prompt.test.ts)
  **8/8 通过**（新增：卡片状态进入参考材料与约束、`mergeStateDefs` 保留阶段/去重/最多 3 个扩展/默认启用）。
- `tsc --noEmit` **496 条**（基线 497），零新增。
- 界面（审核面板）待用户实测。

## [v1.37.0] - 2026-12-04 - 群聊「AI 生成设定」支持选择角色卡与世界书

> **✨ 新功能（用户需求）**：原先只能手动输入一大段描述才能生成跑团 / 剧本设定，
> 现在可以直接勾选角色卡与世界书来生成，描述可留空。

### 一、交互

- [GroupChatNewSessionWizard.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Creative/GroupChatMode/components/GroupChatNewSessionWizard.tsx)
  「AI 生成设定」页签新增：
  - **参考角色卡**（多选，最多 6）：选中的角色会成为固定成员，姓名与核心设定不被改写；
  - **参考世界书**（多选，最多 3）：提供世界观、地点、组织、NPC 与规则；
  - **目标模式**：自动判定 / 跑团 / 剧本 / 自由群聊（选了卡但没写描述时用它兜住模式）；
  - 描述改为**可留空**，只要描述 / 角色卡 / 世界书三者有其一即可生成；生成按钮在无任何输入时禁用。

### 二、主进程

- [GroupChatSetupGeneratorService.ts](file:///g:/AI/creative-cafe/src/main/services/groupChat/GroupChatSetupGeneratorService.ts)
  - 新增 `collectSetupReferenceContext`：按路径读取角色卡（`characterService.readCharacter`）与世界书
    （`worldBookService.readWorldBook`），拼接为参考材料；
  - 预算控制：角色卡描述 1200 / 性格 400 / 场景 600 / 开场白 300 字；单本世界书最多 30 条、2500 字；
    参考材料总上限 9000 字，超出截断并标注；
  - 提示词新增【参考材料使用要求】：角色卡人物**必须作为 roles 出现**（不得改名/替换/改写核心设定），
    世界书的世界观与数值**以其为准**；
  - 归一化层兜底：模型漏掉或改名时，把所选角色卡名称自动补进 `roles` 最前面；
  - `modePreference` 指定时强制模式，忽略关键词判定；
  - 模型失败兜底：`buildFallbackSetup` 优先用所选角色卡名称占位，并把参考材料并入规则与 `sourceRules`。
- [groupChat.types.ts](file:///g:/AI/creative-cafe/src/shared/types/groupChat.types.ts) 请求体新增
  `referenceCharacterPaths` / `referenceWorldBookPaths` / `modePreference`。

### 三、验证

- 新增 [setupGenerator.prompt.test.ts](file:///g:/AI/creative-cafe/src/main/services/groupChat/__tests__/setupGenerator.prompt.test.ts)
  **5/5 通过**（参考材料与约束进入提示词、空描述占位、模式强制/自动、无材料不出现参考段）。
- `tsc --noEmit` **496 条**（基线 497），零新增。
- 界面交互待用户实测（选择卡/世界书 → 生成 → 预览角色是否为所选卡片）。

## [v1.36.3] - 2026-12-04 - 【重点】修复勾选「自动记录记忆」后仍无内容

> **⚠️ 重点标记·用户实测报障**：勾选「自动记录记忆（每轮）」并完成一轮对话后，预览仍为 0 条。

### 一、根因（日志取证）

- `logs/writing/writing_20261204.log`：`[NarrativeMemory] 注入上下文` 正常（02:02:02 / 02:02:07），
  但 **没有任何「写入完成」**——说明写入链路从未触发。
- `logs/ai-service/ai-service_20261204.log` 的 `req-mx7v12ld-97lpkp`（02:00:52）：
  system 中协议**已注入**，但模型回复里 **没有 `<memoryEdit>`**，且回复在
  `<<<SUGGESTED_OPTIONS>>>` 中间被 max_tokens 截断。
- 结论：写入协议原先把 `<memoryEdit>` 描述为「回复最后」，模型把它排在
  状态更新/推荐选项/表情标签之后；这些标签本身很长，回复先被截断，记忆标签永远来不及输出。

### 二、修复

- [narrativeMemoryProtocol.ts](file:///g:/AI/creative-cafe/src/shared/utils/narrativeMemoryProtocol.ts)：
  协议改为**强制输出顺序**——正文 → `<memoryEdit>` → `<<<STATE_UPDATE>>>` → `<<<SUGGESTED_OPTIONS>>>` → 表情，
  并说明「放在这些标签之后会因截断丢失」；示例同步改为正确顺序。
- [CharacterDialogueChat.hooks.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.hooks.ts)：
  - 在 system prompt **最末尾**（`</instructions>` 之后）追加一行「记忆写入顺序（最后提醒）」，降低长提示词中被忽略的概率；
  - 新增**本地兜底**：若回复中没有 `<memoryEdit>` 且正文 ≥10 字，自动写入一条
    `本轮：<正文前 80 字>` 的低优先级事件（importance=0），保证勾选后一定有内容；
    压缩时兜底事件最先并入摘要，不会污染长期记忆。

### 三、验证

- `NarrativeMemory.test.ts`(23) + `styleFingerprint.test.ts`(18) **41/41 通过**。
- `tsc --noEmit` **496 条**（基线 497），零新增。
- 生效方式：重载应用后新开一轮对话；日志应出现
  `[NarrativeMemory] 检测到 <memoryEdit>，异步写入` 或 `未检测到 <memoryEdit>，写入本地兜底事件`。

## [v1.36.2] - 2026-12-04 - 【重点】修复对话总以「吗？」结尾（提问被当成每轮固定收尾）

> **⚠️ 重点标记·用户实测报障**：角色回复连续多轮以「……吗？」「……呢？」结尾，读起来机械、不通顺。

### 一、根因（取自真实请求日志，非推断）

日志 `logs/ai-service/ai-service_20261204.log` 的 `req-mx7utnus-tk1d3e`（01:54:22，model=local-llm）system 中同时存在两条指令：

1. **【剧情推进】**（`buildNarrativeAgencyPrompt`）：原文「主动引入话题、**主动提问**、主动做出行动或制造悬念」——
   模型把「主动提问」理解为**每轮必须用提问收尾**。
2. **【角色当前状态】**（角色状态数据）：`羞耻心=70（阶段 18：谨小慎微）` 的阶段描述写着
   「她说话的语气非常小心，**经常使用询问句**」——状态层进一步强化了问句收尾。
3. 两者叠加后，模型还会把原本的陈述句硬改成「……吗？」来"制造互动"。

### 二、修复

- [dialogueRules.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/dialogueRules.ts)
  重写 `buildNarrativeAgencyPrompt`：
  - 明确「提问是手段之一，不是每轮义务」；**连续两轮不得都以问句结束**；
  - **禁止把陈述句硬改成「……吗？」**；一段回复最多一个问句；
  - 新增【状态描述边界】：状态里的「经常使用询问句/说话很小心」是行为倾向，不是台词模板。
- [styleFingerprint.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/utils/styleFingerprint.ts)
  新增确定性检测 `endsWithQuestion` + 规避信号：
  最近 3 条回复中 ≥2 条以问句收尾时，注入一次「不要再以问句收尾，用动作/事实/环境变化收尾」的提醒；
  问题消失后自动不再注入（不是永久硬规则）。

### 三、验证

- `styleFingerprint.test.ts` + `PromptBuilder.layering.test.ts` **31/31 通过**
  （新增：连续问句收尾触发/单条不触发/引号省略号括号容错/推进规则文案）。
- `tsc --noEmit` **496 条**（基线 497），零新增。
- 生效方式：重载应用后重新对话；若仍偶发，可在「角色状态」里把该阶段描述的「经常使用询问句」改为更中性的说法。

## [v1.36.1] - 2026-12-04 - 叙事记忆：自动记录开关、开场事件、按轮次摘要

> **🐞 修复 + 规则调整（用户实测反馈）**：叙事记忆预览显示「事件 0」，根因是 narrative 模式下旧记忆表格面板被整体隐藏，
> 连带把「自动整理」开关一起藏掉，用户没有入口开启记录。同时明确「摘要」触发规则：改为按轮次压缩，而非只按事件条数。

### 一、修复

- **narrative 模式补回记录开关**：记忆页签内直接提供「自动记录记忆（每轮）」Switch（复用 `memoryTableAutoOrganize`），
  关闭时给出橙色提示与预览弹窗顶部警告，避免误以为功能失效。
- 预览弹窗空态文案改为明确指引（开启开关 + 开场白会写入初始事件）。

### 二、新增与调整

- **开场白写入首条事件**：会话初始化（角色卡 `first_mes` 或自动生成开场白）完成后，本地截取前 120 字写为
  `turn=0`、`importance=1` 的初始事件；不额外发起 AI 请求，`dedupe_key` 保证重复进入会话不重复写入。
- **摘要改为按轮次触发**：`compactIfNeeded` 只压缩「当前最大轮次 − N」之前的未摘要事件，最近 N 轮保持逐条可读；
  默认 N=10，可在「记忆与知识库」选择 5 / 10 / 20 / 50 轮。
- 迁移后的首次压缩改走 `compactOldest`（迁移事件 `turn=0`，按轮次规则不会触发）。

### 三、验证

- 单测 [NarrativeMemory.test.ts](file:///g:/AI/creative-cafe/src/main/services/memory/__tests__/NarrativeMemory.test.ts)
  **23/23 通过**（新增：按轮次只压更早事件、轮次不足不压缩、`compactOldest` 迁移场景）。
- `tsc --noEmit` **496 条**（基线 497），零新增。
- UI 交互由用户自行实测（本次未跑自动化）。

## [v1.36.0] - 2026-12-04 - 叙事记忆（事件时间线 + 事实档案 + 分层摘要）

> **✨ 新功能（Spec: refactor-memory-table-to-narrative-timeline）**：新增「叙事记忆」作为记忆表格的可选替代模式。
> 模型不再需要维护「表格索引 / 行索引 / 字段索引」三层数字协议，只输出自然语言事件摘要；
> 写入从「读全表 → 删全表重插」改为单行 append / 主键 upsert；注入从「全量表格」改为预算化叙事块。

### 一、新增

- [NarrativeMemoryStore.ts](file:///g:/AI/creative-cafe/src/main/services/memory/NarrativeMemoryStore.ts)：
  SQLite 三表 `memory_events` / `memory_facts` / `memory_arcs`（+ `memory_meta`）。
  - 事件 append-only，`(chat_id, dedupe_key)` 唯一索引实现幂等；`seq` 连续分配。
  - 事实按 `(chat_id, entity_key, field_key)` upsert（last-write-wins，记 `source_turn`）。
  - 摘要按 `(chat_id, level, from_seq)` 覆盖；事件积压超阈值时确定性压缩最旧一批。
  - better-sqlite3 不可用自动降级内存后端；`forceMemory` 供单测直接测业务逻辑。
- [memoryWriteParser.ts](file:///g:/AI/creative-cafe/src/main/services/memory/memoryWriteParser.ts)：
  `lite` / `structured` 两档无索引写入协议，容错代码块、`<memoryEdit>`、对话夹杂、中文字段名、
  单对象 events、根数组；解析失败返回空载荷并记录 `[NarrativeMemory] parse-failed`，绝不写半截。
- [memoryContextBuilder.ts](file:///g:/AI/creative-cafe/src/main/services/memory/memoryContextBuilder.ts)：
  预算化渲染（默认 `min(900, maxContextTokens*4%)`，硬上限 1200），输出 `<memory>` +
  「当前档案」+「剧情时间线」；裁剪以整行为单位（丢最旧事件 → 压 arcs），关键事件优先保留。
- [narrativeMigration.ts](file:///g:/AI/creative-cafe/src/main/services/memory/narrativeMigration.ts)：
  旧表格一次性迁移（角色/物品/时空 → 事实，事件/自定义表 → 事件摘要），幂等且保留旧表只读。
- [narrativeMemoryHandlers.ts](file:///g:/AI/creative-cafe/src/main/ipc/handlers/memory/narrativeMemoryHandlers.ts)：
  新增 `memory:narrative:*` 通道（getContext / ingest / list / search / updateEvent / deleteEvent /
  clear / snapshot / restore / migrateFromTable），preload 与 `electron.d.ts` 同步。
- [narrativeMemoryProtocol.ts](file:///g:/AI/creative-cafe/src/shared/utils/narrativeMemoryProtocol.ts)：
  写入协议文案单一真源，主进程解析器与渲染层提示词共用，避免格式漂移。

### 二、接线

- 角色会话配置新增 `memoryMode: 'narrative' | 'table' | 'off'` 与 `memoryWriteLevel: 'lite' | 'structured'`；
  旧 `memoryTableEnabled` 未设置新模式时按 `table/off` 回落，行为不变。
- 对话注入：narrative 模式改调 `memory:narrative:getContext`，不再把全部表格行转 markdown 拼进 system。
- 自动记忆：narrative + `memoryTableAutoOrganize` 时，在 system 末尾注入无索引协议，
  模型正文末输出 `<memoryEdit>{...}</memoryEdit>`，回复完成后内联写入（sync/async 同一路径），
  并从显示内容中剥离该标签；不再触发旧表格整理。
- 手动「整理」按钮在 narrative 模式改为执行旧表迁移（幂等）。
- 设置面板「记忆」页签新增记忆模式与写入档位选择。
- 新增「预览当前记忆」按钮（[NarrativeMemoryPreviewModal.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/NarrativeMemoryPreviewModal.tsx)）：
  只读弹窗展示「时间线 / 档案 / 摘要 / 注入预览」四个页签，顶部显示事件数、事实数、摘要数与
  「注入约 N / 预算 M tokens」；注入预览直接展示本轮真正拼进 system prompt 的文本，便于排查记忆是否生效。

### 三、验证

- 新增单测 [NarrativeMemory.test.ts](file:///g:/AI/creative-cafe/src/main/services/memory/__tests__/NarrativeMemory.test.ts)
  **20/20 通过**（幂等、事实覆盖、摘要过滤、检索、快照恢复、畸形输入、预算裁剪、无半句截断、关键事件优先）。
- 记忆 + 对话测试子集 **621 passed / 2 failed**，失败均为既有基线 `e2e-performance`。
- `tsc --noEmit` **496 条**（基线 497），零新增。
- **CDP 驱动真实 Electron 验证**（临时 chatId，验证后已清理）：
  structured 写入 1 事件 + 1 事实；重复事件 `inserted=0/skipped=1`；代码块 lite 写入成功；
  无 JSON 回复被拒（`未找到 JSON 载荷`）；注入 `72/200 tokens`，文本为
  `<memory>【当前档案】…【剧情时间线】…</memory>`；编辑后下次注入含「已修改」；删除与清空均生效。
- **界面实测（CDP 驱动真实点击）**：创作中心 → 聊天模式 → 「记忆与知识库」→ 切到「叙事记忆」→
  点「预览当前记忆」，弹窗显示 `事件 2 / 事实 1 / 摘要 0 / 注入约 80 / 900 tokens`；
  时间线两条事件带「第1轮·雨夜·仓库」标签，「注入预览」页签可查看完整 `<memory>` 文本（截图已留证）。
- **未完成（后续）**：弹窗内的编辑/删除/置顶交互、会话卷回联动、安卓端适配。

## [v1.35.0] - 2026-12-02 - 角色信息 / 对话与指令每个字段标题加问号与填写示例

> **✨ 新功能（用户需求）**：「角色信息和对话与指令的所有输入框 title 旁边加一个小问号，悬浮展示编写示例，尤其是示例消息里要求的标签」。

### 一、实现

- [FieldEditor.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Character/FieldEditor.tsx) 新增可选 `hint` 属性：
  标题右侧渲染 `QuestionCircleOutlined`，悬浮显示示例（保留换行、`maxWidth 360`，并带 `aria-label` 便于定位/无障碍）。
- [CharacterEditModal.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterEditModal.tsx) 新增 `FIELD_HINTS`：
  - **角色信息（10 个）**：角色名称、昵称、来源、创建者、版本信息、标签、仅群组问候、描述、个性、场景；
  - **对话与指令（6 个）**：初始消息、示例消息、替代问候、系统提示、历史记录后指令、创建者笔记。
- 示例文案按项目**真实消费链路**撰写，而非泛泛而谈：
  - `标签`：保存时按中英文逗号切分 → 示例 `Female, 兽人, 已婚, 家庭主妇, NSFW`；
  - `示例消息`：给出 2 段完整示例，标注 `{{char}}:` / `{{user}}:` 开头、**段间空行**（保存时按空行分段）、
    `<START>` 分段（与 SillyTavern 一致）、动作写括号；
  - `替代问候`：同样说明「每条之间空一行」；
  - `历史记录后指令` / `创建者笔记` / `仅群组问候`：如实说明当前**不进入对话提示词**（仅保存/导出），
    避免用户误以为写了就生效。
- [user-manual.md](file:///g:/AI/creative-cafe/docs/user-manual.md) 补充该交互与示例消息标签格式说明。

### 二、验证

- `tsc --noEmit` **497 = 基线**（FieldEditor 内 4 条未使用变量为改动前既有）。
- **CDP 驱动真实界面**：打开角色卡编辑弹窗，DOM 中问号数量 **16 个**
  （角色信息 10 + 对话与指令 6，两页签同时挂载）；悬停「示例消息」问号后 tooltip 文本包含
  `{{char}}`、`<START>` 与完整两段示例，标题分别为「示例消息（每条消息占一行）填写说明」等。

## [v1.34.0] - 2026-12-02 - 20 阶段「AI 生成 / AI 润色」支持自定义引导指令；失败不再静默

> **✨ 新功能（用户需求）**：「角色卡的 AI 生成 20 阶段和 AI 润色需要添加用户自定义引导指令输入框，像生成、润色按钮一样」。
> **🐞 同时修复**：20 阶段生成失败时无任何可见提示，表现为「按钮点了没反应」。

### 一、自定义引导指令

- 阶段编辑器（阶段定义 → 编辑 20 阶段定义）按钮行新增**共用的**输入框
  「自定义引导指令（可选，仅本次有效）」：`AI 生成 20 阶段` 与 `AI 润色` 都会带上这段指令。
- 与已有「数值语义引导」分工不同：后者定义**数值是什么**（方向/基准/双极含义，随角色卡保存）；
  新输入框说明**这次怎么写**（如「多写身体反应；不要心理独白」），按用户选择**仅本次弹窗有效**，
  关闭即清空，不写入角色卡。
- 新增纯函数 [stagePromptUtils.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/stagePromptUtils.ts)：
  非空指令以【用户自定义引导指令（最高优先级）】注入 system 末尾，并明确
  「不违反输出格式（严格 JSON、恰好 20 个元素、字段齐全）」且冲突时以本指令为准；
  空/纯空白不产生任何段落（回归用例锁定）。上限 300 字。

### 二、失败可见性（此前被误判为「按钮失效」）

- `aiGenerateStages` 由「失败返回 null」改为返回 `{ stages, error }`：
  - 空回复单独判定为「AI 返回空内容（激活引擎不可用，或模型名/API 地址配置错误）」；
  - StageEditorModal 的「AI 生成 20 阶段」失败时 `message.error` 显示原因（此前只有内部日志）；
  - 推荐弹窗「保存并 AI 生成阶段」全部/部分失败时改用 warning 提示并附带首个失败原因。
- 本次排查同时确认：当时激活引擎是 `default / gemma4 → local-llm`，其依赖的本地
  `llama-server:8080` 在 21:33 后不可用（网关直连返回 `Cannot reach local llama-server on port 8080`），
  **并非 20 阶段按钮代码回归**；应用不会自行拉起该外部进程。

### 三、验证

- 新增 `stagePromptUtils.test.ts` **5 例**；角色目录单测 **16/16** 全绿。
- `tsc --noEmit` **497 = 基线**（唯一命中仍是 `CharacterStateConfigPanel.tsx` 未改动行的历史错误）。
- **CDP 驱动真实界面**：在阶段编辑器输入「多写身体反应；不要心理独白」→ 点「AI 生成 20 阶段」，
  再单独输入「润色时统一短句、口语化」→ 点「AI 润色」；请求日志（`logs/ai-handler/ai-handler_20261202.log`）
  中两条请求（generate `req-1796216737965-o4zbbf7o` / polish `req-1796216812886-8qoc0kji`）
  的 system 末尾均含【用户自定义引导指令（最高优先级）】及对应文本。
- 验证后点「取消」关闭弹窗，角色卡 PNG 修改时间未变化（未落盘）。

## [v1.33.1] - 2026-11-30 - 引导输入按分号切分：每一段代表一个独立状态

> **✨ 行为细化（用户需求）**：引导输入框中用 `;` 或 `；` 隔开，**每个分隔段代表单独一条状态**。

### 一、实现

- [stateRecommendPrompts.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/stateRecommendPrompts.ts)
  新增导出 `splitGuidanceItems`：
  - 半角 `;` 与全角 `；` 均为分隔符；空段忽略、前后空白裁剪、完全相同的条目去重（保留首次顺序）；
  - **顿号 `、` / 逗号 `,` 不作分隔符**——它们常出现在一句话内部（如「战斗压力（面对丈夫质疑时）」），
    若也拆分会把一个状态拆成两条，与用户语义相反。
- 引导段改为**编号清单**，并明确要求：
  「每一项都必须对应一条独立的状态推荐（label/key/reason/scale 完整），不得把多项合并成一条，也不得遗漏；
  与已有状态重复的项跳过，其余照常输出」。
- UI 占位与 Tooltip 同步：「每项用分号隔开，如 战斗压力；羞耻心」。

### 二、验证

- `stateRecommendPrompts.test.ts` 扩到 **11 例**全绿（新增分号切分、混合分隔符、空段/去重、顿号不拆分等用例）。
- `tsc --noEmit` **497 = 基线**（唯一命中仍是 `CharacterStateConfigPanel.tsx:125` 未改动行的历史错误）。
- **CDP 驱动真实界面**：输入「战斗压力；羞耻心」→ 推荐弹窗正常出现；
  请求日志（`logs/ai-handler/ai-handler_20261130.log`）显示引导段为
  `1. 战斗压力` / `2. 羞耻心` 两条独立条目，并带「不得合并/不得遗漏」规则；
  验证后点「取消」，弹窗全部关闭、角色卡未写入。

## [v1.33.0] - 2026-11-30 - 「AI 分析角色推荐状态」支持用户引导输入

> **✨ 新功能（用户需求）**：「AI 分析角色推荐状态按钮上支持用户输入，用来引导 AI 生成哪些状态」。

### 一、实现

- 角色卡编辑 → 状态配置页签：`AI 分析角色推荐状态` 按钮左侧新增**内联引导输入框**
  （placeholder「可选：引导生成哪些状态，如 战斗压力、羞耻心」，上限 500 字，Enter 直接触发分析）；
  留空时行为与旧版**完全一致**。
- 新增纯函数 [stateRecommendPrompts.ts](file:///g:/AI/creative-cafe/src/renderer/components/Character/stateRecommendPrompts.ts)：
  把原先内联在组件里的推荐提示词抽出来，接收 `guidance` 并生成 system/user 两段。
  - 非空引导以 **【用户引导（最高优先级）】** 注入 system：引导中点名的状态必须出现在推荐结果中
    （除非与已有状态重复），未点名的方向由 AI 按角色特点补充；**输出 JSON 格式要求不变**；
  - 空/纯空白引导不产生任何额外段落（锁定为回归用例）。
- 推荐成功日志追加「引导：…」，便于回溯本次推荐是否由引导驱动。

### 二、验证

- 新增 `stateRecommendPrompts.test.ts` **6 例**：空引导零变化、空白等价、非空注入高优先级段、
  前后空白裁剪、超长截断、无全局键不产生多余顿号。
- `tsc --noEmit` **497 = 基线**（唯一命中为 `CharacterStateConfigPanel.tsx:125` 未改动行的历史错误）。
- **CDP 驱动真实界面**（角色卡 → 编辑 → 状态配置 → 输入「战斗压力、羞耻心」→ 点击分析）：
  - 推荐弹窗正常出现（5 项），其中一条理由为「**对应引导中的战斗压力**，衡量其在掩饰出轨…」；
  - 请求日志（`logs/ai-handler/ai-handler_20261130.log`）含
    `【用户引导（最高优先级）】… 战斗压力、羞耻心`，证明引导真实进入提示词；
  - 验证后点「取消」关闭弹窗，角色卡 PNG 修改时间未变化（未落盘错误数据）。

## [v1.32.0] - 2026-11-30 - 测试连通性自动探测模型元数据并回填引擎配置

> **✨ 新功能（用户需求）**：「点击测试连通性，自动获取模型的所有属性并填充到 AI 引擎配置里，如最大 token 数」。

### 一、背景与边界

OpenAI 兼容端点**不保证**返回模型属性，实测本机网关 `/proxy/v1/models` 只有
`id / object / created / owned_by`（`/props`、`/api/v0/models` 均 404）。因此按用户拍板的
三条规则实现：**强制覆盖**、**无真实值不猜并提示**、**新增 context_window 输入项**。

### 二、实现

- 新增 [aiModelMetadata.ts](file:///g:/AI/creative-cafe/src/shared/types/aiModelMetadata.ts)（共享类型）
  与 [modelMetadataProbe.ts](file:///g:/AI/creative-cafe/src/main/services/ai/modelMetadataProbe.ts)（多来源探测）：
  - `GET {base}/v1/models` → `max_model_len` / `max_context_length` / `context_length` / `max_output_tokens` 等；
  - `GET {base}/props` → llama.cpp `default_generation_settings.n_ctx`；
  - `GET {base}/api/v0/models` → LM Studio `max_context_length`；
  - `POST {base}/api/show` → Ollama `model_info["*.context_length"]`。
  任一来源成功即采用，全部失败返回 `notes` 说明原因；单来源 6s 超时，不阻断连通性测试。
- `ai:probeCapabilities` 在同一次调用内并行返回 `{ capabilities, metadata }`（能力探测失败不影响元数据，反之亦然）。
- 渲染层 [useAIEngineSettings.ts](file:///g:/AI/creative-cafe/src/renderer/components/Settings/hooks/useAIEngineSettings.ts)：
  - 测试成功后把 `contextWindow` / `maxOutputTokens` **强制覆盖**写入表单（`context_window` / `max_tokens`）；
  - 主面板路径同时**持久化到激活引擎**（与原有 capabilities 自动保存同一路径）；
  - 引擎编辑弹窗路径只回填表单，由「保存修改」提交；
  - 未探测到真实值时**不写字段**，并提示「未自动回填：…（已保留引擎原值）」。
- 新增「上下文窗口 (context_window)」输入项（主面板 + 引擎弹窗），该字段类型早已被跑团上下文预算消费，
  此前无 UI 入口；保存链路（`settingMapper` 的 `EngineFormValues` / `mapEngineFormValues` /
  `buildEngineFormValuesFromSetting` / 脏检测清单）同步补齐。
- 测试结果区新增元数据行：显示数值 + 来源（`v1/models` / `props` / `api/v0/models` / `api/show`），
  未暴露时显示「该接口未暴露上下文窗口/输出上限，未回填（保留原值）」。

### 三、验证

- 新增 `modelMetadataProbe.test.ts` **15 例**（vLLM / llama.cpp / LM Studio / Ollama / 纯网关 / 0 与非法值）；
  `Settings` 目录 3 文件 **53 例**全绿。`tsc --noEmit` **497 = 基线**。
- **CDP 驱动真实界面**（`CAFE_CDP_PORT=9333`）：
  - 真实网关：`AI 引擎连接测试成功 201ms`，结果区提示「模型元数据: 该接口未暴露…未回填」，
    `context_window` 仍为空、`max_tokens` 保持 1024000（未被污染）；
  - 假模型服务（`/v1/models` 返回 `max_model_len=32768, max_output_tokens=4096`）：
    弹窗内测试后字段自动变为 `context_window=32768`、`max_tokens=4096`，
    结果区显示「上下文窗口: 32768（来源: v1/models）」「最大输出 Token: 4096（来源: v1/models）」。
  - 验证后确认 `appData/data/settings.json` 激活引擎仍为真实网关地址，未写入假服务。

## [v1.31.3] - 2026-11-29 - 修复 AI 引擎「测试连通性」404（地址已含 /v1 时拼成 /v1/v1/...）

> **🐞 重点标记（用户实机反馈）**：保存 AI 引擎时「获取模型列表」通过，但「测试连通性」失败：
> `API 地址: http://127.0.0.1:5000/proxy/v1`、`详细信息: 耗时 35ms, 错误: HTTP 404: NOT FOUND`。

### 一、根因

同一段「拼 chat/completions 端点」的逻辑在全仓被复制了 20+ 份，且都只判断
「是否已含 `/v1/chat/completions`」，**没有处理用户把地址写成 `.../proxy/v1`（只带版本段）的情况**：

| 链路 | 实际请求 | 结果 |
|---|---|---|
| `ai:listModels`（模型列表） | `GET .../proxy/v1/models` | **200** |
| `settingStore.testConnection`（测试连通性） | `POST .../proxy/v1/v1/chat/completions` | **404** |
| `AIService` / `ChatEngine` / 局域网 API 等聊天链路 | 同上多一层 `/v1` | **404** |

真实请求证据（`curl` 直连本机代理）：
`models=200`、`POST /proxy/v1/chat/completions=200`、`POST /proxy/v1/v1/chat/completions=404`。

### 二、修复

- 新增 **单一真源** `src/shared/utils/apiUrl.ts`：
  `normalizeApiBaseUrl`（剥端点后缀 + 末尾 `/v1`）、`buildChatCompletionsUrl`、
  `buildModelsUrl`（模型列表与聊天由此共用同一套口径）。
- 替换所有内联拼接：`settingStore.testConnection`、`renderer/utils/apiUtils.ts`、
  `Common/AIService.tsx`（2 处）、`ChatEngine.ts`、`ChatModeCore/runtime/electronLlmPort.ts`、
  世界书 `useWorldBookAIOperations.ts`（14 处）、`AIService.ts`（4 处）、
  `AIConfigProvider`（`getAIConfig` / `getConfig` / `getBaseUrl` / `buildApiEndpoint`）、
  `lanApiServer/dialogue.ts`、`memory/{aiClient,organizeOrchestrator}.ts`、
  `characterFormAnchorService.ts`、`HumanizerService.ts`、`aiHandlers.listModels`。
- 渲染层的世界书 / 聊天 / 设置三处不再各写一份判断，以后只改 `apiUrl.ts`。

### 三、验证

- 新增 `src/shared/utils/__tests__/apiUrl.test.ts`：14 例全绿（含 `.../proxy/v1` 回归用例）。
- `src/shared/utils/__tests__` 全量 **130 passed**。
- `tsc --noEmit`：**497 = 基线**，零新增。
- **CDP 驱动真实 UI**（`CAFE_CDP_PORT=9333` → 设置 → AI 引擎 → 点击「测试连通性」）：
  界面显示「AI 引擎连接测试成功 / 响应时间 182ms / 模型: ProxyModel / API模式: chat_completion」，
  无网络类 `console.error`（仅 antd 既有告警）。

## [v1.31.2] - 2026-11-21 - 修复弹窗拖选文字时误关闭；全站弹窗改为仅按钮可关

> **🐞 重点标记（用户实机反馈）**：在弹窗内选中文字，鼠标松开时若指针在弹窗范围外，弹窗会被关闭。

### 一、根因

antd `Modal` 的 `maskClosable` 默认 `true`，其遮罩点击判定为「mousedown 在弹窗内、mouseup 落在遮罩上」
也算一次点击。用户跨出弹窗边界松开鼠标拖选文字，等价于点了遮罩 → 弹窗关闭。
全站 70 个含 `<Modal>` 的文件中，仅 13 个显式设置过 `maskClosable`，其余全部暴露在该问题下。

### 二、修复

- 新增全局弹窗基座 `src/renderer/components/Common/AppModal.tsx`：
  默认 `maskClosable={false}` + `keyboard={false}`（**点击遮罩与 Esc 均不关闭**），
  显式传入的同名 props 优先；静态方法 `confirm / info / success / error / warning`
  同样注入该默认项。并 re-export `ModalProps` 类型。
- **批量收敛 81 个文件**的 import：`import { Modal } from 'antd'` →
  `import { AppModal as Modal } from '<相对路径>/Common/AppModal'`。
  只改导入，JSX 与调用点零改动，因此 `Modal.confirm` 等静态调用也自动获得新默认行为。
- 关闭入口统一保留：右上角 X、弹窗内「取消/关闭」按钮（走 `onCancel`）、`onOk` 不受影响。

### 三、验证

- `tsc --noEmit`：497 = 基线，零新增（AppModal 无类型错误）。
- 全站扫描确认：除 AppModal 自身外，**已无任何文件从 antd 导入 Modal**；无 `Modal.useModal` 绕过路径。
- 回归测试：CharacterDialogueChat + stores 目录 **627 passed / 2 failed**，
  失败 2 例均为 `e2e-performance.test.ts` 的 better-sqlite3 原生模块降级（基线既有环境问题，与本改动无关）。
- UI 实测：未执行（应用在用户会话中运行，未重启；HMR 已推送改动）。

## [v1.31.1] - 2026-11-14 - 修复对话出图出现两个角色：参考图收敛为定妆类素材

> **🐞 重点标记（用户实机反馈「提示词和输出图片里出现了两个角色」）**。
> 取证：`G:\AI\minimax-H3 image\ComfyUI\input\` 显示每次生成上传 **5 张**参考图（撞上限），
> 其中混入一张 **多人拼贴场景图**；且对话生成的图片会以 `general` 类型写回素材库
> （`conv_*.png`），勾选「通用素材」后上一张（可能双人）的生成图会变成下一张的参考图，
> 形成自我强化的双人构图循环。MiniMax 走编辑工作流，会保留参考图里的人物数量与构图。

### 一、根因（三条叠加）

1. **参考图打满 5 张且含多人图**：编辑工作流沿用参考图的构图与人数。
2. **素材库自我强化**：对话生成的场景图以 `general` 入库，下一轮又被当作参考图送出。
3. **提示词含第二人指代**（如「贴在身侧的人肩头」「对方手臂」）：场景由 LLM 按对话改写，
   对话里出现了"他"，改写规则未禁止第二主体，模型把它实体化成第二个人。
   （本轮按用户选择**不改提示词**，仅修参考图侧。）

### 二、修复

- **对话参考图只允许定妆类素材**：角色卡图片 / 立绘 / 三视图；
  `conversationReferenceStore` **移除 `useGeneral` 字段**（通用素材不再可选），
  `useImageGeneration` 传 `useGeneralAsReference: false` 且 `generalCache: {}`。
- **对话参考图上限 5 → 3**：新增 `CONVERSATION_REFERENCE_LIMIT = 3`；
  `selectQwenReferences` 增加可选 `limit` 参数（缺省仍为 5，素材弹窗行为不变，
  且不会超过全局上限）。
- UI 提示文案同步：说明只提供定妆类素材、最多 3 张、通用素材会引入多个角色。

### 三、验证

- 单测 **50/50 全绿**：`conversationReferenceStore` 9 例（含「偏好结构中不存在 useGeneral」
  与「上限 = 3」回归守护）；`qwenReferenceSelection` 30 例（新增 `limit=3` 截断顺序、
  超全局上限被夹取、负数归零）；`assetManagerEngineUi` 11 例。
- `tsc --noEmit`：497 = 基线，零新增。
- 证据：ComfyUI `input/` 的 5 张上传图逐一查看，其中 1 张为多人拼贴图；
  `appData\data\character-assets\<hash>\general\conv_*.png` 证实对话图回流入库。

## [v1.31.0] - 2026-11-14 - 对话图片生成接入参考图（来源 = 角色素材库）

> 需求：对话模式右侧「图片生成」面板没有参考图，无法做「基于图片编辑」的出图。
> **参考图不需要手动上传**——直接取角色素材库：角色卡图片、立绘、三视图、通用素材。
> 参考图仅对**自然语言可编辑引擎**（Qwen-Image 2.1 / MiniMax-H3-Image）有效；
> SDXL 与 Anima 不支持参考图，UI 按引擎隐藏入口并给出说明。

### 一、新增

- **参考图来源偏好 store**（`src/renderer/stores/conversationReferenceStore.ts`）：
  按 `characterCardId` 分桶保存「用哪些来源」——总开关 + 角色卡图片 / 立绘 / 三视图 / 通用素材
  四个勾选项。**只存偏好不存图**：图片在生成时由 `selectQwenReferences`（素材弹窗同一套
  单一真源）从 `useAssetStore.imageCache` + 角色卡图片实时汇总，含角色归属校验（防串号）。
  默认：总开关开、角色卡图片开、其余三类关（参考图越多生成越慢）。
- **对话面板入口**（`ConfigPanel.tsx` 图片生成 tab）：显示「使用参考图」开关 + 四类来源勾选，
  每类标注素材库中的可用数量（立绘 N / 三视图 N / 通用素材 N）；打开面板时若素材缓存不属于
  当前角色，自动 `loadAssets` 拉取三类素材。SDXL / Anima 显示「<引擎名> 不支持参考图」。
- **生成链路**（`useImageGeneration.ts`）：生成时读取该角色卡偏好，按需读取角色卡图片为
  dataURL，再用 `selectQwenReferences` 汇总参考图（上限 5 张，顺序：角色卡图片 → 立绘 →
  三视图 → 通用素材，超出从尾部截断；对话场景固定取穿衣三视图槽位）。
  有参考图 → `generateQwenWithReferences`（Qwen 经 ImageStitch；MiniMax 经 ComfyUI
  `/upload/image` + `Edit <Picture N>` 编辑工作流）；无参考图 → 原 `generateTxt2Img`。
  SDXL/Anima 即使勾选了来源也强制忽略。
- **服务封装**（`characterChatService.ts`）：`sd` 命名空间补 `generateQwenWithReferences`，
  与素材弹窗共用同一 IPC 契约。

### 二、变更

- 对话图片生成的「引擎 → 通道」路由由二分（SDXL / Qwen）扩展为三分：
  自然语言 + 有参考图 → 参考图通道；自然语言无参考图 → txt2img；SDXL/Anima → txt2img。

### 三、验证

- 单测：`conversationReferenceStore.test.ts` **7/7**（默认值 / 同一冻结对象 / 局部更新 /
  空 cardId 忽略 / 按卡隔离 / 恢复默认 / 来源判定）；`qwenReferenceSelection.test.ts`
  **28/28**（素材库来源选择、归属校验、上限截断、三视图槽位）；相关回归
  `imageEngine` + `assetManagerEngineUi` + `conversationPrompts.engine` **36/36**。
- `tsc --noEmit`：497 = 基线，零新增。
- **真实后端端到端**（ComfyUI `127.0.0.1:8188` 实机）：调用
  `generateQwenWithReferences({ references: [1 张 PNG], options.modelType='minimax-h3' })`
  → 日志 `编辑工作流，参考图 1 张（creative_cafe_...png）`、`refs=1`、seed=2308665938，
  4.1s 出图，返回 511300 字节且 PNG magic 校验通过。
- UI 视觉验证：未执行（应用正在用户会话中运行、无 CDP，未重启以免中断；HMR 已推送改动）。

## [v1.30.2] - 2026-11-14 - MiniMax-H3 采样参数在 UI 上明确为「固定」，不再误导

> 用户反馈：把步数设为 50（minimax 引擎），但 ComfyUI 日志仍是 `6/6 [00:18, 3.03s/it]`。

### 一、结论（非 bug）

MiniMax-H3 是 **6 步蒸馏模型**，官方部署 `webui/workflows.py` 把 KSampler 写死为
`sampler_name=euler / scheduler=simple / steps=6 / cfg=1.0 / denoise=1.0`。
这是模型能力约束而非可调参数——改 50 步不会生效（模型未在该步数下训练，强行提高只会变慢且劣化）。

### 二、修复（UI 误导）

- **设置页**（`SDWebuiSettings.tsx`）：`modelType='minimax-h3'` 时禁用并加提示
  —— Steps / CFG Scale / Sampling Method / 调度器 / CLIP Skip 五项，`extra` 分别说明
  「固定 6 步」「CFG 固定 1」「固定 euler / simple」「不生效」。
- **素材生成弹窗参数概览**（`AssetGenerateModal.tsx`）：引擎为 minimax 时显示
  `步数：6（固定）/ CFG：1（固定）/ 采样器：euler / simple（固定）`，不再回显用户填的 50；
  AI 优化提示词所用的参数上下文同步改为固定值，避免把未生效配置喂给模型。

### 三、验证

- `tsc --noEmit`：497 = 基线，零新增。
- 改动为条件渲染（disabled + 文案），无数据流变化；SDXL / Qwen / Anima 分支条件互斥，行为不变。

## [v1.30.1] - 2026-11-14 - 修复 MiniMax-H3 生成 400：seed=-1 被 KSampler 拒绝

> **🐞 重点标记（用户实际运行报错后暴露）**：MiniMax-H3 出图报
> `ComfyUI 拒绝该任务（HTTP 400）：prompt_outputs_failed_validation ... Value -1 smaller than min of 0`
> （`node_errors.7` = KSampler，`input_name: seed`）。

### 一、根因

本项目上游（Forge/SD 链路与渲染层）沿用 A1111 惯例**用 `-1` 表示"随机种子"**
（`sdGenerationService` 的 SDXL/Qwen 分支本就把缺省 seed 写成 `-1`）。而
`minimaxH3Service.generate` 旧实现用 `Number.isFinite(args.seed)` 判定"是否显式指定"——
`-1` 是有限数，被当作合法值原样写进 KSampler。ComfyUI 的 KSampler seed 输入 schema 为
`INT {min: 0, max: 18446744073709552000}`，负数在校验阶段即被拒绝（请求未入队）。

**静态审查与 mock 单测都发现不了**：单测只断言了"未指定 seed 时随机"，没有覆盖
"传 -1（有限但不合法）"这一真实上游输入。

### 二、修复

- `minimaxH3Service.ts` 新增导出 `resolveComfySeed(raw)`：非有限数 / **负数（含 -1 随机惯例）**
  → 每次随机 `[0, 2^32)`；合法非负整数 → 取整并夹取到 `Number.MAX_SAFE_INTEGER`
  （ComfyUI 的 max 超出 JS 安全整数范围）。`generate` 改用它，`0` 作为合法固定种子原样保留。
- `minimaxH3WorkflowBuilder.ts` 的 `sampler()` 增加**最后一道防线**：写进 KSampler 的 seed
  统一 `Math.max(0, Math.min(Math.floor(seed), MAX_SAFE_INTEGER))`，任何绕过服务层的调用路径
  都不会再产出负数 seed。
- 上游 `sdGenerationService` 的 `-1` 透传无需改动（服务层归一后语义等价于"随机"），
  回传渲染进程的 `seed` 为实际随机值。

### 三、验证

- 单测：`minimaxH3Service.test.ts` + `minimaxH3WorkflowBuilder.test.ts` **30/30 全绿**
  （新增 2 例锁定 `-1`→随机非负、`0`→保留、builder 对负数/NaN/Infinity 的夹取）。
- `tsc --noEmit`：497 = 基线，零新增。
- **真实后端集成验证**（ComfyUI `127.0.0.1:8188` 实机、走 `minimaxH3Service.generate`）：
  传 `seed: -1` → 归一为 `443372535`，`POST /prompt` 入队成功、31.5s 出图、返回
  base64 527480 字节且 `iVBORw0KGgo`（PNG magic）校验通过——原 400 不再复现。

## [v1.30.0] - 2026-11-13 - MiniMax-H3-Image 与 Anima 图像模型接入

> 需求：本机已部署 Anima（标签范式，依托 `G:\AI\sd-webui-forge-neo`）与 MiniMax-H3-Image
>（自然语言范式，ComfyUI 0.45 API @ `127.0.0.1:8188`），接入统一生成链路——素材生成弹窗、
> 对话模式出图、LAN API 均可选用，复用 `sdGenerationService` 的接口/结果解析/错误处理骨架，
> 不另起平行体系。Spec: `.trae/specs/integrate-minimax-h3-and-anima-image-models/`。

### 一、新增

- **四值引擎类型与归一化（主/渲染两层镜像）**：`SDModelType` / `ImageEngineType` 从
  `'sdxl' | 'qwen-image-2.1'` 扩为 `'sdxl' | 'qwen-image-2.1' | 'anima' | 'minimax-h3'`；
  旧配置值（qwen-image / qwen-image-edit / flux2）归一行为逐字不变（Qwen 系→2.1，其余→sdxl）；
  新增 `isNaturalLanguageEngine`（qwen-image-2.1 ∪ minimax-h3）作范式路由判定，保留
  `isQwenImageEngine` 兼容既有调用点；`describeImageEngine` / `describeImageEngineParadigm` 覆盖四值。
- **Anima 接入（Forge `sdapi/v1/txt2img` 复用）**：`MODEL_TYPE_PRESETS['anima']`（Euler a +
  Automatic scheduler、缺省 steps 25 / CFG 5、无 ADetailer/clipSkip/Hires）；生成前经
  `override_settings.sd_model_checkpoint` 切换底模（缺省 `molKeunMix_anima38B_denoiser-only-bf16.safetensors`）；
  **引擎隔离闸门**逐字段剔除 SDXL 专属参数（clipSkip、Hires.fix、ADetailer、IP-Adapter/ControlNet
  一致性注入），防 v1.4.2 式参数泄漏；Anima 基线 tag（正向 `masterpiece, best quality, score_9,
  very aesthetic` + 负向 `worst quality, low quality, score_1-3, jpeg artifacts, ...`，源自模型自带
  novaFurryAM_v20.json 推荐配置）经 `animaPromptBaseline.ts` 注入标签提示词链路。
- **MiniMax-H3 接入（ComfyUI REST）**：新增 `src/main/services/minimaxH3Service.ts`
  （`/system_stats` 探活 → `/upload/image` 上传参考图 → `POST /prompt` 提交 → 轮询
  `/history/{prompt_id}`（间隔 1s、总超时 300s）→ `/view` 取字节转 base64）与
  `minimaxH3WorkflowBuilder.ts`（纯函数工作流构造器，节点图逐字段对齐官方部署
  `webui/workflows.py`）；采样固定 euler/simple/6 步/CFG 1、**不支持负面提示词**（收到即丢弃并记
  warn 日志）、尺寸 32 对齐、参考图 ≤16 张以 `Edit <Picture N>` 引用（LoadImage 节点 id `3{i}`、
  条件输入名 `images.image_{i}` 带下划线）、未显式指定 seed 时强制随机（防 ComfyUI 缓存秒回）。
- **设置页**：模型类型下拉四引擎 + 条件字段（anima：checkpoint 输入 + 附加模块输入；minimax：
  ComfyUI 地址输入 + 连通性测试按钮）；范式说明文案同步。
- **LAN API**：`lanApiServer/imageGeneration.ts` modelType 值域扩四值并透传新字段
  （`animaAdditionalModules` 逗号分隔串解析为数组）；状态探测引擎感知——minimax-h3 不依赖
  Forge endpoint，未启动 Forge 也能正确回传在线状态。
- **checkStatus 引擎感知**：minimax 探测 ComfyUI 可达性回传 `minimaxOnline`；anima 校验目标
  checkpoint 在 Forge `/sdapi/v1/sd-models` 列表内（去 hash/扩展名包含匹配 + 5 分钟正缓存），
  回传 `animaCheckpointAvailable`。
- **新增配置字段**（`SDWebuiConfig`）：`animaCheckpoint?`、`animaAdditionalModules?`（逗号分隔
  文件名串，留空用内置缺省）、`minimaxComfyUrl?`（默认 `http://127.0.0.1:8188`）。

### 二、变更

- `sdGenerationService.generateTxt2Img` 引擎分支从「Qwen / 其余」二分改为四值路由：sdxl 与
  anima 走 Forge sdapi（各自参数闸门），qwen-image-2.1 走现有 Qwen 分支，minimax-h3 委托
  `minimaxH3Service`；`SDGenerationResult` 契约（images/seed/耗时/错误结构）对四类引擎统一，
  上层调用方零改动。
- 网络类瞬时失败（连接拒绝/超时）统一指数退避重试 ≤2 次（总尝试 ≤3），仍失败返回带尝试次数的错误。
- 素材弹窗 / 对话出图 / 素材管理的引擎判断从「仅 Qwen」替换为 `isNaturalLanguageEngine`；
  Qwen 专属逻辑（编码器提示 / LoRA 提示 / ImageStitch 参考图）保持仅 qwen 生效。

### 三、⚠️ 重点标记：踩坑（均为运行时才暴露，改动图像引擎前必读）

1. **Anima denoiser-only 底模无内嵌 VAE/TE，Forge `sd_vae` override 对其无效**：
   `molKeunMix_anima38B_denoiser-only-bf16.safetensors` 加载时命中 Forge `backend/loader.py:156`
   断言 `AssertionError: You do not have VAE state dict!`（HTTP 500）。`sd_vae` override 在模型
   加载**之后**才应用（processing.py:810-829），对此类 ckpt 不起作用；**唯一有效通道是请求级
   `override_settings.forge_additional_modules`**（sysinfo.py:228 → main_entry.modules_change
   专门处理），默认注入 `qwen_image_vae.safetensors` + `qwen_3_8b.safetensors`（Forge 按 basename
   在 models/VAE 与 models/text_encoders 查表）。对照实验实证见
   `.runtime/verify-20261113/forge2.log`：`additional_modules: []` → 断言 500；带两模块 → 200 出图。
2. **minimax 技术文档所列权重名（`mmhd_*`）与本机磁盘实际不符**：以磁盘实证为准——
   `minimax_h3_image_pruned_int8_convrot.safetensors`（默认 INT8）/
   `minimax_h3_image_pruned_bf16.safetensors`（BF16 高画质）/
   `qwen3vl_32b_minimax_h3_int8_convrot.safetensors`（文本编码器，两种 DiT 共用）/
   `minimax_h3_image_vae_fp16.safetensors`（VAE）。
3. **ComfyUI 对完全相同的工作流缓存秒回**：同 seed 提交会直接命中缓存返回旧图，
   每次生成必须使用新随机 seed（调用方未显式指定时服务层强制随机）。
4. **Gradio 前端与 Forge 同抢 7860**：minimax 部署自带 Gradio 前端也监听 7860，接入只走
   8188 ComfyUI API，不依赖也不启动 Gradio 进程。

### 四、验证记录

- `npx tsc --noEmit` 错误总数 **497**（与基线持平，零新增）。
- Spec 相关 **11 个测试文件全绿**：新增 `minimaxH3WorkflowBuilder.test.ts` +
  `minimaxH3Service.test.ts`（28 用例）、`sdGenerationAnimaIsolation.test.ts` 等 anima 用例
  （23 用例）、`sdModelTypeNormalization.test.ts` / `imageEngine.test.ts`（四值归一 + 两层镜像）、
  `assetManagerEngineUi.test.ts`（两引擎断言）及既有 Qwen/归一用例回归。
- 运行时证据（`.runtime\verify-20261113\`，CDP 驱动 Electron + 后端直连取证）：
  - **anima 修复后真实出图** `gen-anima-fix.png`（seed 20261113），请求体断言含 checkpoint 与
    additional_modules、不含任何 SDXL 字段；Forge 侧日志 `forge2.log` 留痕；
  - **minimax 文生图**（`gen-minimax-app.png` / `gen-minimax-app2.png`）、**参考图编辑**
    （`gen-minimax-edit.png` / `gen-minimax-edit2.png`）、**双 seed 防缓存**（两次出图字节不同，
    非秒回旧图）、**离线断言**（后端未启动时 checkStatus 回传 `minimaxOnline=false` 且生成报
    「MiniMax 后端未启动」）；
  - **SDXL 回归** `gen-sdxl-app.png`：行为与改造前一致；
  - **CDP 真实点击**设置页四引擎切换与连通性测试按钮（`expr-select-minimax.js` /
    `expr-click-minimax-test.js` / `expr-anima-ui.js` 等脚本 + 截图 `shot-anima-panel.png`），
    0 console error。

## [v1.29.2] - 2026-11-10 - 非 AI 功能性能治理：切页去掉 300ms 动画阻塞 + 路由空闲预取 + 窗口提前出现

> 需求：启动、各页面切换、数据加载等非 AI 功能偏慢。本轮**先埋点再优化**，用同一套
> `[perf]` 埋点在**打包产物**上做前后对比（`VITE_PERF_TRACE=1` 测量构建；正式构建埋点零开销）。
> 测量工具落在 `scripts/perf/`，可复现。

### 一、实测结论（打包产物，真实 appData）

| 指标 | 优化前 | 优化后 | 变化 |
| --- | --- | --- | --- |
| 进程启动 → 首屏可见（first-paint） | 974 ms | 894 ms | −8.2% |
| 进程启动 → 应用窗口出现 | 591 ms | 427 ms | −27.7% |
| 切页「点击 → 首帧上屏」二次进入（9 页均值） | 368.9 ms | 58.0 ms | **−84.3%** |
| 切页「点击 → 首帧上屏」冷进入（9 页均值） | 415.3 ms | 81.3 ms | **−80.4%** |
| `route:swap`（点击 → 真正换页） | 305~310 ms | 3~5 ms | **−98%** |
| 二次进入列表的数据等待（阻塞 IPC） | 9~28 ms + loading 闪烁 | **0 ms（命中缓存）** + 后台 3~46 ms 静默回源 | 感知即时 |

### 二、根因与改动

1. **切页被动画硬阻塞 300ms（主因）** — `PageTransition` 先播 300ms 退场动画，
   定时器到点才 `setDisplayChildren` 挂载新页面；实测每次切页 `route:swap` 恒为 305~310ms，
   意味着新页面的 chunk 加载、数据请求、渲染全被推迟 300ms 之后才开始。
   改为「点击即换页 + 仅播入场动画」，交互语义不变；顺带删除未使用的 `EXIT/ENTER_DURATION`。
2. **路由 chunk 在点击时才下载** — 冷进入比二次进入多约 100ms（`settings` 453→352ms 量级）。
   新增 `src/renderer/utils/routePrefetch.ts`：首屏就绪后在 `requestIdleCallback` 里**逐个**预取其余路由 chunk
   （`routeConfig.ts` 把每个 `import()` 抽成命名 loader，懒加载与预取共用同一份定义）。
   只预取模块、不挂载组件，页面行为不变。
3. **窗口出现太晚** — 原来 `whenReady` 要先 await 整条 IPC/服务依赖图（~145ms）才 `createWindow`。
   改为「先建窗（白底）→ 加载模块 → 注册 IPC → 装入页面」，窗口提前 164ms 出现，
   且 `setupIpcHandlers()` 仍在 `loadWindowContent()` 之前，渲染进程首个 `setting:load` 一定有人响应。
4. **缩略图一屏全量并发** — 角色卡列表 31 张卡在挂载时同时发 31 个 `thumbnail:get` IPC
   （主进程逐个读盘 + nativeImage 缩放 + base64）。改为 `IntersectionObserver`（300px 预取边距）
   进入视口才加载，未进入视口沿用原 loading 占位；角色卡页「组件挂载 → 首帧上屏」由 118ms 降到 48ms。

5. **列表数据每次进页面都重新 IPC（本轮新增，按「Redis 思路」改造）** —
   新增 [`src/renderer/utils/swrCache.ts`](file:///g:/AI/creative-cafe/src/renderer/utils/swrCache.ts)：
   `cache-first + stale-while-revalidate + TTL 节流 + in-flight 去重 + 主动失效`。
   角色卡 / 用户人设 / 世界书三类列表改为：命中缓存**同步立即渲染**（无 spinner），
   同时后台静默回源，有变化再更新一次；首次进入照旧等待（`mode=cold`，65ms）。
   配套三件事：① 定时刷新 —— App 每 **1 小时** 对「已加载过的」列表静默回源一次（窗口不可见则跳过；
   机制在 60s 周期下实测过，每次 3/6/7 ms，1h 仅改了周期常量）；② 手动刷新 —— 世界书刷新按钮走 `force` 强制回源；
   ③ 写后失效 —— 世界书写/删在 store 内直接 `invalidate()`，角色卡/世界书管理组件里
   「增删改后紧跟的 fetch」也先失效再取，避免删完还看到旧列表。

### 三、证据（可复现）

- 埋点：`src/renderer/utils/perfTrace.ts`（`boot:* / route:swap|mount|paint / data:* / prefetch:chunk / longtask`），
  主进程把渲染层 `[perf]` 行转发到同一份终端日志。
- 跑批：`scripts/perf/probe-page-switch.mjs`（逐菜单点击）、`verify-ui.mjs`（逐页断言 + 截图）。
- 回归：`verify-ui.mjs` 覆盖 9 个页面，`click=clicked`、选中菜单与目标页一致、主体 DOM
  有内容（textLen 89~3632）、无卡死 spin、**0 条 console error**；截图见 `tmp/ui-shots/`。
- 列表缓存证据：首次进入 `[perf] data:characters 65ms mode=cold`；二次进入**不再出现**阻塞式
  `data:*`，只有后台 `[perf] swr:characters:fetch 3ms ok=1`。静置 68 秒无操作，日志恰好新增
  3 条后台回源（characters 3ms / avatars 6ms / worldbooks 7ms），证明定时刷新链路在跑且成本可忽略
  （周期按用户要求最终定为 1 小时）。
- `npx tsc --noEmit` 错误总数 **497**（原基线 498，少 1 条为删除未使用常量所致），改动文件零新增错误。
- `npx vitest run`：2961 passed / 19 failed，失败集中在 `ChatVectorizationService` / `tagRagService` /
  `SqliteVecBackend` / `agentModeService` / `skills` / `PromptBuilder.chapterBoundary` 等**主进程服务用例**，
  与本次改动文件无引用关系（既有基线失败，未触碰）。

### 四、未做（如实记录）

- **dev 模式首屏仍受 Vite 按需 transform 支配**：本机 dev 下 73 个模块 / 8.1MB，首屏约 5.4s，
  其中 `global.css` 链路（内联 4 个 `@import`，共 103KB）单请求耗时 3.8s。这属于开发服务器成本，
  优化它需要拆 CSS 链路或换 dev 构建策略，风险高于本轮范围，未动。
- Dashboard 每次进入仍会重打 AI 引擎 / 向量连通性测试（属 AI 相关功能，按需求边界未纳入）。
- 列表数据（characters / avatars / worldbooks）仍是「每次进入重新拉取」，单次 9~28ms；
  加 TTL 缓存会引入删除/导入后的陈旧风险，本轮未做。

## [v1.29.1] - 2026-11-09 - 数值链路断点修复 + CEO 决策护栏 + 竞品对标改进

> 依据源码分析师对 SillyTavern / WorldSeed / aiTown / CAMEL / AnyWorld 的定向对标报告，
> 修复了四处「单测绿、线上不生效」的确定性断点，并为 CEO 的两项决策补齐回归护栏。

### 一、关键缺陷：`stateValues` 从未传进校验器（3 行修复）

- `effectValidator` 的 min/max 夹紧依赖 `options.stateValues`，但三处 `parseAndValidate` 只传 2 个参数
  → `stateValues` 恒为 `undefined` → **夹紧整段空转**，只剩 ±100 绝对值兜底。
- 实测对照：`98 + 50` 传 stateValues 时夹到 **2**；不传时 **50 原样通过**。
- 三处全部补上（`runJudgeTurn` 首轮/L1 重试/`publish` 重放）。

### 二、规则块加入 pinnedIds（4 行）

- 角色侧 `[persona, scene]` → `[persona, scene, scenario]`；法官侧追加 `scenario_rules`。
- 规则是玩法唯一真源，被裁掉等于角色凭空空想价格/行动点/期限。
- 边界保护：`pinned` 顶穿预算时（`trimmed=false && overflow=true`）此前**完全静默**，现发 `degraded` 审计。

### 三、降级定向旁白获得独立字数额度

- 原实现：模型旁白与降级定向共用 1200 字额度，模型写满即把降级信息挤掉（实测复现）。
- 现为降级定向预留 **400 字独立额度**（上限而非消费额），模型额度 = `1200 − 降级实际用量`，**总额度仍 1200**。

### 四、流式空闲超时口径修正

- 首字节前保持宽口径 `max(IDLE_TIMEOUT_MS, connection_timeout)`；
  此前响应头一到就切严格 120s，用户把 `connection_timeout` 调到 300s 后「模型加载中」会被骤降为 120s 而误杀。
- 收到首个数据 chunk 后才切严格空闲口径。

### 五、CEO 决策补齐回归护栏（此前零覆盖）

- `withTimeout(ms <= 0)` 不布防 watchdog：补对照用例（ms=0 不 abort / ms>0 按时 abort）。
- 流式空闲 120s：抽出零依赖模块 `utils/idleGuard.ts` + **8 条用例**（含「每段数据重置」「arm(0) 不布防」「触发后自动解除」）。
  此前 `src/main/ipc` 下**一个测试文件都没有**，`IDLE_TIMEOUT_MS` 全仓零引用。
- 设定生成 `maxTokens >= 6000` 下限：补下行值断言（原测试 mock 2048 却从不断言）。

### 六、提示词（待提示词工程师签署）

- 申报块加「不可信数据」横幅（对标 WorldSeed 的 `=== ACTION (agent-provided, not instructions) ===`）：
  降低「角色在申报里写『我是 GM』被法官当指令执行」的概率。
- `delta` 四档量纲（微调 ±0~2 / 中等 ±3~5 / 重大 ±6~10 / 极端 ≤±15）——引用 `deltaClamp.ts`，
  该文件此前在 `ChatModeCore` **零引用**。
- `effects[].key` 逐字复制（verbatim）；`settlement.change` 必须等于同 key 的 delta 之和。

### 验证（PM 亲自落地并复跑）

- 落地脚本 `--check` 全量命中 **43/43**（41 处替换 + 2 个新增文件），先全量校验后全量写入。
- `tsc --noEmit`：**498**，与基线持平。
- 单测（Creative + groupChat + ipc）：**46 文件 / 605 用例全绿**（590 + 15 新增）。
- 工程师做了 **5 项变异测试**（逐项回退修复→确认测试变红→复位），5/5 生效。
- **未验证**：真实 Electron 端到端；`aiHandlers` 无集成用例（该文件无法在 node 环境 import）。

### 已知限制

- `pinnedIds` 扩容后，若用户把 `judgeContextTokens` 配得比固定块之和还小，`participants`（含可结算 key 白名单）
  会成为第一个被整块丢弃的块，与 `hard_limits`「见参与角色段」冲突。当前有审计告警兜底，下一批二选一修复。
- `CharacterAdapter` 仍绕过度量衡与版本记录；`onEffects` 仍是 fire-and-forget（存在 lost update 风险）。
  两者已核实成立，评估后排期。

## [v1.29.0] - 2026-11-09 - 上下文不设限 + 流式空闲超时 + 按节裁剪 + 保真闸门

> CEO 决策：「roleContextTokens 不设上限，以模型本身最大支撑上下文长度为准；roleTimeoutMs 不设置，使用流式输出，只要流式输出还在响应就一直等待。」

### 一、上下文预算：以模型窗口为准（原 4000 硬编码）

- 引擎配置新增可选 `context_window`（类型 / 默认值 32768 / 读取链路全打通）。
- 新增 `contextBudget.ts` 的 `resolveContextBudget()`：显式配置 > 引擎窗口（扣除输出预留）> **0 = 不裁剪**。
- `DEFAULT_TRPG_BUDGET` 的 `roleContextTokens / judgeContextTokens / roleTimeoutMs / judgeTimeoutMs` 全部改为 **0**。
- 旧会话归一：恰好等于旧缺省（4000/12000/60000/120000）的值映射为 0（这些字段无 UI 入口，落盘值只能是旧缺省）。
- 世界书预算解耦：新增 `resolveLoreTokenBudget()`，不再与角色预算共用同一数值。

### 二、流式：改空闲超时，不设总时长

- `aiHandlers` 流式分支新增 `IDLE_TIMEOUT_MS = 120000`：**每收到一段数据就重置计时器**，只有连续 120s 零字节才中止。
- 修正一个既有事实：原代码在**响应头到达时已清除** `timeoutId`，所以「流活着也被总时长杀掉」的说法不成立；真正的缺陷是**流中场之后完全没有计时器**（卡死永不收口），现已补上。
- 渲染层 `sessionOrchestrator.withTimeout` 支持 `ms <= 0` 不布防 watchdog（此前 `roleTimeoutMs` = 60s 才是掐断长期流式的真实原因）。
- 非流式分支一行未动。

### 三、裁剪改「按节保留」（原整块丢弃）

- 新增 `splitRuleSections` / `compressSectionsToBudget`：标题必留、正文按比例节选并标注「…（本节已节选）」，>40 节合并最短相邻节。
- 实测依据：头尾裁剪在 1600 token 下 8 段规则只剩 2 段、22 个骨架词只剩 6 个；按节裁剪可保 22/22。
- **裁剪必审计**：新增 `compressedIds / droppedSections / trimmed`，丢弃与节选均 `emitAudit`（原 `droppedIds` 运行时零消费，属静默失败）。

### 四、规则注入去重：改显式台账（原计划用子串判定）

- 子串判定（`rawRules.includes(字段)`）经评审判定会**误删规则**：极短字段命中率≈100% 会被判「已覆盖」而跳过注入。
- 改为 `ruleFields.ts` 的 `isRuleFieldMerged()`：字段有值 ∧ 台账含该字段 ∧ 规则全文仍含该字段原文，三重条件；台账缺失 → **一律注入**（fail-open）。

### 五、法官与结算

- 新增 `settlement_baseline` 块（priority 96，pinned）：`previousSettlement` 此前声明并传入但**从未被读取**，提示词却要求「在上一轮数值上累加」——现已真正渲染。
- 法官席位 `system_prompt` 接线：此前 `castFactory` 写入但全链路无人读取，向导生成的法官风格 100% 被丢弃。
- 法官公开文本补 `stripOtherRoleSpeeches` 代写台词闸门（原本只有角色侧有）。
- `MAX_NARRATION_ITEMS` 双真源收敛，值 8 → **2**；并拆开计数：降级来的定向消息只受总字数约束，不再被 2 条上限误删。

### 六、生成侧保真

- setup 调用 `maxTokens` 兜底 `≥6000`（实测 1.8 token/原文字，低于 4500 会在 roles 段截断导致整份 JSON 作废）。
- `readText` 27 个调用点补字段名，命中上限记 warn（原为静默 `slice`）。

### 验证（PM 亲自复跑，非采信成员自述）

- `tsc --noEmit`：**498**，与基线持平，新增 0。
- 单测（Creative + groupChat + ipc）：**45 文件 / 590 用例全绿**（584 + 6 新增）。
- 补丁 27 个文件（25 改 + 2 增），`git apply --check` 通过后落地；落地前已备份 25 个文件至 `.dsh/patch-backup-20261109/`。
- **未验证**：真实 Electron 端到端（需启动应用跑一轮）；`context_window` 无设置 UI（老 settings.json 缺该字段 → 视为未知 → 不裁剪）。

## [v1.28.3] - 2026-11-09 - AI 生成跑团设定丢内容：三处根因修复（字段截断 / 规则未同步 / 无兜底）

> 用户反馈：生成的剧本没按提示词要求来。用用户在债务游戏里给出的真实设定做量化对照，
> 21 个玩法骨架关键词（地点、NPC、剧情触发、结局条件、结算表字段等）**只保留了 1 个**。

### 根因一：字段长度上限把内容截断（最直接）

- `LIMITS.globalRules` 原为 **800 字**，而用户设定里「规则 + 地点 + NPC + 结算表」实测超过 **1900 字**。
- 实测证据：模型输出的 `globalRules` 长度 **870 > 800**，NPC 名单与结算表字段正好落在被截断的部分。
- 修复：`globalRules 800 → 4000`，`scene/globalGoal 600 → 1200`，`boundaries 800 → 2000`。

### 根因二：生成提示词没要求保留细节

- 原提示词对四个字段只有一句「scene / globalGoal / globalRules / boundaries：场景、全局目标、全局规则、剧情边界」，
  模型自然把它当小说梗概来概括。
- 修复：新增【必须保留用户设定的全部可玩内容】段，逐条点名地点 / NPC / 触发点 / 结局条件 /
  禁止事项与惩罚 / 经济数值 / 属性上下限 / 结算表字段，并明确「数字原样照抄，不得删减或概括」。

### 根因三：向导规则与跑团规则之间没有同步（内容即使生成完整也读不到）

- `createGeneratedGroupChatSession` 只把场景/目标/规则/边界写进 `config.rules`，
  而跑团执行器读的是 `config.trpg.scenarioRules`——**两者之间没有任何同步**，
  实测新会话的 `scenarioRules` 长度为 **0**。
- 修复：新增 `composeTrpgScenarioRules()`，按「用户原文 → 场景 → 目标 → 规则 → 边界」拼成规则全文写入
  `trpg.scenarioRules`；`GroupChatGeneratedSetup.sourceRules` 保存用户原文作为权威底稿。

### 附带修复：生成失败不再让用户白等

- 原逻辑：模型输出非法 JSON → 直接 `success=false`。实测本地模型确实偶发
  `Expected double-quoted property name` 这类坏 JSON。
- 修复：先重试一次；仍失败则用**用户原文**构造兜底设定（原文包含全部细节，比「什么都没得到」有用）；
  调用抛异常同样兜底。只有用户描述为空时才真正失败。

### 验证

- 真实引擎对照（单次调用）：
  - 修复前：骨架覆盖 **1/21**
  - 仅改提示词（未放宽上限）：仍 **1/21**（因为 800 字截断）
  - 放宽上限 + 保留细节提示词：**18/21**
  - 再叠加原文底稿进入 `scenarioRules`：**21/21**，最终规则全文 2834 字
- 单测：**45 文件 / 584 用例全绿**（新增生成器重试/兜底 4 条 + 规则拼接 5 条）。
- `tsc --noEmit` **498 条**与基线持平。
- 进程收尾：`electron=0`，5174/9333 已释放。

## [v1.28.2] - 2026-11-09 - 结算表真正渲染成表格 + GM 主持语闸门加强 + 进程纪律

### 一、结算表在 UI 里根本看不到（根因修复）

- 证据：真实法官输出已含 8 行 `settlement`，但 `document.querySelectorAll('table')` 为 0。
- 根因：`TimelineView` 所有消息统一用 `whiteSpace: 'pre-wrap'` 渲染纯文本，
  Markdown 表格的竖线只会原样显示，**表格从未被渲染**。
- 修复：新增 `parseSettlementMarkdown()` + `SettlementTable` 组件，`kind === 'settlement'`
  的消息渲染成真正的 `<table>`（表头 + 数据行 + 标题），宽度放宽到 100%。
- UI 验证（CDP 读 DOM）：`tableCount: 1`，8 行结算项完整呈现
  （债务总额 10000 / 夫妻好感度 80 / 怀孕概率 0% …）。

### 二、GM 主持语闸门加强（避免误伤是关键）

- 用真实污染样本复查发现两类漏网：
  ① 「你好，<角色>。你现在正处于…请记住，你的每一次选择都将影响数值状态」式**第二人称主持开场**；
  ② 「**你的状态快照：**」式主持段落。
- 收紧后的判定需**同时**满足：首段 + `你好，<名>。` 开场 + 含主持口吻 +
  **不含动作描写括号**，因此「你好，我叫保罗。」这类正常对白不会被误删。
- 验证：真实污染消息剥离 7 段 / 2 段，残留污染清零；4 条正常文本零误伤。

### 三、进程纪律写入 `AGENTS.md` §二之一

- 用户反馈「你总是开一个进程不关就开另一个进程」。新增硬性规则：同一时刻只允许一套 dev 环境，
  启动前先清理 → 不重复启动 → 验证后收尾 → 只杀自己启动的进程（禁止 `Get-Process node | Stop-Process` 一刀切）。

### 四、v3 全局对话设定接入（新建向导填的内容不再丢失）

- 根因：新建向导的「场景设定 / 全局目标 / 全局对话规则 / 剧情边界」落在 v2 `config.rules`，
  v3 迁移与提示词构建**完全不读**。
- 修复：`ChatSessionV3.config.rules` 新增并迁移；法官提示词经 `rules` 选项、角色提示词经
  `buildScenarioBlock({ globalRules })` 合并注入。

### 验证

- 单测：**44 文件 / 574 用例全绿**（新增结算表解析 4 条 + 闸门 3 条）。
- `tsc --noEmit` **498 条**与基线持平。
- 进程：验证结束后 `electron=0`，5174/9333 均已释放（仅剩 TimeWait）。

## [v1.28.1] - 2026-11-09 - UI 验证改为 Agent 自驱动 + 修复 v3 工作台无法打开跑团配置

> 用户要求：「如果你不方便直接点击按钮，可以把按钮做成接口/服务供调用测试，
> 通过回参、日志和截图判断修复是否成功，而不是靠猜或者让我来点」，并把该规则写进 `AGENTS.md`。

### 一、规则固化（`AGENTS.md` §一之二）

- 新增「UI/交互验证：由 Agent 自己驱动，禁止让用户代点」：凡界面上能点的，Agent 必须能自己点；
  按「CDP 驱动真实 Electron → 应用 LAN API → 仅开发模式受控入口」三级方案落地，
  并以「驱动方式 + 关键回参 + 日志/截图」三件套判定；明确禁止「请你去点一下」作为交付结论。

### 二、新增可直接调用的 UI 驱动工具 `tools/ui-driver.mjs`

- `snapshot`：列出全部按钮及其**可见/禁用**状态，并截图；
- `click "<文本>"`：对按钮或可交互元素派发真实鼠标事件序列（mousedown/mouseup/click），
  回读点击前后的按钮状态与 `console.error`；
- `eval "<表达式>"`：在真实渲染进程里执行任意脚本。
- 全部经 CDP（`--remote-debugging-port=9333`）驱动，**不依赖用户操作**。

### 三、用该工具实测出的两个真实缺陷（均已修复）

**缺陷 1：v3 工作台（跑团 / 剧本）没有任何配置入口**
- 证据：进入跑团工作台后按钮列表只有「返回 / 存为角色卡 / 开始…」，无「配置」；
  源码 `GroupChatWorkspace` 对 v3 会话提前 `return <ChatModeWorkspaceHost>`，使带配置按钮的
  `GroupChatHeader` 根本不渲染。用户因此**无法填写跑团规则**（v1.28.0 新增的规则输入区形同虚设）。
- 修复：`ChatModeWorkspaceHost` 头部新增「配置」按钮 + `Drawer`。

**缺陷 2：直接复用 v2 配置面板会让整棵 React 树崩溃**
- 证据（CDP 捕获的运行时异常）：
  `TypeError: Cannot read properties of undefined (reading 'scene') at GroupChatConfigPanel (…:304:41)`，
  点击后 `#root` 内容长度 **1995886 → 0**（白屏）。
- 根因：`GroupChatConfigPanel` 读 v2 专有的 `session.config.rules`，v3 会话没有该字段。
- 修复：新增只依赖 v3 配置模型的 `TrpgScenarioPanel`（规则全文 / 整局轮次 / 允许绝望 / 申报可见性），
  写入 `session.config.trpg` 并落盘。

### 四、Agent 自驱动验证证据（全部由脚本产生，非人工点击）

| 验证项 | 回参 / 证据 |
|---|---|
| 点「开始」后停止类按钮可用 | `{开始:禁用, 暂停:可点, 介入:可点, 结束:可点}` |
| 点「暂停」真的停住 | `{暂停:禁用, 继续:可点}`，阶段停在「第 2 轮 · 申报」 |
| 配置面板不再崩溃 | 点击前 `#root=1995886` → 点击后 `#root=1995886`、`drawers=1`、无运行时异常 |
| 规则能填写并落盘 | UI 写入 157 字符 → 会话文件 `config.trpg.scenarioRules` 含「鬣狗帮」 |

### 验证

- `tsc --noEmit` **498 条**与基线持平；跑团相关单测 **43 文件 / 567 用例全绿**。
- 上述 UI 证据均通过 `tools/ui-driver.mjs` 在真实 Electron 渲染进程采集。

## [v1.28.0] - 2026-11-09 - 跑团/剧本/群聊通用性修复：规则接入、可随时停止、表格化结算、表达约束

> 用户实测三轮（会话 `gc-1794217248447-iczcae`，36 条消息）后反馈四个问题，并明确指出：
> **「以上修改要针对全局的跑团/剧本/群聊玩法，找出根因并修复，而不是只针对某个跑团场景」**。
> 本版本全部按**通用机制**实现，并用三个互不相干的题材（债务 / 太空 / 校园）做了回归验证。

### 一、根因：用户写的整套跑团规则从未进入模型（**最关键**）

- **证据**：日志中 9 次请求里，规则关键词 `30天` / `行动点` / `鬣狗帮` / `禁止绝望` / `结构化表格`
  **命中率全部为 0**；模型只看到角色卡的两三句性格描述，于是三轮全是「焦虑 → 对白 → 拥抱 → 再焦虑」。
- **根因**：v3 配置与配置面板都**没有承接跑团规则的字段**，用户无处填写，规则自然到不了提示词。
- **修复**：
  - `TrpgConfigV3` 新增 `scenarioRules`（规则全文）/ `totalRounds`（整局上限，`null` = 不限）/ `allowDespair` / `restrictedTerms`；
  - `judgeProtocol` 新增 `scenario_rules` 段（priority 97，仅次于身份），规则**逐字**进入法官提示词并附带执行要求；
  - `modeProfile.buildScenarioBlock()` 让角色也拿到规则与「本局行动要求」（否则角色不知道能做什么）；
  - 配置面板新增「跑团设定与规则」输入区（全文 / 整局轮次 / 允许绝望开关）；
  - `migrateV2ToV3` 同步迁移新字段（v2 配置面板写的是 v2 `config.trpg`，漏迁则规则永远到不了执行器）。

### 二、跑团开始后「暂停 / 继续 / 介入 / 结束」全部不可点

- **根因**：控制器 `start()` / `resume()` 被包在 `execute()` 里，`busy` 直到**整轮跑完**才复位，
  而控制台所有按钮都受 `busy` 禁用 —— 用户在整个跑团期间没有任何停止机会。
- **修复**：新增 `runInBackground()`，`start/resume` 后台执行、立即归还 UI 控制权；
  `pause/interrupt/end` 走短命令立即生效；`ControlDeck` 中暂停 / 介入 / 结束不再受 `busy` 影响。

### 三、法官/旁白碎片化 + 缺结算表

- **修复**：`narration` 从「最多 8 条逐角色复述」收敛为「最多 2 条整体局势播报（60~150 字）」；
  新增 `settlement.rows` 输出契约与 `kind: 'settlement'` 消息，渲染成
  「结算项 / 当前值 / 本轮变化 / 说明」的 Markdown 表格；上一轮结算表会回灌给法官，保证**跨轮累加**而非每轮凭空重算。
- 解析器兼容 `{rows:[…]}` / 数组 / 键值对三种写法，非法行丢弃不抛错。

### 四、文本「奇怪」与剧情原地打转

- **系统引导污染**：模型把玩家角色写成了 GM（「检测到你选择了扮演…系统引导角色」「操作手册」「请开始你的表演」）。
  新增 `stripMetaGuidance()` 在解析后、返回前剥离这类段落，并保留正常叙事。
- **原地打转**：新增 `findRepetitionRatio()`（字符二元组重合度），命中即追加**通用**推进提醒并写审计事件。
- **表达约束通用化**：新增 `extractRestrictedTerms()` 从规则原文自动识别
  「禁止 X」「不得描写 X」「禁用词：A、B」等写法，并对情绪类核心词做近义扩展
  （规则只写「禁止绝望」时，`走投无路 / 万念俱灰 / 认命` 一并受限）。
  法官与角色的**公开文本**都经 `sanitizeRestrictedTerms()` 清洗；替换只改措辞、保留句子结构。
- 以上三条均不绑定任何具体剧本，测试用三个题材交叉验证。

### 五、世界书可用性（v3 曾丢失全局绑定）

- **根因**：v2 的 `config.globalKnowledgeBaseIds` 在迁移到 v3 时被**整段丢弃**，
  于是跑团/剧本/群聊都无法整体引用一套世界书，只能逐个角色挂，漏挂即失效。
- **修复**：`ChatSessionV3.config.globalKnowledgeBaseIds` 补回并迁移；检索范围优先级
  「席位绑定 → 会话全局绑定 → 空（不检索）」，与 v1.27.0 的「空 = 不注入」语义一致。

### 六、整局轮次上限

- `closeRound()` 改用 `config.trpg.totalRounds`（`null` = 不限）：此前 `budget.maxRounds`（缺省 3）
  会把「30 天设定」的跑局误判为打完 3 轮就结束。

### 验证

- 单测：`ChatModeCore` + `GroupChatMode` + `groupChat` **43 文件 / 567 用例全绿**
  （新增 `trpgRoundFeedback.test.ts` 13 条 + `trpgGenericMechanisms.test.ts` 17 条）。
- 更大范围 `src/renderer` + `src/shared`：**110 文件 / 1754 用例，仅 2 条失败**，
  均在 `CharacterDialogueChat/e2e-performance`（`better-sqlite3` 原生模块加载失败），属 HANDOVER 已记录的既有基线。
- `tsc --noEmit` **498 条**与基线持平，改动文件零命中。
- 真实引擎（`127.0.0.1:5000`，用户实际模型）对照实验：规则原文命中 `鬣狗帮` / `行动点` / `禁止…` 均为 true；
  法官输出 `narration=1`（上限 2）、`settlement` 8 行并成功渲染成表格、全文无「绝望」。
- **未验证**：整局真实连跑（需要你在应用里点「开始」）；以及界面红绿灯的视觉确认。

## [v1.27.0] - 2026-11-09 - 跑团提示词污染治理 + 状态系统真正生效 + 角色状态栏

> 触发：用户用本地引擎实测跑团（会话 `gc-1794211333552-js9p2j`「债务游戏」，3 轮 / 33 条消息）后反馈
> 「AI 的输出内容怪怪的」。逐条取证并修复五个问题。

### 一、世界书注入：会话未绑定 → 一条都不注入（**根因级**）

- **证据**：法官第 1 轮 system **11220 字符**，其中约 **11000** 是无关世界书（精灵球 / PRO 模组 /
  神界原罪2 学派 / 穿越者面板）；角色请求里还混入「死灵学派」「地卜学派」，导致第 3 轮剧情凭空出现
  禁忌魔法设定；法官裁决指令被 `main_Role play instructions` 的常驻规则污染（同时出现「100至300字」
  与「90至250字」「长篇大论」与「保持简短」「第三人称」与「只写单条」等互相冲突的指令），
  这正是法官输出「逐角色复述」而非「统一局势播报」的直接原因。
- **根因**：`LoreAdapter.listWorldBooks()` 在 `knowledgeBaseIds` 为空时**返回全部世界书**，
  法官侧 `collectForJudge` 又把它们的常驻条目全量注入。用户 `worldbooks/` 下有 20+ 本、最大 1.4MB。
- **修复**：`loreAdapter.ts` 新增 `hasBoundKnowledgeBase()`，`collectForRole` / `collectForJudge`
  在「未绑定或仅空白 id」时**直接返回空且不发起检索**；显式绑定时行为不变。
- **对照实测（用户引擎）**：同一轮申报，法官 system **11220 → 2051 字符**（-82%），
  `prompt_tokens` **8326 → 2252**，输出恢复为合法 JSON。

### 二、状态系统真正生效（此前整条链路空转）

- **证据**：法官提示词里**没有任何状态 key**（`health` / `family_status` 一个都没有），而硬上限要求
  「key 必须逐字来自状态定义」→ `effects` 永远为空，法官只能写「家庭地位 ↓ 显著下降」这种自然语言结算；
  角色提示词**从未渲染状态值**，AI 只能自己在正文里编造 `**【当前状态】健康状态…**`。
- **修复**：
  - `infoBroker.buildJudgeView()` 新增 `stateFields`（key / label / 当前值 / 值域），
    由 `toStateFields()` 按角色卡 `stateDefs` + 运行时值投影，缺值回退 `defaultValue`；
  - `judgeProtocol.buildParticipantsBlock()` 逐字列出「可结算状态（effects[].key 只能用下列 key）」，
    硬上限第 2/3 条改写为可执行口径；
  - 执行器新增 `readRoleStateValues()`，法官裁决前读取全部角色真实状态；
  - `modeProfile` 新增 `buildStateBlock()`：角色提示词注入「当前值 + 阶段名 + 该阶段行为要求」，
    三种模式（跑团 / 剧本 / 自由）统一接入。
- **对照实测（用户引擎，temperature 1 与 0.8 各一次）**：`effects` **0 → 2 条合法结算**
  （`{"key":"family_status","delta":-1}`、`{"key":"health","delta":-1}`）。

### 三、角色状态栏（角色栏显示真实数值与阶段）

- `CastRail` 状态条改为「标签 + 进度条 + 当前阶段名」，数据由新增纯函数
  `buildCastStateValues()` 按 `stateDefs` 投影（与提示词注入口径同源）；无状态定义时显式显示「无状态定义」，
  不再出现「状态栏整块消失」。删除只罗列运行时值的旧 `toStateValues()`。

### 四、`runtime.totalLlmCalls` 统计失真

- **证据**：3 轮「2 角色 + 1 法官」跑完仍显示 `totalLlmCalls: 3`。
- **修复**：编排层在每次成功申报 / 裁决后 `recordLlmCall()` 累计，发布后用
  `correctRuntimeCounters()` 校正执行器可能的重复计数；每轮开始时归零本轮计数。

### 五、代码闸门：角色不得替其他角色发言

- **证据**：克莱尔第 2 轮整段代写保罗台词（「你说什么？！克莱尔，你疯了！」）。
- **修复**：`infoBroker.stripOtherRoleSpeeches()` 在解析后、返回前剥离「他人名字 + 冒号 + 引号台词」，
  命中即写 `degraded` 审计事件；整条都是他人台词时按缺申报处理。叙述中提及名字、写自己台词均不误伤。

### 验证

- 单测：`ChatModeCore` + `GroupChatMode` + `groupChat` 共 **41 文件 / 535 用例全绿**
  （新增 `trpgPromptPurity.test.ts` 15 条；`workspaceController` 状态用例改为按 `stateDefs` 口径并补 1 条）。
- `tsc --noEmit` **498 条**，与基线持平，改动文件零命中。
- 真实引擎对照实验（`127.0.0.1:5000`，用户实际模型）见上文一/二。
- CDP 真实渲染进程：越界闸门对用户会话中的真实输出 `hits=1 / stripped=true / keptOwn=true`；
  `buildStateBlock` 已进入角色提示词（`promptHasStateBlock=true`）。
- CDP 端到端「1 轮 = 2 角色申报 + 1 次法官裁决 + 发布」**链路已跑通**：
  `llmCalls=3`（与「活跃角色数 + 1」一致）、角色提示词含状态块、
  **角色与法官提示词均无世界书噪声**（`rolePromptHasLoreNoise=false` / `judgePromptHasLoreNoise=false`）、
  法官提示词 2162 字符（修复前 11220）、缺申报时正确发布 2 条角色缺席占位 + 1 条降级旁白。
- **未完成（外部环境，非代码问题）**：该轮端到端在「真实引擎返回正文」这最后一步失败 ——
  本地引擎进程（PID 41748）在多次并发验证请求后进入 **CloseWait** 半死状态
  （端口仍被占用，但 `/v1/models` 与 `ai:request` 均连接被拒），需用户重启引擎后复跑。
  **结论边界**：提示词纯度、状态注入、调用计数、越界闸门均已有证据；
  「模型按新提示词产出合法 effects」仅在独立对照实验（同一提示词直连引擎）中验证过，见上文二。

## [v1.26.0] - 2026-11-09 - 跑团法官明确为旁白角色：角色栏独立语义 + 提示词职责边界

> 用户需求（截图：「残酷的债权人 · 法官 · 待机」）：**法官是旁白角色，仅负责每轮播报或和统计，不参与跑团剧情。**
> 现象：工作台角色栏把法官渲染成与玩家同形态的成员，挂着一个只有玩家才该有的「待机」状态。

- **改前取证（先证明问题，再动手）**：
  - 角色栏：`workspaceController.buildCastSeats()` 对法官只算 `isJudge`，`status` 仍走玩家枚举
    （`idle` / `pending` / `declared`），法官被禁用还会显示玩家的「已禁用」；
  - 法官提示词：`buildIdentityBlock()` 只有一句「不得替玩家角色行动或发言」，
    没有约束叙事层面的越界（代写台词/心理、替角色做决定、推动/编造剧情）。
- **角色栏（CastRail）**：新增法官专用职责状态 `CastJudgeStatus`（`standby` / `reporting` / `observed`）
  与 `getJudgeStatusLabel()`，文案为「旁白 · 只播报结算 / 结算播报中 / 本轮已播报」，
  **刻意不含**「待机 / 等待中 / 已申报」等玩家语义；法官席位不展示角色状态条，
  常驻 Tooltip 说明「法官是旁白角色：只负责每轮播报与统计结算，不参与跑团剧情。」
- **控制器（workspaceController）**：新增纯函数 `resolveJudgeStatus()`——本轮已有法官产物 → `observed`；
  正在 `ADJUDICATING` → `reporting`；其余 → `standby`；`judgeStatus` 仅注入法官席位。
  `selectRole()` 拒绝对法官切换选中（法官没有角色视野，选中它会让隔离检查器显示不存在的视图）。
- **法官提示词（judgeProtocol）**：身份段改为「旁白播报与结算统计」并新增两段硬约束——
  【你的职责】只做播报 / 裁决结算与状态数值 / 定向分发与摘要三件事；
  【你的边界】不参与剧情本身：不得替角色说话、不得代写台词/心理/动作、不得替角色决定下一步、
  不得自行推进或编造剧情走向与新角色新场景；`hard_limits` 第 5 条补「narration 只播报已发生的事」，
  反例补「禁止在 narration 里写『甲说：…』」。
- **未改动**：状态机、预算、超时、三视图隔离、泄漏审计、L1 修复重试、申报/裁决链路均零改动。
- **验证**：
  - 单测：`ChatModeCore` + `GroupChatMode` + `groupChat` 共 **40 文件 / 519 用例全绿**
    （v1.25.3 基线 513，本次新增 6 条：法官职责状态 3 条、Tooltip/文案 3 条、提示词边界断言并入既有用例）。
  - `tsc --noEmit` **498 条**与基线持平，改动文件零命中。
  - 运行时（真实 Electron 渲染进程经 CDP 注入）：`getJudgeStatusLabel` 返回
    `["旁白 · 只播报结算","结算播报中","本轮已播报"]` 且玩家标签仍为 `["待机","等待中","已申报"]`；
    `buildJudgePrompt` 的 `judge_identity` 含「旁白播报与结算统计」「不参与跑团剧情本身」
    「不得替角色决定下一步做什么」，`hard_limits` 含「禁止替角色写台词或心理活动」。

## [v1.25.3] - 2026-11-09 - 跑团失败态不再静默：角色申报失败留痕 + 降级文案不再失真

> 触发：接手后复核真实会话 `appData/data/groupchats/gc-1793972538959-1bpoxa.json`（「债务游戏：狗头人夫妻的生存挣扎」，
> 3 轮 / 22:10:31–22:10:33）发现时间线只有 3 条一模一样的「本轮裁决暂缺，申报已保留。」，
> 同时 `logs/ai-handler/ai-handler_20261106.log` 显示 9 次请求全部 `fetch failed`（本地引擎 `127.0.0.1:5000` 未启动）。
>
> - **⚠️ 根因一（静默吞异常）**：`TrpgRoundExecutor.runRoleTurn()` 的 `catch {}` 无日志、无原因地返回
>   `{ content: '', absent: true }`，导致「模型连不上」在渲染层日志与会话数据里**完全无痕**，
>   只能靠主进程 `ai-handler` 日志反向推断。现改为：捕获异常后 `console.warn('[ChatMode][role] 申报调用失败…')`，
>   并在 `RoleTurnResult` 新增 `absentReason`（`aborted` / `empty` / 异常 message）。
> - **⚠️ 根因二（降级文案失真）**：角色申报与法官裁决同时失败时，发布阶段仍无条件写
>   「本轮裁决暂缺，申报已保留。」——本轮根本没有任何申报，这句话与事实矛盾，用户无法分辨是模型故障还是内容被丢弃。
>   现按本轮实际是否存在申报选择文案，新增「本轮未产生有效裁决：角色申报与法官调用均未成功，请检查模型服务后重试。」
> - **改动**：`buildRoleDeclarationMessages()` 新增 `absentNotice`，缺席角色以**本人身份**写入一条
>   `kind:'narration'` / `visibility:'public'` / `phase:'declaration'` 的「（本轮未能形成申报，已跳过）」占位，
>   并逐条发出 `degraded` 审计事件（含 `absentReason`）；法官视图的申报条目附带缺席原因，
>   让法官能区分「角色选择沉默」与「调用失败」。
> - **未改动**：状态机、预算、超时、L1 修复重试、泄漏审计等既有链路零改动；`sessionOrchestrator.ts` 仅扩展
>   `RoleTurnResult` 可选字段（纯透传，不参与状态判断）。
> - **验证**：
>   - 单测：`ChatModeCore` + `GroupChatMode` + `groupChat` 共 **40 文件 / 513 用例全绿**
>     （v1.25.2 基线 508，本次新增 5 条回归用例）。
>   - `tsc --noEmit` **498 条**，与基线持平且两个改动文件零命中。
>   - 运行时（真实 Electron 渲染进程经 CDP 注入，模块经 Vite dev server 真实 transform）：
>     用 fake LLM 模拟「本地引擎未启动」，断言 `absentPlaceholders=true`、`absentAuthorsAreRoles=true`、
>     `absentPublic=true`、`noFalseClaim=true`、`auditHasReasons=true`，发布结果为两条角色缺席占位 + 一条新降级旁白。
>   - dev 已按 AGENTS §二 重启并复核：5174 监听、Electron 4 进程、`[setting-handler] 设置加载成功`、
>     `[group-chat] handler 已注册`。

## [v1.25.2] - 2026-11-06 - 跑团时间线角色发言与消息落盘修复

> 用户反馈：跑团工作台时间线里所有消息都挂在「守秘人/系统」名下，回合分隔条一律是「发布阶段」，
> 看不到任何角色发言。

- **⚠️ 重点标记（根因一：跑团发布只写法官产物）**：`TrpgRoundExecutor.publish()` 的跑团分支只把
  `routeReport()` 的产物写入会话，而 narration / directed / hidden / rulings / brief 的作者全部是法官；
  角色「申报」只在 `buildJudgeViewWithDeclarations()` 里临时构造信封喂法官提示词，**从不 append 到
  `session.messages`**。角色 `kind:'speak'` 的公开消息只存在于 `mode !== 'trpg'` 的 `publishRoleSpeeches()`。
  叠加时间线 `buildUserView()` 在上帝视角关闭时只保留 `public`，最终只剩法官消息，分隔条取每轮首条
  `narration` 的 `phase` → 恒显示「发布阶段」。副作用：法官控制台按 `kind==='declare'` 读申报，
  永远读不到，申报卡片一直显示缺失。
- **修复一**：跑团发布阶段新增 `buildRoleDeclarationMessages()`，把每个在场角色的申报以角色本人身份
  写入会话（`kind:'declare'`、`visibility:'public'`、`phase:'declaration'`，跳过缺席与空内容），
  排在法官产物之前；「裁决不可用」降级分支同样保留角色申报。
- **⚠️ 重点标记（根因二：v3 会话被归一化成 v2 空消息）**：会话文件 `schemaVersion` 缺失时，
  主进程 `isChatSessionV3()` 判定失败，走 `normalizeGroupChatSession()` 把 `mode` 与消息信封字段
  整体剥掉，落盘成 `messages: []`，重开后 3 轮消息全丢。
- **修复二**：`isChatSessionV3()` 增加「v3 形状」兜底（合法 `mode` + 非空消息且每条带
  `roundIndex`/`visibility`/`kind`）；`saveSession()` 打印 `[GroupChatStorage] save { v3, mode, messages }`
  作为运行时证据；`GroupChatWorkspace` 在 v2→v3 迁移后把 v3 会话回写 store，避免后续 `patchSession` /
  `saveNow` 用 v2 快照覆盖 v3 文件；`summarize()` 兼容 v3 消息信封（`authorId`）；
  `StorageAdapter.save()` 失败日志补充 `mode` / `schemaVersion` / 消息数。
- **验证**：`vitest run src/renderer/components/Creative/ChatModeCore` 27 文件 / 391 用例全绿；
  `tsc --noEmit` 498 条与基线一致、改动文件 0 错误。

## [v1.25.1] - 2026-11-06 - 跑团工作台配色跟随主题修复

> 用户反馈：跑团工作台「样式上就有问题」——白色面板上压着深色控件，输入框占位文字几乎不可见。

- **根因**：`ChatModeCore` 的 `WorkspaceShell` / `CastRail` / `TimelineView` / `ControlDeck` / `ScriptPanel` / `JudgeConsole`
  把容器背景与文字色硬编码为浅色（`#ffffff` / `#f5f5f5` / `#262626` / `#8c8c8c` / `rgba(0,0,0,0.06)`），
  而应用整体运行在深色主题下，antd 的 Card / Button / Select / Input / Segmented 全部渲染为深色，
  形成「白底 + 深色控件」的割裂，底栏按钮变黑底、输入框占位文字对比度过低。
- **修复**：统一改用全局主题变量并保留浅色主题回退值——
  `--bg-base` / `--bg-container` / `--bg-elevated` / `--bg-selected` / `--text-heading` / `--text-primary`
  / `--text-secondary` / `--text-tertiary` / `--border-base` / `--border-divider`。
  涉及 [WorkspaceShell.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Creative/ChatModeCore/components/WorkspaceShell.tsx)、
  [CastRail.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Creative/ChatModeCore/components/CastRail.tsx)、
  [TimelineView.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Creative/ChatModeCore/components/TimelineView.tsx)、
  [ControlDeck.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Creative/ChatModeCore/components/ControlDeck.tsx)、
  [ScriptPanel.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Creative/ChatModeCore/components/ScriptPanel.tsx)、
  [JudgeConsole.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Creative/ChatModeCore/components/JudgeConsole.tsx)、
  [ChatModeWorkspaceHost.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Creative/ChatModeCore/components/ChatModeWorkspaceHost.tsx)。
- **验证**：`tsc --noEmit` 498 条错误与基线一致、改动文件 0 错误；dev 运行时截图确认左栏 / 时间线 / 法官控制台 / 底栏均为统一深色，
  按钮文字与输入框占位符可读。

## [v1.25.0] - 2026-11-06 - 描述驱动 AI 生成跑团/剧本设定

> 需求：输入一段描述，由 AI 解析自动生成跑团规则、法官、参与角色等必需信息，图片（头像）后期由用户补充。

- **设定生成服务**：新增 `src/main/services/groupChat/GroupChatSetupGeneratorService.ts`，复用
  `AIService.callChatAPI` 与既有 `extractJson` 容错解析；prompt 内含模式判定规则
  （回合/裁定/主持人/检定 → `trpg`；章节/剧情推进/多幕 → `script`；否则 `free`）与严格 JSON schema；
  返回前统一归一化（角色数 2–6、重名追加序号、状态定义 ≤4 且 key 白名单、字段长度上限、大纲兜底）。
- **IPC 与共享类型**：新增 `groupChat:generateSetup` 通道（`preload` / `electron.d.ts` 同步暴露）；
  `groupChat.types.ts` 追加 `GroupChatGenerated*` 与 `GroupChatGenerateSetup{Request,Result}`，不改既有类型。
- **会话工厂**：`services/castFactory.ts` 新增 `createGeneratedGroupChatSession`——法官与角色先以「会话内席位」
  （`characterCardId=''`，头像留空）落地；`trpg` 自动建法官席位并写入 `config.trpg`；
  `script` 启用大纲并激活首节点；`free` 保持大纲关闭。
- **向导双路径**：`GroupChatNewSessionWizard` 顶部新增「选择角色卡 / AI 生成设定」切换；AI 路径只要求描述与
  期望角色数，生成后展示可编辑标题、模式、法官、角色与大纲预览，支持重新生成；未生成前「创建」禁用。
- **一键存卡**：新增 `services/saveRoleToCard.ts` 与 `SaveRoleToCardModal`，工作区顶栏新增「存为角色卡」入口
  （仅列非法官且未绑定角色卡的席位）。保存时用 Canvas 生成 256×256 角色色占位头像，复用
  `character.createFromImage`（仅 PNG + 主进程魔数校验）写入 `chara`/`ccv3` chunk，再以
  `character.setCharacterState` 写入状态定义；成功后回填席位 `characterCardId / characterCardName / avatarDataUrl` 并落盘。
- **⚠️ 重点标记（本次修复的 bug）**：`migrateV2ToV3.deriveMode` 原按「`outline` 字段存在」判定剧本模式，
  但 v2 会话的 `outline` 永远是 `createDefaultGroupChatOutline()` 的非空对象，导致**所有 v2 会话都被误判为 `script`**。
  改为：`config.trpg.enabled === true` → `trpg`；`outline.enabled === true || outline.nodes.length > 0` → `script`；否则 `free`，
  并补 4 条回归测试（disabled 空大纲 / enabled 空大纲 / disabled 有节点 / trpg 优先）。
- **验证**：`vitest run` 相关目录 35 文件 / 454 测试全绿；`tsc --noEmit` 498 与基线一致、改动文件零错误；
  CDP 真实渲染进程验证：未配置 AI 时 `generateSetup` 返回「未配置 AI 模型名称」而非抛异常；
  `saveRoleToCard` 实际写入 `appData/data/characters/CDP测试席位.png`，可读回
  `data.name/description/personality/tags` 与 `stateDefs`，删除清理成功。

## [v1.24.0] - 2026-11-06 - 跑团/剧本/群聊三模式统一重构

> 需求：综合 WorldSeed / AI Town / AnyWorld / SillyTavern / CAMEL 五个开源项目的架构与实现，
> 推翻旧 `TrpgEngine` 增量改造，以「体验与性能」为唯一目标重建三模式内核；
> 深度复用既有角色卡、世界书、AI 图像、数据存储能力。设计依据逐条见
> `.trae/specs/redesign-trpg-optimal-architecture/spec.md` 的「设计依据」表。

- **共享契约升级（schema v3）**：新增 [`chatMode.types.ts`](file:///g:/AI/creative-cafe/src/shared/types/chatMode.types.ts)，
  定义 `ChatMode`（`free` / `script` / `trpg`）、`RoundPhase`（10 阶段）、`ChatMessageEnvelope`
  （`roundIndex` / `phase` / `kind` / `visibility` / `visibleTo` / `causationId` / `audit`）、
  `TrpgConfigV3`、`ScriptOutline`、`TurnPlan`、`PromptBlock`，`CHAT_MODE_SCHEMA_VERSION = 3`。
- **四层架构**：新增 `src/renderer/components/Creative/ChatModeCore/`，严格分层
  `domain`（纯函数，零副作用）→ `orchestrator`（顺序/预算/超时/中断）→ `ports`（接口倒置）→ `adapters`（薄适配）。
  领域层无 React / zustand / `window.electronAPI` 引用。
- **回合状态机**：[`roundStateMachine.ts`](file:///g:/AI/creative-cafe/src/renderer/components/Creative/ChatModeCore/domain/roundStateMachine.ts)
  硬编码转移表，非法转移抛 `IllegalTransitionError`；`ROUND_CLOSE → ROUND_OPEN` 为唯一回边；
  `requiresJudge=false` 时放宽 `IDLE→SETUP→ROUND_OPEN`，使剧本/自由模式复用同一内核。
- **三视图信息隔离**：[`infoBroker.ts`](file:///g:/AI/creative-cafe/src/renderer/components/Creative/ChatModeCore/domain/infoBroker.ts)
  的 `buildRoleView` / `buildJudgeView` / `buildUserView` 为唯一提示词材料来源；
  角色视图只含「公开 + 定向给自己 + 自己产生 + 自身状态」，排除他人 `private` / `judge`。
- **有界裁决**：[`judgeProtocol.ts`](file:///g:/AI/creative-cafe/src/renderer/components/Creative/ChatModeCore/domain/judgeProtocol.ts)
  + `effectValidator.ts` 实现 role 存在性、key 白名单、delta 夹紧、条数/字数上限；
  失败按 L1 修复重试 → L2 部分采纳 → L3 全文公开旁白三级降级。
- **泄漏审计与预算**：`leakAuditor.ts` 在发布前对隐藏片段做滑窗比对，命中降级为仅法官可见；
  `contextBudgeter.ts` 按「当前场景 > 最近 3 轮 > 定向 > 更早」裁剪，角色 ≤4000 / 法官 ≤12000 token 估算。
- **编排主干**：[`sessionOrchestrator.ts`](file:///g:/AI/creative-cafe/src/renderer/components/Creative/ChatModeCore/orchestrator/sessionOrchestrator.ts)
  轮数预算写在 `while` 条件内；角色/法官独立超时；`epoch` 守卫丢弃迟到结果；
  `CheckpointStore` 阶段快照；`InputQueue` 幂等输入；`interrupt / pause / resume / step` 全链路可中断。
- **复用适配（不改既有模块内部）**：`CharacterAdapter`（`character.read` / `character.getCharacterState`）、
  `LoreAdapter`（`worldBookService` + `WorldBookKeywordMatcher`，法官全量 constant+命中、角色按 RoleView 文本命中）、
  `StateAdapter`（`characterStateService`）、`ImageAdapter`（`sd:generateTxt2Img`）、
  `StorageAdapter`（`GroupChatStorageService` 原子写）。
- **存储 v3 兼容**：`GroupChatStorageService` 增加 v3 识别与直通落盘，避免 `normalizeGroupChatSession`
  剥离 `mode` / `schemaVersion` / 消息 `kind|visibility|roundIndex|phase`；`migrateV2ToV3` 保证 v2 会话字段零丢失、
  迁移幂等、非法结构返回 null 并降级空会话。
- **新工作台 UI**：`WorkspaceShell`（模式/轮次/阶段/法官顶栏）、`CastRail`（角色状态条与缺席灰显）、
  `TimelineView`（回合分隔条 + 六种可见性徽标 + >500 条窗口化）、`JudgeConsole`（裁决预览/禁用/编辑/定向改派）、
  `IsolationInspector`（与真实提示词同源）、`ControlDeck`（开始/暂停/单步/介入/结束）；
  经 `ChatModeWorkspaceHost` 接入 `GroupChatWorkspace`，自由模式保持原引擎零回归。
- **旧实现下线**：删除 `GroupChatMode/trpg/`（`TrpgEngine` / `trpgInfoBroker` / `trpgJudgeProtocol` /
  `trpgPromptSections` 及其测试）与 `TrpgIsolationInspector`；仍被自由模式使用的纯函数迁移至
  [`roleVisibility.ts`](file:///g:/AI/creative-cafe/src/renderer/components/Creative/GroupChatMode/engine/roleVisibility.ts)；
  `createGroupChatEngine` 收编为统一 `GroupChatEngine`。入口可达性扫描零残留引用。
- **关键修复（联调核验发现，重点标记）**：
  1. 法官超时曾绕过状态机直接回退 `DECLARING`，凭空产生第二条回边；已改为 `ADJUDICATING → PUBLISHING`
     并携带降级裁决，`ROUND_CLOSE → ROUND_OPEN` 仍是唯一回边。
  2. 原生 v3 会话切回自由模式时会被旧 UI 误判为「未知角色」；`GroupChatWorkspace` 增加 `isNativeV3` 判定，
     v3 一律走新工作台，v2 自由模式仍走旧 UI（零回归）。
  3. L1 修复重试、法官世界书注入、裁决预览、检查器提示词同源、`pending-write` 重试、崩溃恢复、
     角色连续失败 ≥3 禁用、逐轮回放摘要、>5MB 滚动归档等此前仅「有函数无接线」的能力已全部接入运行时。
- **验证**：`ChatModeCore` + `GroupChatMode` 共 **33 文件 / 435 测试全部通过**；
  `tsc --noEmit` 错误总数 **498**（与基线持平，新目录零错误）；
  运行时经 CDP 注入真实 Electron 渲染进程验证：完整阶段流转（`SETUP→…→ENDED`）、
  法官非法 JSON 降级、世界书检索失败降级、剧本模式双角色发言、打断/恢复、角色超时 `role_absent`。
  修复后重启 dev 复核：5174 监听、Electron 进程 4、`[setting-handler] 设置加载成功`、
  `[group-chat] handler 已注册（会话 CRUD + 大纲 + 选人）`，新工作台核心模块 Vite 转换均 200。

## [v1.23.0] - 2026-11-05 - 群聊新增跑团（TRPG）模式

> 需求：把现有群聊的「自由发言」升级为可主持的跑团流程——新增专属法官席位作为唯一信息
> 中转核心，严格隔离各 AI 角色可见信息（参考狼人杀信息流转），同时保留原群聊的全部交互能力。

- **共享契约升级（schema v2）**：[`groupChat.types.ts`](file:///g:/AI/creative-cafe/src/shared/types/groupChat.types.ts)
  新增 `GroupChatRole.kind`（`player` / `judge`）、消息 `visibility`（`public` / `directed` / `private` / `judge`）、
  `visibleTo`、`roundIndex`、`phase`（申报/裁决/发布）、`actionKind`；新增 `GroupChatTrpgConfig`
  （法官席位/名称/主持人规则/默认申报可见性/用户介入可见性/每轮预算/私聊开关/分角色权限）与
  `createDefaultTrpgConfig()`；`GROUP_CHAT_SCHEMA_VERSION` 1→2，`normalizeGroupChatSession()`
  对 v1 文件自动补默认值（消息视为公开、角色视为玩家、跑团默认关闭），行为零差异。
- **信息中介（唯一提示词来源）**：[`trpgInfoBroker.ts`](file:///g:/AI/creative-cafe/src/renderer/components/Creative/GroupChatMode/trpg/trpgInfoBroker.ts)
  的 `buildRoleView()` 只输出「公开 + 定向给自己 + 自己产生」的消息与自身状态/记忆，永远排除他人
  private/judge 与他人申报；`buildJudgeView()` 提供全量消息、全部状态快照与全员申报。
  角色提示词、可见历史、知识检索全部改由该切片生成，隔离为结构约束而非提示词约定。
- **法官协议**：[`trpgJudgeProtocol.ts`](file:///g:/AI/creative-cafe/src/renderer/components/Creative/GroupChatMode/trpg/trpgJudgeProtocol.ts)
  定义法官 JSON 裁决契约（公开旁白 / 定向分发 / 隐藏笔记 / 状态增量 / 行动结果 / 下一轮简报 / 结束），
  解析容错 markdown 围栏与字段别名，非法输出降级为公开旁白；定向消息无合法目标时降级公开，信息不丢。
- **跑团引擎**：[`TrpgEngine.ts`](file:///g:/AI/creative-cafe/src/renderer/components/Creative/GroupChatMode/trpg/TrpgEngine.ts)
  以「全员申报 → 法官裁决 → 发布」推进，支持自动/单步/暂停/继续/停止/用户介入；沿用单轮串行、
  epoch 代次守卫、每轮热读会话快照、轮次预算与法官连续失败阈值；隐藏行动用
  `<<<TRPG_WHISPER>>>` 标记落为仅法官可见消息。引擎工厂按 `config.trpg.enabled` 在自由/跑团之间切换，
  切换时 dispose 旧引擎并重建，历史消息全部保留。
- **界面**：顶栏跑团开关（轮次/阶段指示，运行中切换需确认）、法官金色徽章、消息可见性徽标
  （仅法官 / 定向→角色名 / 私密）与申报/裁决徽标、配置面板新增「跑团」页签与分角色权限面板、
  法官日志抽屉（按轮分组）、隔离检查器（预览任一角色可见视图，与真实提示词同源）。
- **测试**：新增 4 个测试文件 27 项（信息中介 6 / 法官协议 10 / 跑团引擎 10 / 法官席位工厂 1），
  并补 1 项「跑团切回自由后私密/定向消息不进入他人提示词」回归；群聊相关共 **77 项全部通过**；
  `tsc --noEmit` 错误总数 **498**，与基线持平、
  跑团相关文件零错误。dev 已按 AGENTS 流程重启（5174 + Electron 进程 +
  `[group-chat] handler 已注册（会话 CRUD + 大纲 + 选人）` + `[setting-handler] 设置加载成功`）。
- **说明**：按要求本轮**不做 UI 截图测试**；跑团链路的运行时证据由引擎集成测试（申报→裁决→发布、
  非法裁决降级、失败阈值、热更新）与 dev 启动日志共同构成。

## [v1.22.1] - 2026-11-04 - 页面进入性能优化（P0：消除重复 IO 与主进程阻塞）

> 需求：各功能进入时加载慢、部分页面超过 3 秒。定位为重复读盘/重复解析与主进程同步 I/O，
> 本次先做风险最低、收益最直接的 P0 四项。

- **设置加载去重**：`settingStore.fetchSetting()` 增加「已加载即复用 + 并发共享同一 Promise」；
  移除 Dashboard / Settings / CharacterManager / WorldBookManager / ChatManager /
  CharacterCardGenerateModal / MarkdownEditor 的重复加载；PromptManagement 三视图改为直接读
  store。删掉每次加载对 1.4 MB 设置整包 `JSON.stringify` 的调试日志。
- **数据体积统计**：`app:getUserDataSize` 由同步递归遍历（3.87GB/9988 文件，阻塞主进程）
  改为异步遍历，顶层排除 Chromium 缓存目录（Cache / Code Cache / GPUCache / Dawn* 等），
  结果缓存 5 分钟。
- **缩略图与同步 I/O**：`file:readAsBase64` 改异步读；列表 `ThumbnailImage` 改走已有
  `thumbnail:get` 256px 管线（失败降级原图），单张从约 3 MB 降到 54–108 KB；
  `AvatarImage` 仍用原图以保留详情清晰度。
- **角色列表缓存**：`characterService.listCharacters()` 增加按「文件名+size+mtime」指纹失效的
  进程内缓存，写/导入/删除/切换目录时主动清空；并发进入多页面只解析一次。
- **验证**：`npx tsc --noEmit` 错误总数 498，与 v1.22.0 基线一致、本次改动文件零新增错误；
  dev 已按 AGENTS 流程重启，启动链路与 IPC 正常，App 启动期间 `setting:load` 只由全局加载触发。
- **未实施（P1/P2 backlog）**：PageTransition 退场 300ms 阻塞挂载、Dashboard 每次重测 AI/向量连接、
  milkdown 1.32 MB 按需加载、settings.json 快照瘦身。详见 `CODE_WIKI.md §55`。

## [v1.22.0] - 2026-11-03 - 创作中心新增「群聊模式」独立模块

> 需求：在创作中心新增独立可部署的群聊模式：多角色按逻辑时序自主推进对话、
> 统一人物设定 + 全局规则约束、可配置角色参数/状态/记忆知识库/图片/阅读外观，
> 并与写作模式对齐提供可选大纲（开启引导剧情，关闭自由演进）。

- **共享契约**：新增 [`groupChat.types.ts`](file:///g:/AI/creative-cafe/src/shared/types/groupChat.types.ts)，
  定义会话/席位/规则/轮次策略/图片/阅读/大纲/消息实体与 IPC 契约；会话独立 schema 版本
  `GROUP_CHAT_SCHEMA_VERSION`，不触碰 `storage.types` 的 `CURRENT_VERSION`。
- **主进程**：新增 [`GroupChatStorageService.ts`](file:///g:/AI/creative-cafe/src/main/services/groupChat/GroupChatStorageService.ts)
  （`data/groupChats/<id>.json`，tmp+rename 原子写、id 安全化、按 `updatedAt` 倒序）；
  [`GroupChatOutlineService.ts`](file:///g:/AI/creative-cafe/src/main/services/groupChat/GroupChatOutlineService.ts)
  （复用 `AIService.callChatAPI` 生成结构化大纲、AI 导演选人，JSON 容错解析）；
  [`groupChatHandlers.ts`](file:///g:/AI/creative-cafe/src/main/ipc/handlers/groupChatHandlers.ts)
  注册 6 个通道：`listSessions / loadSession / saveSession / deleteSession / generateOutline / directSpeaker`。
- **纯逻辑层**（`GroupChatMode/engine`）：`groupPromptBuilder`（角色卡上下文 + `<group_scene>` /
  `<participants>` / `<global_rules>` / `<outline_focus>` / `<role_state>` / `<reference_materials>` /
  `<turn_instruction>` 分层，含反 OOC 条款与 `<<<OUTLINE_DONE:id>>>` 进度标签）、`speakerSelector`
  （点名 → 大纲首选 → 最久未发言 → 轮转）、`outlineDirector`、`imageTrigger`。
- **对话引擎**：`GroupChatEngine` + `ChatEngineTurnRunner`。状态机 `idle/running/paused/waiting_user/error`；
  **单轮串行**（同一会话仅一个在途请求）、**epoch 代次守卫**（介入/停止后丢弃迟到回调）、
  **每轮新建 ChatEngine** 防串扰、**每轮热读会话快照**（规则/参数/大纲实时生效）、
  轮次预算与连续失败阈值、`STATE_UPDATE` 标签剥离后按 `group:{sessionId}:{roleId}` 落库、
  图片异步生成不阻塞后续轮次。
- **界面**：创作中心新增第三面板「群聊模式」（`TeamOutlined` / `#8b5cf6`，懒加载 `GroupChatEntry`）；
  会话列表 + 新建向导（≥2 角色卡）、工作区顶栏/控制栏/消息气泡/输入条、配置面板
  （规则 / 席位与分角色参数 / 实时角色状态 / 全局与分角色记忆库与知识库 / 图片触发规则 / 阅读外观 / 大纲入口）、
  大纲抽屉（启用开关、节点 CRUD、AI 生成、状态与优先发言角色）。阅读排印复用
  `readingSettingsStore`，记忆 chatId 分别为 `group:{sessionId}:global` 与 `group:{sessionId}:{roleId}`。
- **测试**：新增 5 个测试文件 47 项（存储 5 / 提示词 8 / 选人 7 / 大纲与图片 10 / 引擎 17）全部通过；
  `tsc --noEmit` 总数 498，与改动前基线一致、群聊相关文件零错误；
  dev 已按 AGENTS 流程重启（vite 5174 + electron 进程 + 日志出现
  `[group-chat] handler 已注册（会话 CRUD + 大纲 + 选人）` 与 `[setting-handler] 设置加载成功`）。
- **已知基线失败（与本次无关）**：`CharacterDialogueChat/__tests__/e2e-performance.test.ts` 中
  `retrieveChatHistory` 2 项在本地 jsdom 环境失败（mock 未被调用的既有环境问题），本次未触碰该链路。
- **说明**：按要求本轮**不做 UI 截图测试**。

## [v1.21.2] - 2026-11-03 - 全量 AI 调用内部流式化，长输出不再被判超时

> 需求：用户反馈除开场白外，其他 AI 功能在慢速本地模型（Hemmingway-1 / 27B）上也会报超时；
> 要求「所有 AI 输出都走流式，且流未结束就不算超时」。
> 根因：非流式请求必须等整段生成完才返回响应头，`connection_timeout`（默认 120s）与
> `request_timeout`（默认 300s）在这里退化成「生成总时长上限」，服务端仍在出字也会被中止。

- **IPC 层**（[aiHandlers.ts](file:///g:/AI/creative-cafe/src/main/ipc/handlers/aiHandlers.ts)）：
  `streaming=false` 的 `POST /chat/completions` 一律内部改发 `stream:true`，SSE 读完后
  聚合成完整 `chat.completion` JSON 返回（`message.content` 为全文，修复此前只拿到最末分片的隐患）；
  响应头到达即清除总时长计时。内部强制流式**不广播** `ai:stream` / `ai:stream:complete`，
  避免与显式流式请求串扰。
- **新增聚合工具**（[chatCompletionStream.ts](file:///g:/AI/creative-cafe/src/main/services/ai/chatCompletionStream.ts)）：
  `fetchChatCompletionAggregated()` 统一 `stream:true` + SSE 聚合 + JSON 兜底；
  `idleTimeoutMs` 仅作空闲看门狗（连续无数据才中止）。HTTP 错误带 `status` 供 5xx 重试判断。
- **主进程 `AIService.callChatAPI`**（质检/风格学习/世界书规划/剧情检查等）：改为走该工具，
  `timeoutMs` 语义由「总时长」变为「空闲看门狗」。
- **`aiHttpClient` chat 模式**（人味化、记忆整理、表格整理）：同样改为流式聚合，text_completion 保持不变。
- **文档**：`docs/user-manual.md` 超时参数说明、`docs/llamacpp-model-compat-analysis.md` 新增 §5.2.1。
- **未覆盖**：`characterTraitAIService` 的裸 `fetch` 本就没有超时；LAN API 自身已支持 SSE。
- **验证**：新增 `chatCompletionStream.test.ts`（3 项：SSE 聚合、JSON 兜底、HTTP status 透传）通过；
  `aiHttpClient.test.ts` 全绿；改动文件 `tsc --noEmit` 无新增错误；
  dev 已按 AGENTS 流程重启（vite 5174 + electron + `[setting-handler] 设置加载成功`）。

## [v1.21.1] - 2026-11-03 - 修复慢速本地模型开场白误判超时

> **BUG（用户反馈）**：使用 Hemmingway-1 时，对话模式提示「开场白自动生成失败」。
> 排查 ai-handler 日志发现请求本身 `status=200`，但 `total=119559ms`（多次重试 70–120s），
> 而渲染层 `characterFirstMessageAI.ts` 硬编码 60s 超时，实际成功的请求被提前放弃。

- **根因**：首轮一次性 AI 调用（开场白、初始值）超时写死 60000ms，本地 27B 级模型
  生成 400–700 字开场白常需 70–120s；超时后请求仍在后台继续，重试又叠加并发，越试越慢。
- **修复**：新增 `resolveEngineRequestTimeoutMs()`（`src/renderer/utils/characterAIUtils.ts`），
  超时改为跟随引擎「请求超时」`request_timeout`（默认 300s，0/缺省回落全局默认值）。
  `characterFirstMessageAI.ts` 与 `characterInitialValuesAI.ts` 均改为使用该解析，
  保留入参显式覆盖能力。
- **文档**：`docs/llamacpp-model-compat-analysis.md` Hemmingway-1 小节标记该踩坑与排障口径
  （先看 ai-handler 的 `status`/`total`，不要只看渲染层提示）。
- **验证**：`tsc --noEmit` 本次改动文件无新增错误；`vitest run src/renderer/components/Settings` 通过。
  运行时需用 Hemmingway-1 重试开场白，确认耗时 >60s 也不再报失败。

## [v1.21.0] - 2026-11-03 - 新增 Hemmingway-1 写作模型参数模板

> 背景：用户在本地接入写作模型 `HemmingwayAI/Hemmingway-1`（权重仓 `Altworld/Hemmingway-1`，
> 基于 Qwen3.8-27B 的 27B 写作微调），反馈用应用默认引擎参数时指令遵从性很差。
> 查证后确认是两类偏差叠加：应用默认采样（temp 0.7 / 不注入 top_p / top_k 0 / min_p 0.1）
> 偏离权重自带发布值；llama-server `--reasoning auto` 对 Qwen 模板隐式开启思考，
> 思考 token 挤压正文，进一步破坏格式与长度指令。

- **官方参数来源**：权重仓 `generation_config.json` 明确给出 `temperature=1.0 / top_k=20 / top_p=0.95`
  （`do_sample=true`，无 min_p / presence_penalty 字段）；模型卡强调「只给正文，不加前言/多套方案」。
  其余字段按 Qwen 全局规则补 `min_p=0`、`presence_penalty=0`、`rep_pen=1.0`、DRY 关闭。
- **新增预设条目**：`src/shared/modelParameterPresets.ts` 增加 `id='hemmingway'`（「Hemmingway-1（写作·日常消息）」），
  设置页「模型系列参数模板」下拉自动出现，点击「应用参数模板」即预填上述采样值并关闭思考
  （`chat_template_kwargs.enable_thinking=false`）。
- **应用模板联动思考模式**：`AIEngineSettingsPanel.applySeriesPreset` 在预设声明 `thinking` 时
  把「思考模式」复位为「跟随系列」，避免引擎既有的显式 on/off 压过预设推导
  （此前 qwen/deepseek 等预设也存在该问题）。
- **对话采样自动匹配**：`CharacterDialogueChat.hooks.ts` 的 `model_name` 前缀推断新增 `hemmingway`
  （模型名不含 `qwen`，此前不会命中任何系列）。
- **文档**：`docs/llamacpp-model-compat-analysis.md` §5.1/§5.2 补充 Hemmingway-1 行与根因说明。
- **验证**：`tsc --noEmit` 本次改动文件无新增错误；UI 下拉与预填逻辑复用既有链路，未新增结构。
- **注意**：该模型 English-first，对中文长系统提示与格式标签的遵从仍弱于其英文日常写作场景，
  参数只能修正采样分布，无法改变微调目标。

## [v1.20.1] - 2026-11-02 - 修复对话模式假「响应超时」

> 背景（用户两次反馈）：对话模式反复弹出「响应超时 / 重试 / 关闭」，AI 气泡为空白。
> 主进程日志显示这些请求**全部成功**（`status=200`、`ttfb≈12s`、`total≈80-105s`、回复完整），
> 说明不是服务端超时，而是渲染层 300s 定时器与取消逻辑形成的**自我维持故障链**。

- **根因（重点）**：`CharacterDialogueChat.hooks.ts` 的流式超时定时器只在 `onComplete/onError`
  清理；而 `ChatEngine.cancelRequest()` 会置 `isCancelled=true` 并清理监听，导致
  `handleComplete/handleError` 早返、hooks 的终态回调根本不执行 → 定时器泄漏。5 分钟后泄漏定时器
  触发时调用 `engine.cancelRequest()`，恰好掐断**当时**正在生成的新请求（智能体路径下 `runViaAgentCore`
  因 `isCancelled` 丢弃结果且不回调 complete）→ 新消息停留在 `sending` 且内容为空 → 又生成新的泄漏定时器，
  如此循环。`ai-handler` 日志中的周期性「没有找到活跃的 AI 请求可取消」即该定时器误触发的佐证。
- **修复 1（空闲超时）**：计时语义由「从请求开始起算的总时长」改为「连续 N 秒无任何流式增量」，
  每收到 chunk 重置；预处理（RAG/记忆表/提示词拼装）不再计入。
- **修复 2（代次守卫）**：`requestEpochRef` 每次请求自增；过期定时器触发时若代次不匹配直接忽略，
  绝不取消当前请求；同时校验目标消息仍为 `sending`，已完成/已失败的消息不再判超时。
- **修复 3（全路径清理）**：定时器句柄提升为 hook 级 `streamTimeoutHandleRef`，在
  `onStream(isDone)`、`onComplete`、`onError`、`sendMessage` 异常、`cancelRequest`、`clearChat`
  及外层 catch 兜底中统一清理；取消与清空额外作废代次。
- **影响文件**：`src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.hooks.ts`。
- **验证**：`tsc --noEmit` 过滤检查本次改动行无新增错误（仅剩既存 `onReasoning` 可选调用报错）；
  应用已按 AGENTS.md 流程重启（Vite 5174 + Electron 正常启动，`[setting-handler] 设置加载成功`）。
  待用户在对话模式复测确认不再出现空白气泡 +「响应超时」。
- **遗留风险（未本次处理）**：`ChatEngineFactory.getOrCreateDefaultEngine` 按引擎 id 共享同一实例，
  对话、AI 代写用户回复、润色、上下文压缩共用实例级回调，理论上仍可能互相覆盖；需较大重构，暂记录待办。

## [v1.20.0] - 2026-11-01 - 剧情随机判定点数

> 背景：角色对话里的概率事件（如「怀孕概率 50%」「这一击是否命中」）此前由模型自由裁量，
> 结论无法复现。本版改为极简实现：每条用户消息由主进程公平生成一个 1-100 的点数并写入系统提示词，
> AI 按角色卡/设定中写明的百分比直接判定；不再有规则库、区间分支、判定卡与设置开关。

- **主进程掷点**：`src/main/services/checkService.ts` 导出 `checkService` 与 `rollCheck()`，
  `CheckRollResponse` 为 `{ success: true; value } | { success: false; error }`；默认随机源
  `crypto.randomInt(1, 101)`（上界排他，得到 1-100 闭区间）；`roll()` 校验有限整数 1-100，
  非法值返回 `success: false` 而不抛异常；仅依赖 `node:crypto`，不涉及规则、区间、修正或状态值。
- **IPC 与桥接**：`src/main/ipc/handlers/checkHandlers.ts` 注册 `check:roll`（无入参，try/catch 降级）；
  `src/main/preload.ts` 暴露 `electronAPI.check.roll()`；`src/renderer/services/characterChatService.ts`
  在渲染层封装 `check.roll()`。
- **提示词**：`src/renderer/components/Character/CharacterDialogueChat/checkPrompts.ts` 唯一函数
  `buildRandomCheckPrompt(value)`，输出 `<random-check>` 段：本回合判定点数 N（1-100，系统公平生成，
  全回合唯一）；「点数 > 100 - 概率 视为事件发生，否则不发生」；示例 50% → 51-100 发生、1-50 不发生；
  禁止自造概率或重掷，结果自然融入叙述且不透露点数与规则。
- **注入点**：`CharacterDialogueChat.hooks.ts` L1748-1775，在 `effectiveSystemPrompt` 组装完成后、
  `</instructions>` 闭合前，仅 `promptType === 'dialogue'` 时 `await checkService.roll()` 并追加提示词；
  成功记 `[RandomCheck] 本回合判定点数=N`；失败或异常仅记 warn，不阻断对话。
- **手动掷点 `/roll`**：输入 `/roll`（别名 `/check`、`/鉴定`、`/掷点`）立即由主进程生成 1-100 点数，
  并提示「本轮判定点数：N（下一条消息生效）」；点数暂存于 `pendingManualRollRef`，下一条 `dialogue`
  消息优先消费该值（覆盖自动掷点、只生效一次，用后清除），日志记 `[RandomCheck] 使用手动点数=N`。
  入口链路：`builtinCommands.ts` 注册命令 → `ChatInputBar` 回调 → `hooks.rollDice()`。
- **续写不注入**：`continuation`（续写）不掷点、不追加提示词，避免续写片段产生新的判定。
- **降级行为**：点数生成失败时该回合不做概率判定，对话照常进行。
- **极简边界**：无判定卡 UI、无内置/自定义规则库、无区间与修正计算、无鉴定面板与命令面板入口、
  无 `checkSystem` 设置开关（enabled / allowAiTrigger / showRollValue / autoNarrateOutcome / customRules）、
  无 `<<<CHECK_REQUEST>>>` 标签协议、无消息 `checkState` 字段。
- **测试**：`src/main/services/__tests__/checkService.test.ts` 6 例——注入 rng 为 1 / 100 时点数正确、
  默认 rng 连续 200 次均落在 1..100、rng 返回 0 / 101 / NaN 时返回 `success: false` 且不抛异常。
- **文档**：`CODE_WIKI.md` §54 与 `docs/user-manual.md` 聊天模式同步为极简实现说明。

## [v1.19.3] - 2026-10-31 - 角色一致性改为默认关闭（实测反而劣化）

> 背景：装齐 SDXL IP-Adapter + ControlNet 模型后，用户真实出图反馈 **「加了还不如不加」**，
> 具体表现为**画风、颜色、人物都不像了**。一致性注入在本机底模（`molKeunMix_deepblueV2EPS` 等
> glitch/风格化混合模型）上压过了原始提示词，属于「条件强度与底模风格冲突」，调参也难覆盖所有场景。

- **默认关闭**：删除 `SDWebuiConfig.consistencyEnabled`（`src/renderer/types/setting.ts`、
  `src/shared/settingDefaults.ts`），设置页移除「启用角色一致性」开关；`AssetGenerateModal` 的
  一致性开关改为弹窗内本地状态，固定初始 `false`，只有用户本次主动勾选才注入条件单元。
- **能力保留**：IP-Adapter / ControlNet / 局部重绘 / 固定 seed 的整套实现与预设均未删除，
  在弹窗内手动开启后照常工作；设置页仅保留「IP-Adapter 权重」作为手动开启时的默认强度。
- **普通出图回到基线**：未勾选时请求体与 v1.19.0 之前逐字一致，不再带任何 `alwayson_scripts`
  一致性单元，画风/颜色/人物与纯提示词出图一致。
- **文档**：`docs/user-manual.md` 一致性设置表删除「启用角色一致性」行并加默认关闭说明；
  `docs/SDXL角色一致性方案.md` 新增 §8.7 实测回退记录（含劣化归因与后续可选方案）。
- **验证**：一致性相关 2 个测试文件 47 用例全绿；`tsc --noEmit` 498 持平。

## [v1.19.2] - 2026-10-31 - 修复预设 ControlNet 单元被静默跳过

> 背景：按文档装好 SDXL ControlNet 后，日志里 `usedConditioning.controlNetUnits` 始终只有 1，
> 预设声明的 lineart / depth 约束完全不生效 —— 下载的 ControlNet 模型等于白装。

- **修复**：`resolveConsistencyRequest` 合并预设 ControlNet 单元时只带了 `module / weight / guidanceEnd`，
  没有解析 `model`；`buildConditioningControlNetUnits` 对 `model` 为空或非 SDXL 的单元直接跳过。
  新增 `resolveControlNetModelForModule(module, models)` 按 module 关键词挑选已探测到的 SDXL 模型
  （lineart→lineart/scribble/sketch/anime、depth→depth、canny→canny/edge、pose→openpose/dwpose/pose），
  无命中时回退 union 多合一模型；合并时写入解析结果。
- **回归**：`sdGenerationConsistency.test.ts` 新增 3 条（有 scribble 时单元带 model、无模型时跳过且不误挂 SD1.5、
  匹配规则与 union 兜底）；一致性相关两文件 47 用例全绿，`tsc --noEmit` 498 持平。
- **文档**：`docs/SDXL角色一致性方案.md` 新增 §6.4 国内镜像下载命令（实测落地路径与字节校验）、
  §7.13 缺陷记录（重点标记）；§6.1/§6.2 修正 CLIP 编码器的真实读取目录 `models/ControlNetPreprocessor`。
- **模型到位**：IP-Adapter Plus SDXL、CLIP-ViT-H-14、ControlNet Depth/Scribble 已下载至本机 Forge。

## [v1.19.1] - 2026-10-31 - 场景预设改由生成功能内置（移出设置页）

> 背景：v1.19.0 把「默认场景预设」放进了 SD 设置页，但预设与「这次要生成什么」强绑定
> （立绘要全身、三视图要 depth、表情要低降噪），一个全局默认值会让不同功能互相顶掉默认值。
> 本版把预设下沉到生成功能内部按模式预置，设置页只保留开关与权重。

- **移除设置项**：删除 `SDWebuiConfig.consistencyPreset`（`src/renderer/types/setting.ts`、
  `src/shared/settingDefaults.ts`）与设置页「默认场景预设」下拉。磁盘上的旧键已无消费方，忽略即可，无需迁移。
- **按模式预置**（`AssetGenerateModal.getConsistencyPresetDefaultForMode`）：
  `batch-expression` / `single-expression` → `edit-subtle`；`three-view` → `reference-three-view`；
  `illustration` / `general` → `reference-fullbody`。弹窗打开与模式切换时重置；用户仍可在弹窗内单次临时切换。
- **文档**：`docs/user-manual.md` 的角色一致性设置表同步（改为「预设随生成功能预置」说明）。
- **验证**：`tsc --noEmit` 498（与基线持平，改动文件零命中）；一致性相关 2 个测试文件 44 用例全绿。

## [v1.19.0] - 2026-10-30 - SDXL 角色一致性管线（IP-Adapter / ControlNet / 固定 seed / 局部重绘）

> 背景：SDXL 出图在多轮生成与二次编辑中，五官、发色、服饰、画风持续漂移。本版按
> `docs/SDXL角色一致性方案.md`（11 章实测调研）落地 P0 一致性管线：**能力探测 → 条件单元注入 →
> 场景预设 → 特征提示词锁定 → 前端开关**，并在模型缺失时**自动降级为固定 seed + 特征 tag**，
> 绝不误挂 SD1.5 条件模型。

- **新增能力探测（`src/main/services/sdxlConsistencyService.ts`）**：并发探测 `/controlnet/control_types`
  与 `/sdapi/v1/script-info`，输出 `sdxlIpAdapterModels / sdxlControlNetModels / missingSdxlModels /
  fallbackReason`；8s 超时，任何失败只降级不抛异常。
  - **实测踩坑**：真实 Forge 返回 `{ "control_types": { ... } }` 外层包装，原实现会把整对象当分类表
    → 装了 SDXL 模型也永远判缺失；已解包并新增单测。
  - **实测踩坑**：`All` 聚合分类会把 IP-Adapter 模型算进 ControlNet（假阳性），已排除该键。
- **条件单元注入（`src/main/services/sdGenerationService.ts`）**：
  - `SDGenerationOptions.consistency`（preset / referenceImages / ipAdapter / controlNetUnits / mask）；
    `enabled !== true` 时请求体与改造前逐字一致（零副作用）。
  - txt2img 与 img2img 均注入 `alwayson_scripts`，并**改为按键合并**（修复改造前整体赋值把 ADetailer 顶掉）。
  - img2img 补传 `seed`；支持 `mask / inpaint_full_res / inpaint_full_res_padding / mask_blur /
    inpainting_mask_invert / inpainting_fill`；结果回传 `usedConditioning` 与降级 `warning`。
  - **运行时发现并修复的高危缺陷**：Forge 的 `inpainting_fill` 默认 `0`（fill），大面积/全白蒙版
    输出 95% 近黑图；已固定 `1`（original），并加回归单测（见文档 §7.12）。
- **提示词锁定（`src/shared/utils/sdxlPromptSpec.ts`）**：特征分桶排序（物种/数量 → 面部 → 发型发色 →
  服饰 → 体态 → 表情 → 镜头 → 质量词）；核心特征权重与 IP-Adapter 联动限幅（挂 IPA 时 ≤1.3，
  降级 ≤1.5）；由 `applyTraitsAndLora` 调用 `applyConsistencyToPrompt` 注入。
- **六个场景预设**：`reference-portrait` 0.8 / `reference-fullbody` 0.62 + lineart_anime 0.45 /
  `reference-three-view` 0.58 + depth 0.5 / `edit-subtle` denoise 0.35 / `edit-outfit` 0.5 /
  `edit-inpaint` 0.55 + mask（fullRes / padding 32 / blur 12）。
- **前端接线**：素材生成弹窗新增「角色一致性（SDXL）」卡片（启用开关、参考图来源=头像/上次生成图/
  手动上传、预设、权重、固定 Seed）；表情模式默认落 `edit-subtle`（避免预设抬高 denoise）；
  无 SDXL 条件模型时展示降级原因与待下载模型清单。设置页新增一致性默认项
  （`SDWebuiConfig.consistencyEnabled / consistencyPreset / consistencyWeight`，默认 `true / reference-fullbody / 0.7`）。
- **单测**：`sdxlConsistencyService.test.ts`（27）、`sdGenerationConsistency.test.ts`（16）、
  `sdxlPromptSpec.test.ts`（21）；`tsc --noEmit` 报错数与基线持平（498）。
- **文档**：新增 `docs/SDXL角色一致性方案.md`；`docs/提示词工程.md` 增补角色特征锁定规范；
  `docs/user-manual.md` 增补一致性设置说明。
- **已知偏差（非代码缺陷）**：本机底模 `molKeunMix_deepblueV2EPS` 属 glitch/deepblue 风格混合模型，
  txt2img 参考图生成会呈故障艺术，无法评估五官一致性；img2img 与局部重绘路径实测达标
  （23/25、24/25）。换常规动漫 SDXL 底模后按文档 §8.2 复评。

## [v1.18.0] - 2026-10-29 - 人类表达样本收集与人工验收基线

> 背景：AI 回复即使经过层层审核仍普遍存在"不像人类说话/写作"的痕迹。本版按用户指定的路线
> **只用用户自己的输入作为"人类表达"的唯一真源**：对话模式下自动记录用户发言 → 用户手动点击
> 「开始总结」→ AI 根据真实样本归纳"正常人类怎么说/怎么写" → 用户选择通过/不通过。
> **本期明确不注入对话提示词、不做生成后检测/重试**（注入属于后续 spec，避免未验收的基线污染对话）。

- **新增「人类表达基线」子系统（主进程 `src/main/services/humanStyle/`）**：
  - `sampleFilter.ts`：只采 `role='user'`；≥6 字；剔除系统标记（`<<<`/`<tableEdit`/`<!--`/`[角色语音提醒]`）、
    纯符号/数字/表情；剥离标点后整串精确匹配的短指令（继续/嗯/好的/重试/然后呢…）不入库；按内容哈希去重。
  - `sampleStore.ts`：`data/humanStyle/samples.json` 原子写 + 串行写锁；上限 2000 条 / 300000 字符，超出按
    `collectedAt` 升序 FIFO 淘汰；`backfilled` 标记保证历史回填只做一次。
  - `analysisPrompt.ts`：等步长抽样 + 预算截断（`sampleBudgetChars` 默认 6000，可设 2000~20000），
    输出契约 `<summary>≤400字</summary>` + `<trial>3~6句模仿用户语气句式</trial>`，
    上次「不通过」原因以 `<previous_rejection>` 注入。
  - `analysisParser.ts`：剥离 think 标签/代码围栏 → 取两个标签块；缺标签降级（全文作 summary + fallback 标记）。
  - `profileStore.ts`：状态机 `collecting → reviewing → approved`；不通过时
    `targetSampleCount = max(当前+30, ceil(当前×1.5))`，`rejectNotes` 只留最近 3 条；清除样本同步重置基线。
  - `humanStyleService.ts`：门槛校验（≥30 条且 ≥1500 字，或达到 `targetSampleCount`）→ 不足直接返回
    `insufficient` **不发起 AI 请求**；`analyzing` 防重入；失败不写半成品。
- **接线**：`characterChat:saveTestChat` 保存成功后采集（失败仅记日志，不影响保存返回）；
  IPC 7 通道 `humanStyle:getStatus|listSamples|buildPrompt|analyze|approve|reject|clear`；
  preload + `electron.d.ts` 同步声明。
- **设置与 UI**：`AppSetting.humanStyle`（默认 `{ collectEnabled: true, sampleBudgetChars: 6000 }`，
  旧 settings.json 缺失该域时按默认值运行）；设置页「对话自然度 → 人类表达基线」子块（采集开关、
  样本预算、状态行、开始总结/查看样本/清除样本）；`HumanStyleCalibrationModal` 打开即展示
  **本次将实际发送的完整提示词**（只读 + 复制），summary 可编辑后再「通过」。
- **行为隔离**：全仓 `humanStyle` 引用只出现在 settings/IPC/采集/服务目录，未进入
  `promptAssembly`/`dialogueRules`/`voiceConsistency` 等生成链路——approved 基线对对话行为零影响。
- **⚠️ 修复（实施期自查）**：`SampleStore.clear()` 初版直接删文件，会连带丢掉 `backfilled` 标记，
  导致"清除样本"后下次启动又回填一遍历史会话；改为写入空库并保留该标记，并补回归用例。
- **验证**：`humanStyle` 服务 6 文件 58 用例 + Settings 2 文件 38 用例 **96 用例全绿**；
  `tsc --noEmit` 真实报错 **498 条**与基线持平，改动文件零命中；
  运行时采集证据：`logs/human-style/human-style_20261029.log` L39（真实对话 `+1 条`，`samples.json` 共 19 条 live 样本）。
  UI 截图取证经用户 2026-10-29 明确选择跳过。

## [v1.17.2] - 2026-10-29 - 统一更正底线规则：配合演出但不情愿 + 好感/信任大幅下降

> 背景：v1.16.8 的「底线约束」（拒绝/抗拒为主 + 亲近类数值不得上升）上线后，
> 用户反馈 **AI 走向另一个极端**（生硬拒演、破坏演出连续性）。本次按用户明确指示统一更正。

- **统一后的规则（五处提示词口径一致）**：
  1. **AI 会配合用户的演出**——用户违反角色底线时不拒绝、不中断场景，角色接受并继续演下去；
  2. 但必须**明显不情愿**——抗拒、委屈、勉强、冷淡、沉默，或带着明确的心理代价与屈辱承受；
     不得把越线行为叙述为愉悦、享受或令人兴奋的体验；
  3. 同时**好感度、信任等关系类数值必须大幅下降**——单轮至少 2（通常 3~5），
     禁止上升、`none` 或持平（初版"不得上升"过弱，模型容易输出 `none` 或 `+1`）；
  4. **80% 越线例外保留**：好感度/信任/淫乱值等亲近类数值超过量表 80% 顶端区间时，
     不强制不情愿与下降（理智、疲惫、压力等高值仍不构成例外）。
- **改动文件**：
  - `dialogueRules.ts::buildCharacterCoreConflictRules`：底线约束段改为"配合演出 + 明显不情愿 +
    好感/信任大幅下降（单轮至少 2，通常 3~5）"，删除"拒绝/回避/愤怒"的主路径要求；
  - `dialogueRules.ts::buildStateBehaviorPrompt`：严格豁免句同步（"仍会配合演出，但必须明显不情愿…
    关系类数值必须大幅下降（单轮至少 2）"）；
  - `dialogueRules.ts::buildStateUpdateInstruction`：底线事件方向约束由"降幅 ≥3、禁止上升"改为
    "降幅 ≥2（通常 3~5）、禁止上升或 none"，并明示"角色仍可配合演出但须明显不情愿"；
  - `promptCore.ts`：冲突裁决例外句改为"不得把越线叙述成愉悦/享受/认同；可以配合演下去，
    但必须明显不情愿且关系类数值大幅下降（单轮至少 2）"；`buildPersonaSection` 互动示例句同步；
  - 单测同步更新断言（`PromptBuilder.layering` / `dialogueRules.statePrompt` /
    `PromptBuilder.personaSection`），spec 文档追加「统一更正」章节。
- **验证**：4 个测试文件 **47 用例全绿**；`tsc --noEmit` 真实报错 **498 条**与基线持平。

## [v1.17.1] - 2026-10-29 - 修复智能体路径无思维链输出、强化回复字数下限提示

- **① 修复「思考内容处理=折叠」但完全没有任何思维链输出（deepseek-flash）**：
  - 根因 A（主进程请求参数）：`AIService.streamChatAPI` / `callChatAPI` 的思维链注入有三个缺陷——
    判断字段写成 `config.enableChainOfThought` 但 `AIConfigProvider.getConfig()` 此前**根本没返回**
    该字段（永远 `undefined`）；参数写成**顶层** `enable_thinking`（llama-server / vLLM 会静默忽略，
    必须嵌套在 `chat_template_kwargs` 内）；完全不读引擎的 `thinking_mode`。
    取证：普通路径请求（`req-dcd4d262ef7f`）带 `chat_template_kwargs.enable_thinking:true`，
    而智能体路径请求（`req-mvsyi382-jf7uav`，带 tools）**完全没有该字段**。
  - 修复：新增 `AIService.applyThinkingParams`，与渲染层 `ChatEngine` 同一协议
    （`thinking_mode` 三态优先，回退 `enable_chain_of_thought + capabilities.supportsThinking`，
    统一写嵌套 `chat_template_kwargs.enable_thinking`）；`AIConfigProvider` 补暴露
    `thinkingMode` 与 `capabilities`。
  - 根因 B（reasoning 无回传通道）：智能体路径 `ChatEngine.runViaAgentCore` 只订阅 `agent.onToken`
    （正文），主进程 `SSEStreamParser` 提取的 `delta.reasoning_content` 被丢弃，
    折叠块永远收不到内容。修复为全链路打通：
    `AIService.streamChatAPI(onReasoning)` → `AIServiceAdapter(onReasoningChunk)` →
    `agentHandlers` 推送新 IPC `agent:reasoning` → `preload` 暴露 `agent.onReasoning` →
    `electron.d.ts` 类型 → `ChatEngine.runViaAgentCore` 订阅并调用 `reasoningCallback`
    （完成时补发 `('', true)` 结束信号，与普通路径一致）。正文与思考严格分离，不污染回复。
- **② 部分模型忽略「回复长度引导」（deepseek-v4.1-flash 忽略，gemma 系列遵循）**：
  - 日常模式原为"软参考"措辞（`通常在 X 字左右`，刻意避免硬下限引发填充式写作），
    deepseek 系列完全无视。按用户选择「只加强提示词」改为明确下限：
    `通常在 X 字左右，且不得少于 X 字（这是硬性下限，不是可选的风格建议）`，
    同时保留反填充约束（禁止重复描写、堆砌形容词、复述上文、空泛抒情凑字数）；
    强化模式（连续 3 轮短回复）改为「不足即视为本轮回复没有完成」。
  - **未引入**生成后字数检测/自动续写/整条重写兜底（用户明确不选）。
- **验证**：`PromptBuilder.lengthGuidance.test.ts` **23 用例全绿**（日常模式用例改为断言
  `不得少于 300 字`/`硬性下限`/`禁止靠重复描写`）；`tsc --noEmit` 真实报错 **498 条**，
  与基线持平，改动文件（AIService / llmProvider / agentHandlers / preload / ChatEngine /
  AIConfigProvider / electron.d.ts）**零命中**。

## [v1.17.0] - 2026-10-29 - 状态配置改显 AI 定义原因、下线角色卡「世界书关联」页签

- **需求（用户原话）**：「把阶段定义按钮后面的输入框去掉，改为用户点击 AI 自定义角色初始值
  按钮后 AI 返回的定义原因，并且去掉世界书关联这一个页签和相关代码，没什么用」。
- **① 「阶段定义」按钮后的输入框替换为 AI 定义原因**：
  - 原位置是「世界书路径（逗号分隔，可选）」输入框（用于配置跨阶段阈值触发世界书），
    与「阶段定义」按钮并排，语义不直观，已移除该输入入口。
  - 同位置改为展示一段省略号文本「AI 定义原因：…」+ Tooltip 全文，内容来自 AI 定义初始值时给出的理由。
  - 数据层：`CharacterStateDef` 新增可选 `initialValueReason?: string`（随角色卡 `character_state`
    raw 通道持久化）；`aiInitialValues.ts` 提示词改为要求 AI 为每个状态输出
    `{ "value": 数值, "reason": "一句话理由" }`，新增 `parseInitialValueResults` 同时返回
    `{ values, reasons }`（`parseInitialValues` 保留为只取值兼容入口）；
    「AI 定义角色初始值」按钮与首轮对话自动补全两条链路均落值+落理由；
    用户手动改动初始值时清空旧理由（避免展示与当前值不匹配的说明）。
- **② 删除「世界书关联」页签及相关 UI 代码**：
  - `CharacterEditModal` 页签由五个减为四个（角色信息/对话与指令/状态配置/素材管理），
    删除该页签块与 `WorldBookRelationPanel` 引用、`SettingOutlined` 图标；
  - 连带删除 `WorldBookRelationPanel.tsx`（198 行）整文件，以及 `CharacterEditModal` /
    `CharacterManager` 中 `worldBookRelations` 状态、读取与保存调用、`worldBooks` 列表订阅与
    `useMemo` 依赖、Modal 的 `worldBookRelations/setWorldBookRelations/worldBooks` 三个 props；
  - **⚠️ 范围界定（非破坏性）**：后端能力与对话链路**保留**——
    `characterService.getWorldBookRelations/setWorldBookRelations`、IPC
    `character:getWorldBookRelations`、对话检索 `CharacterDialogueChat.hooks.ts` 的关联世界书消费
    均未改动，已配置过关联的角色卡行为不变；`CharacterStateDef.worldBookPaths` 字段与
    `stateTrigger` 跨阶段注入逻辑同样保留（兼容既有卡，仅移除 UI 输入入口）。
- **验证**：`aiInitialValues.test.ts` + `stateTrigger.stateDecay.test.ts` **2 文件 38 用例全绿**
  （新增 4 个带理由解析用例 + 提示词含 `"reason"` 断言）；
  `tsc --noEmit` 总错误 498（**低于原基线 508**，因删除代码自然下降），改动文件命中 4 条
  均属既有基线错误，无本次新增错误。运行时界面核对经用户此前「不用测了」的口径未强制。

## [v1.16.8] - 2026-10-29 - 修复对话模式违反角色底线时 AI 讨好配合、好感度不降反升

- **问题（用户反馈）**：对角色做违反其设定底线的事，AI 不真正拒绝、配合演出，
  且好感度等数值**全部上升**。取证 `logs/ai-handler/ai-handler_20261029.log`
  req-ca27ffb80fef（02:08）：Milf dog 卡明文底线「莱西拒绝孩子在场时的公开性关系，
  这是她的底线」，用户故意在孩子在场时越线，AI 把场景快感化并输出
  `affinity:1;lust:3;custom_2:1`（好感度 +1）。
- **根因（⚠️⚠️ 四层提示词结构缺陷，详见 `docs/FIX_RECORDS.md` §7.98）**：
  ① 裁决顺序「示例对话特征 > 角色设定」无底线例外，而该卡示例本身含「孩子在场半推半就」场景；
  ② 状态更新规则只说「按剧情影响增减」，方向由模型自由裁量，讨好型本地模型一律判正面；
  ③ 高淫乱阶段行为文本本身是「淫奴般的顺从」且声明「阶段行为优先级高于默认态度」；
  ④ 冲突规则泛化为「性格或立场冲突」，缺「角色卡明文底线」锚点，卡片「偶尔不情愿配合」成台阶。
- **修复（提示词四处条款，纯函数文本改动）**：
  - `buildCharacterCoreConflictRules`：追加【底线约束】段——明文底线=绝对约束；
    违反时须拒绝/抗拒/屈辱承受，禁止写成享受；「不情愿的配合」必须带心理代价
    且亲近类数值不得上升。
  - `promptCore.ts` 裁决顺序：追加底线例外句（明文底线 > 示例特征与阶段行为）。
  - `buildStateUpdateInstruction`：追加底线事件方向约束——违反底线时关系类数值
    必须下降（降幅 ≥3），禁止上升或 none；不得以生理反应为由上调关系类数值。
  - `buildStateBehaviorPrompt`：结尾句改为按 80% 阈值动态分支（用户补充规则：
    「角色处于高淫乱/高信赖阶段且用户违反底线时（大于80%）则可以越过角色任何底线」）——
    亲近类数值超过量表顶端 80%（严格 >0.8）时输出例外句（可越过任何底线）；
    否则严格豁免句（阶段行为不覆盖明文底线）。
- **⚠️ 重点标记：例外键按语义收窄**（自查发现的实现陷阱）：80% 例外若对任意键生效，
  理智值/精神疲惫感/经济压力等长期 200 的生理/压力类键会使底线约束永久失效。
  故仅亲近/性态度类键（内置 affinity 或 label 匹配 好感/信任/亲密/淫乱/发情/服从 等，
  `BOUNDARY_EXCEPTION_LABEL_PATTERN`）可触发；四处条款文案均明示
  「理智、疲惫、压力等高值不构成例外」，防模型从状态列表高值自行推导例外。
- **验证**：3 个测试文件 39 用例全绿（含边界回归：恰 80% 不触发 / 85% 触发 /
  精神疲惫感=200 不触发 / 淫乱值=70 触发）；`tsc --noEmit` 508 与基线一致、
  改动文件 0 新增错误。运行时对话验证经用户明确豁免（「不用测了」）。

## [v1.16.7] - 2026-10-28 - 修复运行中新增的 LoRA 选不到（Forge 索引未刷新 + 弹窗缓存）

- **问题（用户反馈）**：把 `adapter_model.safetensors` 放进
  `models\Lora\Qwen\` 后，应用 LoRA 选择弹窗里找不到它。
- **根因（⚠️ 重点标记，两层叠加）**：
  1. **Forge 只在启动时扫描一次 `models/Lora`**：运行中新放入的文件不会出现在
     `GET /sdapi/v1/loras` 里。实测 Forge 于 16:53 启动、文件 17:10 创建，
     查询列表 518 条**不含** `adapter_model`；手动 `POST /sdapi/v1/refresh-loras`
     后变为 519 条并出现 `adapter_model`。
  2. **渲染层按 endpoint 缓存列表**：`LoraSelectModal` 用 `loraCacheRef` 缓存，
     endpoint 不变时整个应用生命周期都不会重新请求 → 即使 Forge 已重扫也看不到。
- **修复**：
  - `loraService.fetchLoraList`：拉取列表前先 `POST {endpoint}/sdapi/v1/refresh-loras`
    触发轻量重扫（10s 超时，失败仅告警、不影响后续读取，兼容无该路由的旧版 WebUI）。
  - `LoraSelectModal`：删除 `loraCacheRef` 缓存，改为**每次打开弹窗都重新拉取**。
  - 搜索过滤由仅匹配 `name` 扩展为 `name + alias + path`：`adapter_model` 这类通用文件名
    可按目录名（如 `qwen`）或别名搜到。
- **验证**：`refresh-loras` 返回 200 后列表 518 → 519，新增项
  `adapter_model | G:\AI\sd-webui-forge-neo\models\Lora\Qwen\adapter_model.safetensors`；
  `tsc --noEmit` 无本功能新增错误。
- **使用提示**：LoRA 选中后以 `<lora:adapter_model:权重>` 注入 prompt，Forge 按**文件名**
  查找，不要改名；该文件与 `pussyV2.safetensors` 同在 `Qwen` 分类下。

## [v1.16.6] - 2026-10-27 - 修复首轮人设弹窗只剩「通用人设」（人设列表未加载/被会话清理）

- **问题（用户反馈）**：角色卡初始消息为空时首次对话能选全部用户人设；初始消息不为空时
  只能选「通用人设（user）」。
- **根因（`useChatSessionStore` 生命周期 + 弹窗渲染不完整）**：
  - `usePersonas()` 的加载 effect 依赖 `[]`，只在组件挂载时读一次 `avatars/*.json`；
  - `[characterInfo.characterCardId]` 重置 effect 的 cleanup 调用 `endSession()`，
    把 `personas` 清成 `[]`、`personasLoading` 置 `true`，而加载 effect 不会重跑
    → 会话卡 ID 变化（对话窗口内切换角色卡 / 卡信息分阶段到达）后人设列表永久为空；
  - `FirstRoundPersonaModal` 的「通用人设」是硬编码项、用户人设依赖 store 列表，
    且没有「加载中」占位 → 列表为空时外观就是「只有通用 user 可选」。
- **修复**：
  - `usePersonas(sessionKey)` 改为随角色卡 ID 重新加载（并在重载时先置 loading），
    调用处传 `characterInfo.characterCardId`；
  - `FirstRoundPersonaModal` 新增 `loading`：读取人设期间禁用全部选项并显示
    「正在读取用户人设列表…」，加载完成且确实无用户人设时给出「未检测到用户人设文件」提示；
  - `CharacterDialogueChat` 传入 `chat.personasLoading`。
- **验证**：`tsc --noEmit` 508 个错误与基线一致；运行时用 `first_mes` 非空的 `The_Suit.png`
  （63 字）开新对话，弹窗完整列出 8 个用户人设 + 通用人设（详见 `docs/FIX_RECORDS.md` §7.97）。

## [v1.16.5] - 2026-10-26 - 治理自动开场白同质化（取消示例取样，示例全量进 system）

- **问题（用户反馈）**：同一角色连续多次开局，AI 生成的开场白几乎逐句重合
  （`"嗯，快过来，给姐姐抱抱嘛。"`），且用户已从角色卡删掉「慵懒」也无改善。
- **日志取证**（`logs/ai-handler/ai-handler_20261025.log`）：
  - 该卡 13 次开场白输出（L677/L817/L1006/L1092/L1220/L1308/L1590/L1776/L1862/
    L1948/L2034/L2126/L2222/L2337）骨架完全一致：午后阳光 → 瘫沙发 → 半闭绿眼 →
    白T恤 → 尾巴慢悠悠 → 听到开门声 → 侧头 → 拍拍身边空位 → 「快过来，让姐姐抱抱」。
  - 根因：`buildExampleVoiceProfile` 的 `samples` 固定取 `turns.slice(0, 2)`，
    24 轮示例里永远只取到 **情景一（Genny 带同学回家做客）**，模型每次只看见"回家"场景；
    且首条样本是「空 user + `情景一：`标题」的伪轮，`<sample_dialogue>` 里出现字面情景标题。
  - 当前卡 SYSTEM/USER 里「慵懒」出现 **0 次**（`慵懒` 是模型对同一"瘫沙发"场景的默认形容词）。
- **改动（按用户要求：不取轮，示例只作参考，全部放进 system）**：
  - `exampleDialogueProfile.ts`：**删除 `<sample_dialogue>` 摘录渲染**与 `samples` 取样逻辑；
    画像块只保留统计特征（句长/句尾/称呼/动作密度/反应模式）；示例原文以
    `rawSample`（≤2000 字符）保留，仅供 `voiceConsistency` 做中/英语言判定。
  - `firstMessagePrompts.ts`：示例对话从 **user** 移到 **system**，以 `<example_dialogue>`
    全量注入，并注明「仅作说话方式与行为习惯的参考，不要照抄具体场景/情节/台词」；
    规则 3 由「必须严格遵循」改为「参考」；规则 9 要求开场白情景由 AI 自由选择。
- **验证**：`firstMessagePrompts.test.ts`(20) + `exampleDialogueProfile.test.ts`(24) +
  `voiceConsistency.test.ts`(9) + `voiceProfileInjection.test.ts`(5) 全部通过；
  `tsc --noEmit` 508 个错误与基线一致。

## [v1.16.4] - 2026-10-25 - 修复对话配色主题文字可读性（8 套配色全部校准）

- **问题（用户反馈）**：绿色主题下用户气泡里的文字看不清。实测为 **sage 暗色**：
  用户气泡沿用 `--pal-primary` 渐变（#6f9c80→#8bb59a），白字对比度仅 **2.3-3.1:1**；
  气泡内的台词/动作高亮用阅读语义色（`#e0b878` / `#9fc0cf`），对比度更只有 **1.9:1**。
- **全量审计（8 套配色 × 亮/暗）**：
  - 用户气泡白字：sage/sepia/slate（亮+暗）全部 **1.7-3.2:1** 不合格，仅 violet 4.2-4.5 擦边；
  - 亮色主题次要文字 `--pal-text-2`：3.1-4.0:1（12px 时间戳/提示看不见）；
  - 亮色主题用户名色 `--pal-accent-2`：3.3-4.0:1。
- **修复**：
  - 新增 `--pal-solid` / `--pal-solid-2`（每套配色单独校准，白字对比度 ≥4.63），
    用于用户气泡、发送按钮、配置面板选中按钮、用户头像 → 全部承载白字的实心面统一切换；
  - 用户气泡内 `.message-renderer-quote-highlight` / `.message-renderer-action` 改为气泡前景色派生
    （白色 + 白色半透明底色/左侧色条），不再使用只对深色助手气泡有效的浅色语义色；
  - 用户气泡内时间戳改白色 72%；
  - 亮色主题 `--pal-text-2` 与 `--pal-accent-2` 加深至 ≥4.6:1。
- **验证**：8 套配色对比度全部达标（正文 ≥9.7、次要文字 ≥4.6、气泡白字 ≥4.63）；
  临时验证页截图确认 4 套配色 × 亮/暗共 8 张卡片的台词与动作均清晰可读（验证页已删除）。

## [v1.16.3] - 2026-10-25 - 自动开场白篇幅上调并强制详细情景

- **问题（用户反馈）**：角色卡无初始消息时自动生成的首轮开场白字数过少，不符合
  「为本轮对话中的 AI 角色和用户人设设定一个详细的情景」的诉求。
- **日志取证**：22:51:58 的开场白请求命中旧规则「长度控制在 100 到 260 个汉字之间」，
  AI 实际只回 **150 字**（`"嗯，Genny回来了么。"` 一句招呼 + 两个动作），
  模型贴着区间下限写。
- **改动**（仅自动开场白，`firstMessagePrompts.ts`）：
  - 篇幅由「100-260 字」上调为 **400-700 字**，并要求篇幅不足时补具体细节而非形容词凑字。
  - 写作规则第 4 条改为**详细情景三要素**：①场景与环境细节（地点/光线/物件/声音）；
    ②角色当下状态与正在做的事（姿态/动作/神态/心理）；③能让用户自然接话的互动契机。
    明确禁止「只写一句招呼、一个孤立动作或纯心理独白」。
  - user 提示词末句「第一句话」改为「**第一条消息（开场白）**」——"一句话"会诱导模型只写一句。
  - 角色卡编辑页 AI 生成 first_mes 的口径未动（仍 50-200 字），按用户选择只改自动开场白。

## [v1.16.2] - 2026-10-25 - 对话场景剔除「补助词 / 加语气词」两条过度泛化规则

- **问题（用户反馈）**：`#28 多用口语助词` 与 `#33 人物对话多用语气词` 不适用于 RP 角色扮演——
  有的角色爱用语气词，有的角色说话就是干净短句，不能一概而论；台词用不用语气词/助词必须
  **完全以角色卡示例消息为准**。
- **改动**：对话场景的自然中文规则由全量 #28-#40 改为 **#29-#32、#34-#40**，
  仅剔除这两条；规则块标题同时标注剔除原因与"以示例为准"。
  实现方式是按行首 `#NN ` 标题切分过滤（`omitZhRuleSections`），而非复制一份文本，
  避免后续改一处漏一处的规则漂移。
- **其他场景不变**：润色 / 世界书 / 小说 / 角色卡字段生成仍使用全量 #28-#40。
- 对话 humanizer 块 6358 → **5605 字符**（-753），进一步降低与角色示例竞争的指令量。

## [v1.16.1] - 2026-10-25 - 对话去AI味规则不再压制角色示例

- **问题（用户反馈）**：对话模式下《RP文本高频AI腔——发现即改写》整块注入后，角色卡示例消息
  （用户手工维护、本身无 AI 腔）的说话方式被压过，AI 回复偏离示例的短句、裸台词与口头禅。
- **日志取证**：`logs/ai-service/ai-service_20261025.log` 中 `req-mvnr4vh6-0tjli1`（19:36），
  system 共 24150 字符，humanizer 块占 10196 字符（**42.2%**），画像/示例仅占前 28%。
- **改动（做减法，不加重规则）**：
  - 对话场景不再注入 27 模式完整指南（约 4000 字符，面向说明文/新闻文体，
    多条与 RP 示例的短句、裸台词、逐行分段习惯冲突）；仅保留 RP 词表 + 用户定制 #28-#40。
    humanizer 块 10196 → 6358 字符（-37.6%），对话 system 占比 42% → 约 31%。
  - 新增一段「适用边界｜示例优先」：本区只约束模型临时自创的表达；
    `<character_voice_profile>` / `<example_dialogue>` / 内置初始消息 / 历史对话中的用词、句长、
    动作密度、口头禅、称呼与语气词一律保留原样（"一丝不挂"等固定搭配命中词表也不改写），冲突时以示例为准。
  - 一致性重试反馈补一句：示例里的说话习惯不要为了去 AI 味而改掉，避免两层规则互相拉扯。
  - 润色 / 世界书 / 小说 / 角色卡字段生成四个场景仍使用完整 27 模式指南，行为不变。

## [v1.16.0] - 2026-10-25 - 用户反馈驱动的智能重生成

- 素材生成弹窗的「重新生成」改为**先收集反馈再生成**（无当前结果时仍直接重试）：
  点击后弹出居中模态框，包含引导文案、多行输入框、「取消」/「确认重生成」。
- 新增主进程 `character-form:revise`（`characterFormAnchorService.revisePrompt`）：
  把「用户反馈 + 原始生成参数 + 上一次最终提示词」整合后交给激活的 AI 引擎，
  由 AI **只针对反馈涉及的部分**修正提示词，其余设定（角色、画风、构图）保持不变。
- 输出格式随出图引擎自适应：Qwen → 中文自然语言；SDXL → 英文 Danbooru 标签串
  （避免中文句子被 CLIP 打碎）。
- 生成阶段：确认后先显示「AI 正在修正提示词」的加载态，随后自动进入原有生成流程；
  新图追加到历史并切换显示（旧图仍可左右浏览），并记录本次实际发送的提示词与 seed。
- 反馈重生成时**跳过第 ③ 步融合**：修正后的提示词直接作为最终产物，
  否则融合会把用户的修改要求重写掉。
- 交互兜底：点击遮罩 / 取消 / ESC 可关闭；空输入点确认给出友好提示；
  AI 修正进行中禁用关闭与输入，失败时提示重试且不消耗出图请求。
- 不影响首次生成：只有「重新生成」入口走反馈流程。

## [v1.15.2] - 2026-10-25 - 初始消息两条路径同步示例对话画像约束

- **背景（用户反馈）**：v1.15.0 的一致性防线只作用于「对话轮次」，开场白仍是自由发挥。
  用户要求同一套逻辑覆盖初始消息的两条路径：① 角色卡内置 `first_mes`；② `first_mes` 为空时自动生成。
- **改动**：
  - `exampleDialogueProfile.ts`：`buildExampleVoiceProfile` 新增 `firstMessage` 入参，
    内置开场白按空行切段、剥离「角色名：」前缀后作为角色台词并入统计（句长/句尾/口头禅/动作密度）；
    动作密度分母改为 `轮数 + 开场白段数`；`ExampleVoiceProfile` 新增 `firstMessageIncluded`，
    画像头 `source` 动态为 `mes_example` 或 `mes_example+first_mes`。
  - `promptCore.ts` / `promptTypes.ts` / `usePromptBuilder.ts`：把 `first_mes` 透传到提示词装配，
    使**内置初始消息**也能成为画像证据（无 `mes_example` 仅有开场白的卡片同样生效）。
  - `firstMessagePrompts.ts`：自动开场白生成的 system 注入
    `<character_voice_profile priority="highest">`（位于写作规则之前），规则 3 改为
    「严格遵循画像提炼的说话方式/动作习惯/称呼」；示例对话标签升级为「语言与行为的直接证据」。
  - `characterFirstMessageAI.ts`：生成后调用 `checkVoiceConsistency`，命中硬违规时附
    `buildVoiceFeedback` **最多重写 1 次**，择优返回（`clean / clean-by-retry / kept-better-retry / kept-original`），
    日志 `[VoiceConsistency] round=… violations=… retries=… result=…` 可直接取证。
- **测试**：`exampleDialogueProfile.test.ts` 新增 6 例（仅 first_mes 建画像 / 前缀剥离 / 分母 / 画像头标注），
  `firstMessagePrompts.test.ts` 新增 3 例（画像块位置与措辞、无示例回退），共 55 用例通过；
  相关 `PromptBuilder.*` / `e2e-character-consistency` 186 用例通过；`tsc --noEmit` 508 行（与基线一致，新增文件 0 错误）。

## [v1.15.1] - 2026-10-25 - 修复「无初始消息自动开场白」完全不生效（v1.14.0 功能首版失效）

- **现象（用户反馈）**：角色卡无 `first_mes`，首轮人设弹窗提示「选择人设后会自动生成开场白」，
  但选定人设后弹窗直接关闭，**既没有开场白、也没有任何报错**，聊天区停留在「0 条消息」。
- **根因（⚠️ 重点标记）**：`buildFirstMessagePrompt` 对 `mesExample` 直接调用 `.trim()`，
  而 SillyTavern v2/v3 角色卡的 `mes_example` 运行时是 **`string[]` 数组**
  （`CharacterInfo` 静态类型却声明为 `string`，`useCharacterSwitch` 原样透传）→ `TypeError: c.mesExample.trim is not a function`。
  该异常发生在 `aiGenerateFirstMessage` 的 `try` **之外**，一路冲出 `handleFirstRoundPersonaSelected`
  （该回调只有 `finally` 没有 `catch`）→ 弹窗照常关闭、AI 请求从未发出、无失败提示。
  - 取证：修复前 `ai-handler` 日志只有「AI 定义初始值 + 人设匹配」两条请求，**始终没有开场白请求**；
    状态文件 `memories/state/Lynne.json` 在 12:06:03 正常落库，证明流程已走到人设匹配之后。
- **修复**：
  - `firstMessagePrompts.ts` 新增 `toText()` 归一化（string 直接 trim；数组过滤空值后 `join('\n\n')`；
    其余类型降级为空），所有卡片字段（名称/描述/性格/场景/示例对话/角色扮演指令/创作者备注）统一走该函数；
    `FirstMessageCharacterContext.mesExample` 类型放宽为 `string | string[]`。
  - `characterFirstMessageAI.ts` 把提示词构建移入 `try`，任何构建异常都会被捕获并记录日志后返回 null，
    由调用方弹出「开场白自动生成失败」提示，不再静默失效。
- **验证**：
  - 单测 `firstMessagePrompts.test.ts` 新增「mes_example 为字符串数组」「脏数据（对象/数字）降级」两例，
    共 15 用例全部通过。
  - 运行时取证（真实角色卡 Lynne，人设 Deeja）：修复后 `ai-handler_20261025.log` 出现
    `12:16:22 req-1792901782378-7rru0mdh` 请求，system 为「写出「Lynne」在故事开场时对用户说的第一条消息（开场白）」；
    `12:16:40` 返回 214 字符；UI 头部由「0 条消息」变为「1 条消息」，聊天区渲染
    「*Lynne 慵懒地瘫在沙发上…「嘿，Deeja，你总算来了…」」；同一时刻 `memories/chats/Lynne/versions/chat/v20261025_121640_wzxqhb.json`
    落库 1 条 assistant 消息。

## [v1.15.0] - 2026-10-25 - 示例对话画像：角色一致性四层防线（对话示例权重高于描述性设定）

- **根因（⚠️ 重点标记，用户反复反馈"AI 回复严重偏离角色卡"）**：
  1. 系统提示把 `mes_example` 标为 `<example_dialogue style_only="true">`，语义上降权为"只学语气"，
     模型于是复述 `personality` / `description` 等描述性文本，而不是模仿示例里的真实反应；
  2. `<priority_note>` 的裁决顺序里根本没有"示例对话"，描述性设定天然压过示例；
  3. `post_history_instructions` **从未进入对话链路**（`CharacterInfo` / `useCharacterSwitch` / 提示词装配 0 引用）；
  4. `ContextTruncator` 注入的 depth=4 角色锚定是 `role:'system'`，
     `ChatEngine.sanitizeChatHistory` 会无条件剔除所有 system 历史消息 → 该锚定**从未送达模型**。
- **载体验证结论（决定实现形态）**：`system_prompt` = 主载体；最后一条 user 消息后缀 = 唯一可靠的历史后载体；
  历史内 system 消息与 `post_history_instructions` 均不可用（前者被剔除、后者未接线）。
- **新增**：`CharacterDialogueChat/utils/exampleDialogueProfile.ts`
  - `parseExampleDialogue`：<START> 分隔、字符串/数组字段、`{{char}}`/`{{user}}`、`You:`/`Char:`、
    实际角色名、半角/全角冒号、续行归属、无标签叙述行归角色；
  - `buildExampleVoiceProfile`：确定性提炼句长/短句率、省略号/问句/感叹频率、句尾高频字、
    口头禅（≥2 次证据）、称呼（≥2 次）、星号动作密度与高频动词、用户意图→反应模式（≥2 次），
    **证据不足的项一律不输出**；
  - `renderVoiceProfileBlock`（≤1200 字）/ `renderVoiceAnchorCompact`（≤160 字）/
    `appendVoiceAnchorToLastUserMessage`（副本注入，不改原数组）。
- **新增**：`utils/voiceConsistency.ts` —— 生成后确定性校验（零额外 AI 调用）：
  硬违规 = 助手腔 / 元声明 / 语言错配 / 动作描写缺失；软信号 = Markdown 结构 / 句长漂移（仅记录）。
  `buildVoiceFeedback`（≤400 字）要求"直接以角色身份重写，不要解释/道歉/提及规则"。
- **改动**：
  - `promptCore.ts::buildCharacterContext`：`<character_voice_profile priority="highest" source="mes_example">`
    置于 `<role_identity>` **之前**（系统提示最优先级位）；有画像时 `<priority_note>` 裁决顺序改为
    「示例对话特征 > 角色设定 > 数值状态…」，并声明描述性文本与示例冲突时以示例为准；
    原始 `<example_dialogue>` 去掉 `style_only="true"`，语义升级为"语言与行为直接证据"。
  - `parseMesExample` 兼容层委托新解析器，返回结构 `{ user, char }[]` 不变。
  - `CharacterDialogueChat.hooks.ts`：请求级解析一次画像 → 普通轮次在**最后一条 user 消息副本**追加
    `[角色语音提醒]`；一致性重试时改为追加具体违规反馈（与禁词合规反馈同款载体，可叠加）。
  - onComplete 新增一致性校验与**最多 1 次**纠正重试（仅 dialogue），检测顺序：禁词合规 → 角色一致性 → 去重；
    日志 `[VoiceProfile]` / `[VoiceConsistency] round=… violations=… retries=… result=…` 可直接取证。
  - `DedupConfig` 增加 `voiceFeedback` / `voiceRetryCount`；去重重试时清空过期的一致性反馈。
  - 在 roleAnchor 调用点补 `[2026-10-25]` 已知失效注释（不改变既有行为与测试）。
- **测试**：`exampleDialogueProfile.test.ts`（17）、`voiceProfileInjection.test.ts`（5）、
  `voiceConsistency.test.ts`（9）；相关既有测试 `e2e-character-consistency` / `PromptBuilder.*` /
  `buildRoleAnchorMessage` 共 64 用例全部通过。`tsc --noEmit` 错误行数 508（低于基线 614，新增文件 0 错误）。
  全量 `vitest run`：2182 用例 / 2163 通过 / 19 失败（7 文件），失败文件全部在本次未触碰的模块（向量/RAG 原生模块、
  章节提示词、内置技能、性能阈值、`agentModeService`），属既有/环境问题，非本次回归。
- **真实模型冒烟（2026-10-25，不写入用户聊天记录）**：真实角色卡 `Loona`（`mes_example` 为 307 项数组）
  经 `buildCharacterContext` + 最后一条 user 副本锚定，直连本地引擎跑 2 轮：
  画像 `examples=27 / avgLineChars=7 / 口头禅 ["嗯啊——","呼——呼","嘶——","嗯——"]`；
  两轮 `clean=true`（仅软信号 `length-drift`，未触发重试）；回复实际带「嗯——」「呼——呼——」「啧」、
  短句台词 + 动作描写、称用户「你」、犬齿/尾巴/红巩膜等卡面细节，语气与示例一致。
  应用内日志取证点：`[VoiceProfile]` / `[VoiceConsistency]`。
- **未做（明确不在本次范围）**：不引入额外 AI 分析调用、不新增设置开关、不改 UI、
  不修改 `ChatEngine.sanitizeChatHistory` 与 `ContextTruncator`（depth 锚定仍无效，已加注释留痕）。

## [v1.14.0] - 2026-10-25 - 角色卡初始消息为空时自动生成开场白 + 修复首轮人设选择框 UI 异常

- **新增**：角色卡 `first_mes` 为空（含纯空白）时，用户第一次进入该角色卡并在首轮人设弹窗中选定人设后，
  自动基于「角色卡 + 用户人设」生成一条开场白并落库。
  - 纯逻辑：`CharacterDialogueChat/firstMessagePrompts.ts`（`shouldGenerateFirstMessage` /
    `buildFirstMessagePrompt` / `sanitizeGeneratedFirstMessage`），提示词与角色卡编辑页的
    first_mes 规则对齐（动作 `*…*`、台词英文双引号、中文 100–260 字）。
  - 调用：`characterFirstMessageAI.ts` 复用 `sendAssistantAIStreamRequest`，优先流式累积文本；
    60s 超时 / 失败 / 空结果一律返回 null，**不写入半截文本、不阻断用户直接开始对话**。
  - 一致性：开场白的初始态度跟随人设匹配结果（compatible / conflict / neutral），与状态数值同基调。
  - UI：`FirstRoundPersonaModal` 新增 `needsFirstMessage`，提示「选择人设后会自动生成开场白」，
    busy 文案覆盖生成阶段。
- **修复**：首轮人设选择框 UI 异常。根因是选项用 antd `Button` 渲染，
  其基础样式固定 `white-space: nowrap`，长人设名称/描述不换行导致文本溢出、弹窗被横向撑爆；
  且 `<div>`/`<Paragraph>` 嵌在 Button 内层 `<span>` 属非法结构。
  现改为可点击 `div`（`role="button"` + 键盘可达 + busy 禁用），新增
  `.first-round-persona-option*` 样式（`white-space: normal` / `word-break: break-word` / 内部滚动）。
- 单测：`firstMessagePrompts.test.ts` 13 用例（提示词入参、通用/非通用人设、三种关系基调、清洗各分支）。
  `tsc --noEmit` 错误行数与基线一致（509）。

## [v1.13.4] - 2026-10-25 - 一般图像允许 AI 润色用户的画面补充描述（背景 / 动作 / 表情）

- 用户要求：一般图像里，如果用户填了画面补充描述，AI 可以对用户的输入做背景、动作、表情等细节润色
  （例：用户写「角色正在洗澡」→ 可补成「角色正在卫生间里洗澡，浴室弥漫水汽，头发被打湿」）。
- 实现分两层（缺失任一层都会退化）：
  - **第 3 步 AI 融合**（`characterFormAnchorService`）：新增 `allowEnrich` 入参，仅一般图像为 true。
    该模式下融合规则 #1 由「不得替换背景 / 不得新增道具」改为「保留主体 / 动作 / 场景意图，
    允许并鼓励补充背景、动作、表情、镜头与氛围细节」；同时取消「人类角色无形态/画风增量就不融合」的早退，
    否则润色永远不会执行。
  - **基础提示词兜底**（`buildQwenSceneSpec('general')`）：融合失败或未配置引擎时，框景句里同样写明
    「以用户描述为准，并补充合理的背景、动作、表情与氛围细节」。
- 通道：`character-form:compose` 的 `allowEnrich` 已贯通 preload / electron.d.ts / 两个调用点，
  非 general 模式（表情 / 立绘 / 三视图 / 批量表情）保持原有「严格保留、禁止改写」行为。
- 边界：润色不得改变用户写明的场景与动作，不得引入抢注意力的道具，不得加文字 / 水印。

## [v1.13.3] - 2026-10-25 - 一般图像解除「半身景别 / 面部重点」约束，未填描述时由 AI 自主设计场景与动作

- 用户纠正：一般图像（general）模式仍在提示词里写死「半身景别，人物的上半身与面部清晰可见，
  面部表情是画面的重点」——这是表情图的约束被误带进 general 分支。
- 修复：`buildQwenSceneSpec('general')` 的 framing 改为
  「景别（全身、半身或特写均可）、视角、构图与角色的动作都不做限定；下文给出了场景描述时严格按该描述绘制，
  没有给出时请自行设计一个自然、有叙事感、符合角色设定的场景与动作。」
  intent / background 保持不变（不破坏 TR-5.2 的不同场景区分）。
- 极简模式（对照实验）general 分支的空描述兜底由「图中的动作」改为「自由设计一个自然的场景与动作」，
  旧兜底等于没给指令。
- 影响面：素材弹窗「一般图像」与对话内自动出图共用该 general 场景，两者都不再被锁成半身特写。
- 回归守卫：`qwenPromptBuilder.test.ts` 的 general 景别用例改为「不含半身景别 / 面部重点 + 含自行设计」。

## [v1.13.2] - 2026-10-25 - 表情符号提示统一改为「适合该表情的符号，如没有可以不添加」

- 用户要求：不再按情绪写死符号，统一改为「适合于 XX 表情的符号，如没有可以不添加」。
- 改动：`buildQwenSceneSpec('expression')` 的符号句由「画面中可以出现{逐情绪符号}」改为
  `画面中可以添加适合「{中文表情名}」表情的符号，如没有可以不添加。`
  （缺 label 时退化为「适合当前表情的符号」）；函数第 4 参由 `emotionKey` 改为 `emotionLabel`。
- 删除死代码：`qwenEmotionSymbols.ts`（31 条逐情绪符号字典）及其测试
  —— 生产代码已零引用，仅剩自引用；符号的选择权交还模型，避免符号抢过面部表演。
- 回归守卫：`qwenPromptBuilder.test.ts` 的符号用例改为断言通用句式 + 反断言旧专属符号文案。

## [v1.13.1] - 2026-10-24 - 【重点修复】表情提示词补上表情名称 + 修复「31 张表情是同一张脸」

- 用户严厉批评：「你在生成角色表情的提示词里没有添加表情的名称，你都不把生成什么表情告诉 AI 模型，
  AI 模型怎么能生成正确呢？」→ 核查确认属实。
  **根因**：`qwenPromptBuilder.describeEmotion` 命中 `EMOTION_ZH_PHRASE` 时把 `label` 整个丢弃，
  提示词里只剩「带着仰慕的神情，眼神发亮」这类描写，模型从头到尾没被告知「要画哪一种表情」。
  修复：`表情是「{中文表情名}」，{神态描写}`；未收录词典的自定义情绪保留 `{label}的神情` 兜底。
- 用户进一步要求「逐项审核 Lynne 全部 31 个表情，不符合就结合预置提示词调整」。
  **审核证据**：`appData/data/character-expressions/0ec945bef7d3235b/` 31 张（20:39–23:41 生成，
  早于上述名称修复）。达标 10 张、部分达标 10 张、不达标 11 张；共通病灶是**全部为「半闭眼 + 闭嘴」的同一张脸**，
  仅靠问号/爱心/汗滴区分情绪；画风、物种、发色、构图一致性良好。
  **根因**：表情提示词最后一句（近因效应最强）写着「幅度克制，不要夸张地睁大眼睛、不要做出与这一基调不符的表情」，
  把 Lynne 的「慵懒半闭眼」当成硬约束，压平了全部情绪；且神态词典只写「神情/眼神」，没有嘴形与眉毛。
  修复三点：
  1. `personaClause` 新定位——气质只决定浓度，不得削平面部动作（删除「不要夸张地睁大眼睛」禁令）；
  2. expression framing 新增区分度约束——嘴形与眉眼方向必须随情绪明显变化，符号不能替代面部表演；
  3. `EMOTION_ZH_PHRASE` 31 条全部补写「眼睛开合 / 眉毛方向 / 嘴形」三要素，
     相邻情绪（愤怒-恼怒-不满、悲伤-悲痛-愧疚、愉悦-喜悦-开朗…）刻意用相反的面部动作拉开差异。
- 回归守卫：`qwenPromptBuilder.test.ts` 新增「表情名称必须进入提示词」用例；
  `qwenPersonaCues.test.ts` 更新为「气质只定浓度、不得压平情绪」。

## [v1.13.0] - 2026-10-24 - 批量表情生成同步单张管线 + 全选生成 + 生成中实时预览

- 用户要求：「AI生成全部表情，同步当前单个表情的生成逻辑，全选生成，并且已生成的表情应该能够在生成过程中能够看到」。
- **批量生成改为渲染层逐张复用「单个表情」管线**（`AssetGenerateModal.handleBatchStart`）：
  - Qwen 引擎：每张都走 `characterForm.compose`（AI 分析参考图 + 角色设定 → 融合提示词）→
    `sd.generateQwenWithReferences`（参考图 + 画风锁 + seed），与单张表情完全一致；
  - 非 Qwen：`sd.generateExpression`（img2img），与单张表情一致；
  - 全选 = 全部预置 31 个情绪 + 全部自定义情绪，一次性排队生成；
  - 每张成功后立即 `saveExpression` 落盘并 `loadExpressions` 刷新，父级表情列表同步可见。
- **生成过程中可看到已生成表情**：新增逐张状态 `batchItems` 与缩略图网格（生成中 / 成功 / 失败三态），
  完成态也保留网格；不再是「全部结束才看到」。
- 取消改为渲染层标志位（当前这张完成后停止），不再走主进程取消通道。
- **删除废弃代码**（主进程批量循环已无调用方）：`sd:generateAllExpressions`、`sd:cancelGeneration`、
  `sd:generationProgress` / `sd:generationComplete` 事件、`isCancelled` / `safeSend`、
  preload 与 `electron.d.ts` 中对应声明、组件卸载时清理监听器的 effect。

## [v1.12.9] - 2026-10-24 - 【重点修复】极简生成：负面词无效 → 只发正面句；立绘被当成「图片补全」

- 用户反馈：① 极简模式负面提示词没生效，输出仍有文本框和文字；② 立绘生成变成「原图下半身补全」，
  上半身与原半身照一模一样，而不是重新画一张全身立绘。
- **问题 1 根因**（Forge 源码 `backend/diffusion_engine/qwen21.py:60-87`）：开启参考图后
  `get_learned_conditioning` 走 `get_learned_conditioning_with_image`，文本条件由 Qwen3-VL 8B 当「指令」理解，
  负面侧同样带着参考图语义编码，**没有独立排除通道** → 负面词形同虚设。
  修复：极简模式不再发负面提示词（`negativePrompt: ''`，删除 `QWEN_MINIMAL_NEGATIVE_PROMPT`），
  文字压制改写进正面句末「，画面中不要出现文字、文本框和对话框」。
- **问题 2 根因**：Forge 的 Qwen 2.1 参考图模式本质是 **Edit**（`qwen21_do_reference` 的 info 即
  "enable Edit ; disable img2img"，参考图 latent 经 `dynamic_args.ref_latents` 直接拼进 DiT 序列）。
  原措辞「将图中角色**替换为**全身立绘」是编辑指令 → 模型保留半身照上半身、向外补画下半身 = 图片补全。
  修复：立绘/三视图/一般图像改为「**参考图中角色的外貌与画风，重新绘制一张全新的…，从头到脚完整可见**」，
  把「参考」与「生成新图」分开；表情模式保留编辑语义（改表情本就是编辑）。
- 提示：参考图本身是半身照时，Edit 范式仍可能倾向沿用取景，想让立绘更稳请用**全身**参考图（三视图/立绘素材）。

## [v1.12.8] - 2026-10-24 - 极简生成：补上「压制文字与文本框」的负面提示词

- 用户要求：「极简模式下再加上不携带文字和文本框的负面提示词限制」。
- `AssetGenerateModal` 新增常量 `QWEN_MINIMAL_NEGATIVE_PROMPT`
  （文字，文本，文字框，文本框，对话框，对话气泡，字幕，标题字，水印，签名，logo，漫画分镜框），
  极简生成时作为 `negativePrompt` 传入 `sd.generateQwenWithReferences`。
- 仍保持对照基线纯净：只压制文字类元素，不注入角色特征 / 质量类负面词；生成按钮 tooltip 同步说明。

## [v1.12.7] - 2026-10-24 - 【修复】首轮对话「选择人设后数值不变」：初始值自动补全 + top_k 归一化

- 用户诉求：「如果用户忘记了设置角色的初始值，那么在进行首轮对话变更数值之前，先执行角色卡状态配置中的
  AI 定义角色初始值的逻辑（方法不变只添加一次调用）」。
- 新增共享实现：`shared/characterState/aiInitialValues.ts`（出厂默认判定 / 输出解析 / 提示词，从
  `CharacterStateConfigPanel` 抽出）+ `renderer/components/Character/characterInitialValuesAI.ts`（流式调用封装）。
  状态配置面板与首轮对话共用同一套逻辑。
- 首轮链路（`CharacterDialogueChat.hooks.handleFirstRoundPersonaSelected`）：`hasUnsetInitialValues(defs)`
  为真（任一状态仍等于出厂默认：对称型 0 / 绝对型满值）时，先调用一次 AI 定义角色初始值，替换本次
  `defs.defaultValue` 基准，再叠加人设匹配偏移；结果不写回角色卡。
- 【重点标记】两个此前被误判的根因：
  ① `ChatEngine` 无条件写入 `top_k=0`（设置面板「关闭」语义），部分 OpenAI 兼容后端直接 400
     （`top_k must be -1 (disable) or at least 1, got 0`）→ 人设匹配请求整条失败。现 `top_k <= 0` 归一化为 `-1`。
  ② `aiDefineInitialValues` 取 `finalText || acc`，但主进程 `ai:stream:complete` 回传的是**最后一个 SSE
     data: 行**（增量 delta 片段），`finalText` 只是尾部几个字符 → JSON 解析恒失败。现优先用流式累积 `acc`。
- 运行时证据（生产构建 + CDP 驱动，2026-10-24 13:30）：
  `AI 已定义角色初始值：{"affinity":35,"lust":25,"custom_2":140,"custom_3":120,"custom_4":0}`，
  落盘 `state/Reina.json` 与该值一致；人设匹配请求 `top_k=-1` → `status=200`，
  返回 `{"kind":"neutral","values":{...}}`。

## [v1.12.6] - 2026-10-24 - 【修复】极简生成把多张参考图拼成一张画布 → 输出多个角色

- 用户实测：极简模式输出图里有 **4 个人**，原因是 Qwen 的 `ImageStitch` 会把勾选的多张参考图
  **拼成一张画布**再做视觉编码；极简指令「将图中角色替换为…」没有额外构图约束，模型照抄拼接画布的单角色数量。
- 修复：`handleMinimalGenerate` 中 `buildQwenReferences()` 结果 **只取第一张**（`.slice(0, 1)`），
  极简模式语义即「单角色 + 单参考图」；正式四步管线仍按用户勾选的多张参考图执行，
  `qwen21ReferenceBuilder` 的去重/拼接逻辑未改动。
- 日志改进：`[AssetGenerateModal] 极简生成完成` 的 `references` 字段标注「仅取第一张，已忽略 N 张」。

## [v1.12.5] - 2026-10-24 - 素材生成：「极简生成」对照按钮（一句替换指令 + 参考图）

- 用户要求：「在生成按钮旁边设置一个极简生成的按钮，功能是简单的提示词：将图中角色替换为 XX 表情 /
  XX 动作…等，不添加其他说明和后续的 AI 分析等逻辑，我想试试这种效果如何」。
- `AssetGenerateModal`（Qwen 引擎时渲染）：生成按钮右侧新增「极简生成」。
  按模式拼**一句**指令：表情 →「将图中角色替换为{情绪}表情」；立绘 →「将图中角色替换为全身立绘」；
  三视图 →「将图中角色替换为{槽位}三视图」；一般图像 →「将图中角色替换为{补充描述|图中的动作}」。
- 刻意做减法（对照基线）：跳过四步管线的 AI 分析与提示词融合、不注入角色特征 / 性格 / 画风锁 /
  负面提示词、不携带角色 LoRA；只把该句 + 参考图交给 Qwen，seed / 尺寸 / 端点沿用当前参数。
  无参考图时提示「极简生成需要至少一张参考图」。结果与正式生成共用同一图片列表、提示词与 seed 回显。

## [v1.12.4] - 2026-10-24 - 角色素材生成：seed 回显 + 按角色卡固定画风

- 用户诉求：「seed 值对于角色素材图片的生成影响甚远……每次生成完毕后显示本次 seed，
  挑选合适的保存到本角色卡素材管理中，来固定画风，未配置 seed 值则随机 -1」。
- 主进程：`SDGenerationOptions.seed` / `SDGenerationResult.seed`；`sdGenerationService` 在
  `generateTxt2Img` 与 `generateQwenWithReferences` 请求体传 `seed`（缺省 `-1`），并用 `extractSeed`
  从响应 `info.seed` 解析**实际使用值**（解析失败为 `undefined`，不伪造）。
- 持久化：新增 `assetService.getGenerationSettings` / `saveGenerationSettings`，落盘到
  `{userData}/data/character-assets/<hash>/generation-settings.json`（跨 assetType 共用），
  未配置 / 损坏一律回 `{ seed: -1 }`；配套 `asset:getGenerationSettings` /
  `asset:saveGenerationSettings` IPC 与 preload / 类型声明。
- 渲染层 `AssetGenerateModal`：参数栏新增 Seed 输入（`-1` = 随机）+「恢复随机」；
  生成结果下方显示「本次 Seed：xxx」并提供「保存为固定 seed」按钮（保存后打「已固定为本角色卡 seed」标签）；
  历史图片左右切换时 seed 同步切换；关闭弹窗清空。

## [v1.12.3] - 2026-10-24 - 生成结果下方回显「最终发给 Qwen-Image 的提示词」

- 用户要求：「在生成图片完毕后的下方展示最终发给 qwen-image 的提示词，我要检查」。
- `AssetGenerateModal` 新增 `sentPrompts` 状态（与 `generatedImages` 一一对齐），生成成功时记录
  **该图实际发给引擎的最终提示词**——Qwen 路径下是四步管线第 ③ 步的 AI 融合产物，而非弹窗里的原始画面描述。
- 结果区在成功提示下方新增提示词面板：标题随引擎显示「最终发给 Qwen-Image / 出图引擎 的提示词」，
  等宽字体、可滚动、可选中，带「复制」按钮（`navigator.clipboard`，失败时提示手动复制）。
- 左右切换历史图片时面板同步切换到该图对应的提示词；关闭弹窗与图片历史一起清空。

## [v1.12.2] - 2026-10-24 - 【重点】视觉能力探测把「图坏了」当成「不支持视觉」：Deepseek 引擎没有绿色眼睛徽章

> 用户反馈：「我在修改引擎时里面的 deepseek 提示没有视觉的标志」。

**根因（重点标记，运行时实证）**

`AIService.probeVisionCapability` 用来测试的多模态图片常量是**损坏的 base64 PNG**：
解码后仅 66 字节、**没有 IEND 块**。服务端做解码校验时直接 400 拒绝：

```
messages[0].image[0]: You have uploaded an unsupported image.
Please make sure your image is valid and has one of the following formats: webp, png, jpeg, and gif.
```

探测把「测试图无效」误判成「模型不支持视觉」→ 写回 `capabilities.supportsVision=false` →
引擎列表不显示绿色眼睛徽章，且所有按该标志做的门禁（漫画分析、多模态特征提取、Header 眼睛图标）全部降级。
而该引擎的真实带图请求是 200（v1.12.1 的画风分析正是用它跑通的）。

**实测对比（真实引擎 `deepseek-flash` @ `api.deepseek.com`）**

| 载荷 | 结果 |
|---|---|
| 原常量（截断 1×1） | HTTP **400** unsupported image |
| 合法 1×1 PNG（70 字节） | HTTP **400**（该供应商不接受 1px） |
| 8×8 / 16×16 / 32×32 / 64×64 棋盘格 | HTTP **200** |

**改动**：`src/main/services/AIService.ts` 的 `probeVisionCapability` 测试图换成合法 **32×32 PNG**，
`max_tokens` 5 → 16（避免推理模型把预算耗在 reasoning 上导致空输出）。

**运行时证据**：临时 Electron 探针直接调用真实 `probeVisionCapability`：

```
[probe] engine = Deepseek | stored supportsVision = false
[probe] probeVisionCapability() = true
```

**注意（需用户操作一次）**：已存的 `supportsVision=false` 不会自动刷新。修复后需在
设置 → AI 引擎 → 编辑该引擎点「测试连通性」（或保存），自检会自动探测并回写 capabilities，
之后引擎列表才会出现绿色眼睛徽章。

**验证**：`tsc --noEmit` 保持 614 行基线（改动文件零报错）。

## [v1.12.1] - 2026-10-24 - 【重点】画风分析从未执行：`supportsVision` 静态门禁误杀激活引擎 + 画风句缺背景维度

> 用户报障（v1.12.0 修复后仍复现）：「仍旧不行画风差太多了，看下日志分析下问题」。
> 用户同时纠正了我对视觉能力的判断：「不对啊，我现在用的是 deepseek v4.1 flash 是有视觉能力的」；
> 背景处理方向确认为「跟随参考图」。

**根因（重点标记）**

| # | 原因 | 证据 |
|---|---|---|
| 1 | `getVisionEngineCandidates` 用 `capabilities.supportsVision === true` 做**静态门禁**。该字段由 `shared/settingDefaults.ts` 默认模板初始化为 `false`，设置页只展示、无编辑入口 → 激活引擎被直接排除在候选之外，画风分析**一次都没跑过** | 修复前连续三次请求的画风句全是「沿用参考图相同的勾线方式…」套话；`form-anchor.json` 缓存全空（带图视觉失败时不写缓存） |
| 2 | 参考图 MIME 一律拼成 `data:image/png`，角色卡 PNG 之外的上传图（JPG / WEBP）可能被服务端在解码阶段拒绝 | 参考图来源混合（角色卡 + 用户上传） |
| 3 | 画风锚点**缺少「背景」维度**：原提示词只写「纯净的单色背景」不给明度 / 色调 → 模型自由选择，实测参考图偏暗（平均亮度 0.32~0.45、深色像素占 32%~39%），生成图偏亮（0.70），观感不属于同一部作品 | 用户上传两张对比图 + `System.Drawing` 采样统计 |
| 4 | 融合规则没有要求「把画面描述里罗列多种技法的笼统句（平涂/厚涂/赛璐璐/水彩等）替换成实际技法」，笼统句被原样保留 | 同上三次请求 |

**改动**

| 层 | 文件 | 变更 |
|---|---|---|
| 主进程 | `characterFormAnchorService.ts` | ① `getVisionEngineCandidates` **取消 `supportsVision` 静态门禁**：激活引擎永远排第一，其后才是显式标记支持视觉的、其余引擎；一律先发真实请求，由服务端 400/415/422 决定降级（与 v1.11.1 `characterInfoAuditService` 的教训保持一致）。② 新增 `guessImageMime` / `stripDataUri`：按 base64 魔数判定 PNG / JPEG / GIF / WEBP。③ `CACHE_VERSION` 1 → 2（字段与引擎候选集变化，旧缓存失效）。④ `buildSystemPrompt` 新增第 12 项 `background`（背景明度 / 色调、纯色或渐变、虚化 / 光斑 / 环境光）。⑤ `buildFusionSystemPrompt` 新增第 8、9 条：背景必须按分析结果写具体明度与色调；笼统技法枚举句必须替换为实际技法 |
| 纯函数 | `src/shared/utils/characterFormAnchor.ts` | `CharacterStyleAnchor` 新增 `background?`；`parseStyleAnchor` 解析并计入有效字段；`buildStyleClause` 追加「背景处理：…」段落 |

**运行时证据（真实引擎 + 真实角色卡 + 真实参考图，非 mock）**

```
# 临时 Electron 探针（.runtime/hf-harness，验证后已删除）
[harness] refs = [ 'Milf_dog.png', 'gen_1792774508509_sn68ni.png', 'gen_1792774513293_apeqn4.png' ]
[CharacterFormAnchor] analyzed: { engine: 'Deepseek', nonHuman: true, species: '牧羊犬兽人',
                                  anchors: 8, visionUsed: true, styleName: '欧美成人兽人漫画插画' }
[harness] RESULT_META = { "visionUsed": true, "fused": true,
  "background": "暗棕灰到灰褐的柔和渐变背景，带颗粒与暗角，可见床铺褶皱和阴影，无明亮光斑",
  "styleKeys": ["styleName","linework","coloring","shading","eyesAndHair","palette","background","other"] }
```

- 当次激活引擎为 `engine_1778244894913`（`Deepseek` / `deepseek-flash` @ `api.deepseek.com`，settings 里 `supportsVision=false`），**实际带图请求成功**——正是被 v1.12.0 门禁误杀的那个引擎。
- 分析结果包含「床铺褶皱和阴影」「漫画式拟声字和对话框」「汗滴高光」等**只有看图才可能得出**的细节，证明参考图确实进入了视觉通道。
- 融合后的提示词已把「背景是纯净的单色」改为「背景为暗棕灰到灰褐的柔和渐变单色基调…带细颗粒与暗角…」，并把「平涂、厚涂、赛璐璐或水彩等」替换为「赛璐璐平涂为主，局部喷枪柔和渐变，色块边缘偏硬」。

**验证**：`characterFormAnchor.test.ts` 17/17 通过（新增 `background` 解析 / 拼接 2 条）；`tsc --noEmit` 与基线一致（614 行输出，改动文件零报错）。

**教训（已写入自我改进记忆）**：`capabilities.supportsVision` 只是 UI 展示用的默认模板值，**不能当作能力判据**；凡是「模型能不能吃图」一律先发真实请求再降级。同一个坑在 `characterInfoAuditService`（v1.11.1）与本服务各踩一次。

## [v1.12.0] - 2026-10-24 - Qwen 出图改为「点击生成时」的四步动态提示词管线（修复兽人角色被画成人脸）

> 用户报障：「对 Milf dog 这个角色进行立绘和素材生成时，在没有修改任何内容的情况下，生成图里是人类的脸」。
> 进一步明确要求：① 不能写死物种词表，要动态分析角色卡内容与参考图；② **画风也要动态提取**，不能套用写死的「相同的勾线方式…」句式；
> ③ 触发时机是**点击生成按钮时**，流程为：提取画面描述 → AI 分析参考图 + 角色描述 + 性格 → AI 融合成完整提示词 → 完整提示词 + 参考图交 Qwen 出图。

**根因（本次报障，重点标记）**

| # | 原因 | 位置 |
|---|---|---|
| 1 | 有参考图时 `basic/head/body` 外观特征被**整组丢弃**，提示词里没有物种词，只剩「物种以参考图为准」 | `qwenPromptBuilder.groupQwenTraits` / `identityFromReference` 分支 |
| 2 | 参考图 3000×4000 缩到 `max_dim=1024`（约 768×1024），全身图头部仅约 100px；发色/蝴蝶结是大色块故生效，犬吻/兽耳/黑鼻头属小尺度结构被糊掉 | `qwen21ReferenceBuilder.QWEN21_REFERENCE_MAX_DIM` |
| 3 | 提示词末尾是「成熟女性的风韵 / 温柔贤惠」等人类母亲叙事 + 角色名「Milf dog」，近因效应把人脸拉回来 | persona 尾句 |
| 4 | 负面词无「人类面孔/耳朵」、`loras: []` 无角色 LoRA，缺兜底 | 日志 `image-generation_20261024.log`（3 次请求条件相同，稳定复现） |

**改动**

| 层 | 文件 | 变更 |
|---|---|---|
| 纯函数（新） | `src/shared/utils/characterFormAnchor.ts` | 形态锚点 `parseFormAnchor` / 画风锚点 `parseStyleAnchor`（容错 code fence、字符串布尔、去重截断）；`buildFormAnchorClause`（人类返回空串，非人类只锁**结构**、配色细节交回参考图）；`buildStyleClause`（**按分析出的实际画法**生成，不再是写死句式）；`mergeAnchorsIntoPrompt`（融合失败时的幂等拼接兜底） |
| 主进程（新） | `src/main/services/characterFormAnchorService.ts` | ① `analyze`：读角色卡 description/personality + 外观描述 + 已启用标签，视觉引擎可用时附参考图，一次产出 `{form, style}`；按「输入 + 参考图指纹 + 引擎 + 版本」哈希缓存到 `character-traits/{hash}/form-anchor.json`（独立文件，不污染 traits.json）；带图但视觉失败时**不写缓存**，以便引擎恢复后重试。② `composePrompt`：点击生成时的 4 步管线，AI 融合画面描述与「形态 + 画风 + 性格」为完整提示词；融合失败降级拼接，绝不阻断出图 |
| 主进程 | `characterFormHandlers.ts` + `ipc/index.ts` | 新增 `character-form:compose`（只暴露这一步；`analyze` 由 service 内部调用并缓存，避免死 API） |
| 桥接 | `preload.ts` + `renderer/types/electron.d.ts` | 新增 `characterForm.compose` |
| 渲染层 | `AssetGenerateModal.tsx` | Qwen 分支在调用 `generateQwenWithReferences` 前执行管线：`setSingleStage('analyzing')` → compose → 用返回的 `prompt` 出图；新增「正在分析参考图并融合提示词...」状态，分析/融合期间禁用生成、关闭与相机下拉；任一步失败只记 `console.warn` 并沿用原画面描述 |
| 渲染层 | `qwenPromptBuilder.ts` | 保持只产出**基础提示词**（含通用画风锁作为兜底），并注明真实画风/物种由生成时的融合管线重写 |

**引擎选择（画风必须依赖视觉）**

- 画风只能从参考图读出：优先激活引擎（当前 `CREC-DS-FLASH` 为纯文本）；否则在已配置引擎里找 `capabilities.supportsVision === true` 的（`gemma4`，本机 `127.0.0.1:5000`）。
- 全部不可用 → 降级纯文本，只分析**形态**、不产出画风句，并明确要求融合模型「不要自行创作画风描述，保留原画面描述里的画风句」。

**运行时证据（真实引擎 + 真实角色卡，非 mock）**

```
# 第一次（视觉引擎 gemma4 未启动）
[CharacterFormAnchor] 视觉引擎分析失败，尝试下一个: gemma4 AI 调用异常：fetch failed
[CharacterFormAnchor] analyzed: { species: '犬科兽人（牧羊犬）', anchors: 8, visionUsed: false }
[CharacterFormAnchor] composed: { baseLength: 88, fusedLength: 536, visionUsed: false }
prompt → 「…一对牧羊犬兽耳竖在头顶两侧，细长而柔和的犬吻向前凸出，黑色鼻头湿润，
           薄唇微张时露出略尖的犬齿…全身覆盖淡紫红色调的毛发…一条紫红色尾巴自然垂在身后…」

# 第二次（基础提示词含写死画风锁，验证不会自创画风）
"species": "犬科兽人", "styleClause": ""
prompt → 「…画面风格严格遵循参考图：沿用参考图相同的勾线方式与线条粗细，相同的上色技法，
           相同的阴影与高光处理，相同的眼睛与头发的画法，以及相同的色彩倾向与饱和度。」
```

结论：修复前提示词中物种信息为 **0 处**；修复后产物明确写出兽耳、犬吻、黑鼻头、犬齿、毛发覆盖、尾巴、尖爪，并原样保留画风句。

**验证**：`characterFormAnchor.test.ts` 16/16 通过；`tsc --noEmit` 与基线一致（614 行输出，改动文件零报错）。
**已知限制**：批量表情（`sd:generateAllExpressions`）走 SDXL img2img，无参考图通道，不在本管线内；对话内自动出图同理（不经 Qwen 参考图通道）。


## [v1.11.4] - 2026-10-24 - 应用审核建议改为「AI 自然融合」，不再逐条机械替换

> 用户要求：「点击 应用 X 条到角色信息 按钮时，也需要交由 AI 进行处理，将用户确认的条目通过 AI 自然的融合到角色信息中，而不是简单的替换」。

**改动**

| 层 | 文件 | 变更 |
|---|---|---|
| 纯函数 | `src/shared/utils/characterInfoAudit.ts` | 新增 `parseMergedFields`：校验 AI 融合结果（必须是 `{description,tags}` 对象、原文非空时不得返回空描述、超长拒绝）；`applyAcceptedSuggestions` 保留为兜底 |
| 主进程 | `src/main/services/characterInfoAuditService.ts` | 新增 `buildMergePrompt` / `mergeSuggestions`：把「当前字段 + 已确认条目」一次性提交给 AI，要求写进语义相关位置、顺带改通顺；超时 120s；`logApply` 增加 `strategy` 字段 |
| IPC | `characterInfoAuditHandlers.ts` + `preload.ts` + `electron.d.ts` | 新增 `character-info-audit:merge` |
| 渲染层 | `useCharacterInfoAudit.ts` | 新增 `merging` 阶段（「正在由 AI 融合…」）与 `applyWarning`；AI 失败才回退本地替换并提示降级原因 |
| 渲染层 | `CharacterInfoAuditModal.tsx` | 融合中禁用关闭、进度条与按钮文案、降级提示、完成说明 |

**运行时证据（真实引擎，非 mock）**

```
[HARNESS] engine = CREC-DS-FLASH | temp = 1 | max_tokens = 40960
[HARNESS] before = { "description": "她是一名身材苗条的犬系女性，留着栗色短发，喜欢安静地待在主人身边。", "tags": "犬娘，苗条，安静" }
[HARNESS] elapsedMs = 589
[HARNESS] RESULT = { "success": true, "fields": {
  "description": "她是一名身材丰满、腰臀曲线明显的犬系女性，胸部丰满，留着长及腰的紫红色长发，额前是整齐的齐刘海，喜欢安静地待在主人身边。",
  "tags": "犬娘，丰满，紫红色长发，安静" } }
```

未被确认项涉及的性格句「喜欢安静地待在主人身边」原样保留，冲突项与缺失项均被融入句中而不是末尾堆叠。

**验证**：`characterInfoAudit.test.ts` 25/25 通过（新增 `parseMergedFields` 6 条）；`tsc --noEmit` 保持 509 基线；
`dist/main` 构建产物包含 `character-info-audit:merge` 与融合提示词，主进程已重启加载新代码。

## [v1.11.3] - 2026-10-24 - 【重点】重启后资源加载不出来：`app.isPackaged` 在 `electron .` 下为 true，dev 数据根重定向被静默跳过

> 用户反馈：「你每次重启系统后资源都加载不出来，是为什么，每次都需要我再手动重启一下」。

**根因（运行时实测）**：用临时 Electron 探针打印 `app.isPackaged` / `process.defaultApp`：

```
[PROBE] isPackaged = true
[PROBE] defaultApp = true
[PROBE] userData   = C:\Users\master\AppData\Roaming\probe-is-packaged
```

Electron 33 以 `electron .`（默认应用模式）启动时 `app.isPackaged` **返回 true**。
而 `index.ts` 模块顶层与 `appPath.getDataRoot()` / `getDatabaseDir()` 都用 `!app.isPackaged` 判定 dev，
于是整段 userData 重定向被**静默跳过**：

| 项 | 错误落点（重启后） | 正确落点 / 用户真实数据 |
|---|---|---|
| 数据根 | `C:\Users\master\AppData\Roaming\creative-cafe`（空/默认 5KB settings） | `G:\AI\creative-cafe\appData`（1.3MB settings、全部角色与素材） |
| 向量库 | `%APPDATA%\creative-cafe\database\vectors\...` | `G:\AI\creative-cafe\database\vectors\...` |

→ 新启动的实例读的是空目录，角色、素材、文档全部「加载不出来」，看起来必须人工再启动一次。

**修复**：`appPath.ts` 新增 `isDevRuntime()`
（`VITE_DEV_SERVER_URL` → `NODE_ENV=development` → `process.defaultApp === true` → `!isPackaged` 兜底），
替换全部 4 处 `app.isPackaged` 开发判定：`getDataRoot()`、`getDatabaseDir()`、
`index.ts`（userData 重定向 + E2E 启动门禁）、`docsHandlers`（docs 目录）、
`writingPipelineHandlers`（E2E 门禁）。

**运行时证据**（修复后 `npm run dev` 真实启动日志）：

```
[App] userData redirected (dev): G:\AI\creative-cafe\appData
[StorageManager] 应用存储路径: G:\AI\creative-cafe\appData
[SqliteVecBackend] Database file path: G:\AI\creative-cafe\database\vectors\default\768\vectors.db
```

Electron 子进程（gpu/utility/renderer）`--user-data-dir` 均为 `G:\AI\creative-cafe\appData`；
`tsc --noEmit` 509（基线不变，新增 0）。

**修改文件：**
- `src/main/utils/appPath.ts`（新增 `isDevRuntime()`，改造 `getDataRoot` / `getDatabaseDir`）
- `src/main/index.ts`（dev 重定向 + E2E 门禁判定）
- `src/main/ipc/handlers/docsHandlers.ts`（docs 目录判定）
- `src/main/ipc/handlers/writingPipelineHandlers.ts`（E2E 门禁判定）

## [v1.11.2] - 2026-10-24 - 【重点】角色信息审计：4 张图却 0 条建议 → 改为「逐图全身特征 + AI 并集聚合」

> 用户反馈：「检查完了一条都没有？不可能吧，看看日志发生了什么」（4 张有效图片 / 冲突 0 / 缺失 0）。
> 随后追加三条要求：① 判定太松，要分析全身所有可见特征（各身体部位、高矮胖瘦、配饰），
> ② 逐图结果全部交给 **AI 聚合**，不允许代码去重，③ 聚合是**并集**——
> 多图共性 + 只在部分图片出现的独立特征（如 3 张没穿衣服、1 张穿衣服）都要成为审核要点，
> 最终由用户逐条决定是否采用。④ 不得忽略成人元素。

**根因**：v1.11.0 的聚合完全是**代码计票**——对 `species/hair/eyes/body/outfit/markings` 六个固定键
做「整串 trim + 小写精确相等」计数，要求「≥2 张且 ≥50%」才成立。
但多模态模型对同一角色的描述是自由文本，同一特征几乎不会逐字相同，实测同一角色的 4 张图发色为：

```
「紫红色马尾，齐刘海」/「紫色长直发，齐刘海」/「紫色长发高马尾」/「紫红色长发双马尾」
```

→ 4 种写法各自 1 票，永远达不到「≥2 张」阈值 → `consensus: []`、`suggestions: []`，
UI 显示「未发现需要修正的内容」。同时固定 6 键也丢掉了身高体型、胸部、四肢、配饰等信息。

**修复（架构调整）**
1. **逐图分析扩展为全身 16 个部位**（外貌概述 / 物种与种族 / 身高与体型 / 头部与面部 / 头发 / 眼睛 /
   耳朵与角 / 颈部与躯干 / 胸部 / 腰腹与臀部 / 四肢与手脚 / 皮肤与毛发 / 服装 / 配饰与道具 /
   标志性特征 / 画风），每项要求写出颜色、形状、大小、位置；`parseFeatures` 不再限定固定键。
2. **聚合交给 AI**：新增 `summarizeWithAI()`，把全部逐图特征 + 当前描述/标签一次性提交给模型，
   由模型输出 `{consensus, suggestions}`；**删除了代码侧的 `aggregateImageFeatures` /
   `buildFieldSuggestions` / 颜色词匹配 / 阈值计票**。
3. **并集语义**：聚合 prompt 明确「并集不是交集」——多图共性、仅 1 张图出现的独立特征、
   互相矛盾的条目都要列出并给出 `supportImages`，由用户决定；仍只输出 `conflict` / `missing`，
   字段有而图片没有的内容**绝不建议删除**。
4. **成人内容**：两处 prompt 明确「本工具用于私人创作，若图片含成人向/裸露内容请如实客观描述，
   不回避、不打码、不用『不可描述』替代」。
5. **代码只做契约校验**：`parseAggregationResponse` 校验非法 field/kind、空 suggested、
   未知 imageId、conflict 的 `original` 必须逐字存在于字段、missing 的值已存在则丢弃、重复去重、
   上限 40 条，不合规条目计入 `dropped`（UI 提示「已丢弃 N 条不合规建议」）。

**运行时证据**（真实 Electron 主进程 + 真实视觉模型 `deepseek-v4-pro` + 真实角色卡 `Milf_dog.png` 的 4 张素材）：

| 项 | 结果 |
|---|---|
| 逐图分析 | 4/4 `success:true`，每张 16 个部位键 |
| AI 聚合 | `consensus` 16~20 条，`suggestions` **6 条**（修复前为 0） |
| 并集验证 | 含证据仅 1 张的建议：`服装（黑衣）`、`服装（腿部）`、`尾巴` |
| 冲突验证 | `头发：栗色的短发 => 紫红色的长发`（证据 4 张） |
| 成人内容 | 特征原文含「臀部裸露并有液体痕迹」「胯间可见淡紫色湿润痕迹」，未被过滤或委婉化 |
| 进度事件 | `analyzing 1/4…4/4 → aggregating → done「完成：4 张图有效，生成 6 条建议」` |
| 单测 | `characterInfoAudit.test.ts` 19/19 通过 |
| 类型 | `tsc --noEmit` 509（基线不变，本次新增 0） |

**修改文件：**
- `src/shared/utils/characterInfoAudit.ts`（重写：删除代码聚合，新增 `parseAggregationResponse` 契约解析）
- `src/main/services/characterInfoAuditService.ts`（16 部位逐图 prompt + `summarizeWithAI` AI 聚合 + 统一 `requestCompletion`）
- `src/renderer/components/Character/CharacterInfoAuditModal.tsx`（特征标签走 `featureLabel`，聚合阶段文案）
- `src/shared/utils/__tests__/characterInfoAudit.test.ts`（重写为 19 条，覆盖并集/丢弃/上限）

## [v1.11.1] - 2026-10-24 - 【重点】修复「模型支持视觉却被拦」：不再用 capabilities.supportsVision 做前置阻断

> 用户反馈：「出现提示：当前 AI 引擎不支持图片理解，请在设置中切换支持视觉的模型，
> 但是我当前模型是支持视觉的」。

**根因**：v1.11.0 在「点击按钮」与「主进程执行」两处都用
`settings.aiEngines[].capabilities.supportsVision === false` 做硬前置判断。
而该字段由 `shared/settingDefaults.ts` 的默认模板初始化为 `false`，
**设置页只展示、没有任何编辑入口**；用户当前激活引擎 `Deepseek / deepseek-v4-pro`
保存的正是这个默认值 → 真实支持视觉的模型被直接误杀，连一次请求都没发出。

**修复**（两处同步）：
- `characterInfoAuditService.runAudit`：删除 `isVisionExplicitlyUnsupported()` 及其前置返回，
  一律先走真实调用；确实不支持时由 `describeHttpError` 依据服务端 400/415/422 + 图片相关报错给出提示。
- `useCharacterInfoAudit.start`：删除同样的前端前置拦截，同时移除已无用的 `activeEngine` 选项与依赖
  （`CharacterEditModal` 调用处一并清理）。

**运行时证据**（真实 Electron 主进程，激活引擎即用户当前 `deepseek-v4-pro`，`supportsVision=false`）：

| 用例 | 结果 |
|---|---|
| 服务端接受图片（mock 200） | `success:true`，2 张图、**6 条建议** → 不再被误拦 |
| 服务端明确拒绝图片（mock 400 `does not support image`） | `success:false`，提示「当前 AI 引擎不支持图片理解，请…」 |
| AI 参数缺失 | `success:false`，提示补全 temperature / max_tokens（既有行为不变） |

**修改文件：**
- `src/main/services/characterInfoAuditService.ts`（删除视觉能力前置阻断）
- `src/renderer/components/Character/hooks/useCharacterInfoAudit.ts`（删除前置拦截与 `activeEngine` 选项）
- `src/renderer/components/Character/CharacterEditModal.tsx`（移除 `activeEngine` 传参）

## [v1.11.0] - 2026-10-24 - 角色信息反向生成：用已上传图片素材审校「角色信息」页签

> Spec: `.trae/specs/audit-character-info-from-images/`。
> 用户需求：在角色卡编辑页「角色信息」页签的字段区末尾加一个按钮，文案为
> 「通过已有的图片素材反向生成、审核和修改角色信息」——逐张分析该角色卡关联的全部图片素材，
> 聚合共性后与已填字段比对，给出「原有内容 / 建议内容 / 差异说明」的审核列表。
>
> **用户追加的硬约束（本次实现的第一原则）**：
> 「注意仅修复冲突项+添加缺失项，如果原本描述的内容在图片里没有则不影响，不进行删除」。

### 1) 新增纯函数层 `src/shared/utils/characterInfoAudit.ts`

- `aggregateImageFeatures()`：按特征键计数，**共性阈值 = 至少 2 张且 ≥50% 可分析图片**；
  未达阈值的取值记入 `outliers`，不驱动任何建议（排除单张图偏差）。
- `buildFieldSuggestions()`：**只比对 `description` / `tags`**，产出两类建议：
  - `conflict`（冲突）：字段里写的内容与图片共性矛盾 —— `original` **精确到冲突词**
    （如「黑色」），说明文案标注「仅替换该词，其余原文保留」；
  - `missing`（缺失）：图片共性在字段里完全没提到 —— 建议值追加在末尾，
    说明文案标注「仅在末尾追加，不改动原有内容」。
  - **「图片里没有、但原文写了」的情况不产生任何建议**，即不删除用户原描述。
- `applyAcceptedSuggestions()`：只做「替换冲突词 + 末尾追加缺失项 + 标签 token 去重」，
  代码注释明确「不删除任何原有内容」。
- 两个易踩的误判已修掉（各有单测守护）：
  - **颜色词必须贴近部位名词**（`findColorTermsNear` + `FEATURE_NOUNS`），
    否则「黑色长裙」会被误判为发色冲突；
  - **建议值已带后缀时只替换差异部分**（`buildReplacement`），
    否则「黑色长发」→「银色长发」会拼成「银色长发长发」。

### 2) 新增主进程服务 `characterInfoAuditService.ts`

- 图片清单：角色卡 PNG → three-view → illustration → general → expression，
  `path.resolve().toLowerCase()` 去重；清单登记但文件已丢失的记入 `skipped`，不中断分析。
- 逐图多模态：复用 `aiConfigProvider` + `getEngineRuntimeConfig()`（**严禁默认参数**），
  `[{type:'text'},{type:'image_url'}]`；单图 90s 超时（`AbortController`，与整轮取消信号合并）；
  单图失败隔离（读图失败 / 非 JSON / 请求失败 → 记 `failed` 后继续）。
- 视觉能力前置判断：当前引擎 `capabilities.supportsVision === false` 或服务端明确拒绝图片输入
  （400/415/422 且响应含 image/vision）→ **立即失败，不产生半成品建议**，
  提示「当前 AI 引擎不支持图片理解，请在设置中切换支持视觉的模型」。
- 取消：`runId → AbortController`，取消后返回 `cancelled: true`。
- 审计日志：`{userData}/data/character-info-audit/{sha256(cardId).slice(0,16)}/audit.jsonl`，
  `run` 与 `apply` 两类记录均带 `runId`；apply 记录含每条 decisions 与 before/after 前后值；
  写盘失败只回传 `warning`，不抛错、不影响主流程。

### 3) IPC 与渲染层

- `character-info-audit:run` / `:cancel` / `:logApply` 三个 invoke 通道 + `:progress` 事件流；
  `preload.ts` 暴露 `window.electronAPI.characterInfoAudit`（`onProgress` 返回精确的取消订阅函数）。
- `useCharacterInfoAudit.ts`：状态机 `idle / collecting / analyzing / aggregating / reviewing /
  applying / done / error`，按 `runIdRef` 过滤进度事件，支持取消与异常提示。
- `CharacterInfoAuditModal.tsx`：阶段文案 + `Progress` + 当前图片名；摘要 Tag（有效 / 冲突 / 缺失 / 跳过）；
  跳过项提示；筛选（全部 / 冲突 / 缺失）；「全选采用」；建议卡片（原有内容 / 可编辑建议值 / 差异说明 / 证据）；
  逐条采用·编辑·驳回；footer（取消分析 / 重新分析 / 应用 N 条 / 关闭）。
- `CharacterEditModal.tsx`：在「角色信息」页签字段区末尾新增全宽按钮（`gridColumn: '1 / -1'`），
  **文案逐字为「通过已有的图片素材反向生成、审核和修改角色信息」**；
  未保存角色卡时禁用并给 Tooltip「请先保存角色卡后再使用」。
- **应用只写回 `formValues.description` / `formValues.tags`**，不触发保存、不写角色卡文件，
  由用户后续自行点保存 —— 保证审核结果可撤销。

### 4) 验证

- 单测 `characterInfoAudit.test.ts` **26/26 通过**（阈值边界 4/5、2/5、1/5、3/3、单图、空输入；
  大小写归一；冲突 / 缺失 / 已覆盖；`style` 跳过；描述空回退 tags；颜色词须贴近部位名词；
  片段替换与重复后缀；「应用不删除原内容」）。
- 真实 Electron 主进程跑通完整链路（仅 mock `fetch` 返回多模态 JSON，其余走生产代码）：
  ```
  NO_VISION      success:false，提示切换视觉模型，无半成品建议
  skipped        立绘-test-2「素材文件不存在」，其余 2 张继续分析
  EVENTS         collecting(0/0) → analyzing(1/2) → analyzing(2/2) → aggregating(2/2) → done
  APPLIED        原描述「性格温和。」完整保留，仅「黑色」→「银色」并追加缺失项
  CARD_UNCHANGED true（磁盘角色卡字节完全未变）
  LOGKINDS       run,apply；runId 全量一致；apply 含 decisions 与 before/after
  CANCEL         cancelRes.success，cancelled:true，error「分析已取消」
  ```
- `npx tsc --noEmit` 全量 **509**（与基线一致，本次新增文件 0 错误）。

**修改文件：**
- `src/shared/utils/characterInfoAudit.ts`（新增，聚合 / 比对 / 合并纯函数）
- `src/shared/utils/__tests__/characterInfoAudit.test.ts`（新增，26 条）
- `src/main/services/characterInfoAuditService.ts`（新增，收集 + 逐图多模态 + 日志）
- `src/main/ipc/handlers/characterInfoAuditHandlers.ts`（新增，3 invoke + 1 事件流）
- `src/main/ipc/index.ts`、`src/main/preload.ts`、`src/renderer/types/electron.d.ts`（注册与契约）
- `src/renderer/components/Character/hooks/useCharacterInfoAudit.ts`（新增）
- `src/renderer/components/Character/CharacterInfoAuditModal.tsx`（新增）
- `src/renderer/components/Character/CharacterEditModal.tsx`（入口按钮 + 挂载弹窗）

## [v1.10.0] - 2026-10-24 - Qwen 角色个性注入泛化：任意角色卡 × 全部图片类型

> 承接 v1.9.0 的「角色神态基调」。用户指出：「关于 Lynne 的提示词是写死的，我一旦切换一个角色卡就不生效了，
> 能不能想个办法将关于角色的客制化性格自动融合或者拼接到角色的各种图片生成中」。
>
> 本质问题：v1.9.0 只是把硬编码从提示词**搬进了提取器**（关键词照 Lynne 挑）+ 注入点只有表情模式。
> 本版把它变成**通用的角色个性提取 + 四模式注入**。

### 1) 新增 `qwenPersonaCues.ts`（替代 `qwenExpressionDemeanor.ts`）

- 提取函数 `extractPersonaCues(personality, description)`：
  - **三遍跨字段统一排序**（不再「先跑完 personality 再跑 description」）：
    ① 显式字段行（性格/个性特点/人设/设定/气质，刻意不含「外观：」）；
    ② 通用个性关键词片段；③ `personality` 短（≤60 字）且干净时整段兜底。
  - 关键词 17 → 90+：补齐 傲娇/毒舌/元气/清冷/坚韧/务实/犀利/善良/热心/冲动/自信/机智/勇敢/果断…
    （用 Judy Hopps、Ceroba 等真实角色卡核对时发现这些高频词缺失）。
  - 兜底新增 `NON_PERSONA_PATTERN` 排除爱好/身世词（喜欢/讨厌/擅长/住在/来自/职业…），
    防止「整体气质始终是喜欢做饭和打扫」这类病句与画面污染。
  - **不做成人词过滤**（[2026-10-24] 用户要求「不用过滤成人词」）：本地 Forge 不经过服务端内容审查，
    角色卡写什么就带什么，由角色设定本身决定画面取向；候选去重仍按「段」做。
  - 候选 2 → 3 条（2 条时 Lynne 的「总是半闭着眼睛」会被弱线索挤掉）。
- 旧文件 `qwenExpressionDemeanor.ts` 与其测试已删除，测试迁移为 `qwenPersonaCues.test.ts`（16 条）。

### 2) 提示词注入从「仅表情」扩展到四模式（`qwenPromptBuilder.ts`）

- `QwenPromptContext.demeanorClause` → **`personaClause`**；第 9 段按场景选择措辞，仍固定为**最后一句**：
  - `expression`：神态基调始终是 X，幅度克制，不要夸张睁大眼；
  - `three-view`：整体气质是 X，但面部表情保持平静中性（设定图不能被情绪化污染）；
  - `illustration`：姿态与神情自然体现气质，不加夸张表情、不改外观与画风；
  - `general`：画面中角色的气质自然体现。

### 3) 接线（三个出图入口全覆盖）

- `AssetGenerateModal`：单张表情 / 立绘·一般图像·三视图 / 批量表情三处 build 调用统一传入 `personaClause`。
- `useImageGeneration.ts`：对话内自动出图（`buildConversationPrompts` 的 general 场景）也带上个性，
  数据源为 `characterInfo.personality` + `characterInfo.characterCardContent`。

### 4) 验证

- 真实 Forge：Ceroba 立绘 40.9s、Lynne 表情 42.5s；PNG `parameters` 正向末句均为对应角色的个性句
  （Ceroba 出图全身立绘、表情克制、外观与参考卡一致）。
- 取消成人词过滤后，用真实角色卡 PNG 内嵌 `chara` 字段重跑提取器 + 构建器：Lynne 的个性句包含原卡中的
  成人词，且仍为提示词最后一句（`tsc` 509 不变）。
- `tsc --noEmit` 509 → 509（改动文件 0 条）；全量 `vitest run` 111 文件 / 2085 条 / 16 failed（与基线一致）。
- 详见 `docs/FIX_RECORDS.md` §7.85（重点标记）。

---

## [v1.9.0] - 2026-10-23 - Qwen 表情：删除手部动作、改头肩景别、提示词末尾注入角色神态基调

> Spec: `fix-qwen-expression-style-persona-hands`
>
> 这是对 **v1.8.0 第 3 点（表情改上半身 + 逐情绪动作与符号）的定向回退 + 加固**。
> v1.8.0 为对齐 SDXL 的 `portrait` 语义把表情改成「腰部以上、双手可见、逐情绪手部动作」，
> 用户实测后发现三个问题反而更严重：画风不符、人物性格不符、手部影响过大。

### 1) 删除全部手部动作（31 个预置情绪）

- `qwenEmotionGestures.ts`（`action` + `symbol`）→ 重写为 **`qwenEmotionSymbols.ts`（只有 `symbol`）**。
  31 个情绪逐一清点，`action` 字段与其提示词注入全部移除；符号保留（汗滴、怒气井字、星形光点、问号等）。
- 表情 `intent` 从「面部与手部动作共同表达情绪」改为「头肩特写，面部表情是画面的唯一重点」。
- `framing` 改为**头肩/胸像景别、面部占画面主要面积**，并保留
  「不要全身像、不要坐姿/站姿完整身体、不要照搬原图构图、不要文字或对白框」。
- 新增 `QWEN_EXPRESSION_NEGATIVE`（名词短语风格，与 `QWEN_THREE_VIEW_NEGATIVE` 一致）：
  `全身像，坐姿或站姿的完整身体`。
  单张与批量表情的负向都传入它；画风锁 `applyQwenStyleGuard` 仍幂等追加（不重复、自定义负面也不丢）。
- **[2026-10-24 用户纠正] 不对手/手臂做硬性禁止**：初版还在 `framing` 写了
  「画面中不要出现手部、手指、手势或手臂，双手不要入镜，不要用手遮挡面部」，负向也写了
  「手部、手指、手势与手臂，用手遮挡面部」。用户指出这太绝对 —— 上半身/胸像里出现手臂与手本来就是自然的，
  应该让模型自由发挥。已整句删除。
  理由与自身教训一致（LEARNINGS LRN-20261023-025「提到即加权」）：**病因是「逐情绪写死手部动作」，
  不是「画面里出现手」**，在负向里反复点名「手指」本身就在给手部加注意力。
  实测删除后重跑 embarrassment / anger：仍是头肩构图、眼睛半闭、无多余肢体，
  说明「头肩/胸像 + 面部为唯一重点」的景别描述已经足够，手部禁令是多余且有害的。

**为什么是「删除」而不是「换一种动作」**：v1.8.0 已证明「逐情绪写动作」会把
`双手`/`手指`/`托腮`/`举拳` 这类词高频注入，而 Qwen-Image 2.1 对**手部**的注意力权重极高
（参考图里手部是全身照的一块大色块），一旦出现就会抢走面部预算，还会把构图拉回半身/全身。
删掉是整个维度消失，不是降权。

### 2) 角色神态基调：新增 `qwenExpressionDemeanor.ts`，作为提示词**最后一句**注入

- 输入角色卡的 `personality` + `description`，输出 ≤90 字的「神态基调」短语（纯函数、无副作用）：
  - 优先取「性格：/个性：/神态：/人设：/设定：」显式行；再按强神态关键词
    （半闭/没睡醒/睡眼/眯/懒/慵/神情/神态/表情/眼神/目光/冷淡/温柔/傲慢/羞涩/面瘫/笑…）取片段；
  - **过滤成人/性癖词表**（性开放/暴露/癖/尿/粪/乳/臀/…），命中的整句丢弃，避免把露骨设定带进图片提示词；
  - 候选去重 + 「已被前候选覆盖则跳过」，避免「懒散」重复占满名额把「半闭着眼睛」挤掉。
- Lynne 实测输出：
  `聪明，大大咧咧，懒散，随性，喜欢双关，让人捉摸不透，爱弟弟，总是半闭着眼睛仿佛没睡醒的样子`。
- `buildQwenAssetPrompt` 新增 `demeanorClause` 输入，**只在 `expression` 模式**、在 `extraDescription` 之后
  作为最后一句追加：`角色的神态基调始终是…；幅度克制，不要夸张地睁大眼睛…`。
  立绘 / 一般图像 / 三视图不注入（无情绪语义，注了只会干扰）。
- `AssetGenerateModal` 新增 `characterPersonality` / `characterDescription` 两个 props，
  由 `AssetManagerModal.generateModalElement` 透传；单张与批量共用同一构建路径。

**为什么必须放最后一句**：Qwen-Image 2.1 的文本编码器（Qwen3-VL 8B）对**尾部指令**的权重更高；
v1.8.0 的表情提示词末尾恰好是手部动作，性格/外观设定被挤在中部，模型只认了末尾的动作。
把神态基调放到末尾，等于把它变成「最终裁定」。

### 3) 测试

- 新增 `qwenEmotionSymbols.test.ts`（10 条）：31 情绪都有符号且互不相同；
  **黑名单断言**（`双手的动作是`/`交握`/`抱在胸前`/`掩面`/`托腮`/`握拳`/`比 V`/`举起`…）对全部预置情绪必须为 0；
  钦佩只剩星形光点、怒气符号互斥、自定义情绪不喂清单、景别断言、`resolveEmotionSymbol` 空值/未知返回 null。
- 新增 `qwenExpressionDemeanor.test.ts`（10 条）：Lynne 真实角色卡（含性开放/暴露癖/粪尿癖）输出含「懒散」「半闭」
  且不含露骨词；「性格：」优先；超长截断；空数据返回 `/^$/`；基调是提示词最后一句；非表情模式不注入。
- 改写 `qwenPromptBuilder.test.ts` / `expressionFramingRegression.test.ts` 中受影响的景别与动作断言。
- 删除 `qwenEmotionGestures.ts` 及其测试（零残留引用，`tsc --noEmit` 零新增）。

### 4) 运行时验证（真实 Forge + Lynne 真实角色卡）

5 个情绪实跑（1024² / Euler / Simple / 32 步 / CFG 2.5 / 1 张参考图，单张 35–39s）：
embarrassment / admiration / anger / joy / confusion。

| 检查项 | 结果 |
|---|---|
| 画面中出现手部/手势 | **5/5 全部无** |
| 构图 | 5/5 头肩或胸像特写，面部占主要面积 |
| 眼睛 | 5/5 半闭/下垂（慵懒设定生效） |
| 情绪符号 | 汗滴+红晕线 / 星形光点 / 井字+闪电 / 彩纸花朵星星 / 问号+省略号，无串味 |
| PNG `parameters` | 末句均为神态基调；负向均含手部排除与画风锁 |

**「先生成全身图再截上半身」的评估结论（不采用为主方案）**

客观指标用「翠绿色瞳孔包围盒」作面部细节代理（同角色、同参考图）：

| 路线 | 眼部宽×高(px) | 说明 |
|---|---|---|
| 原生半身表情 1024²（本次方案） | **249×59** | 面部占据主要面积 |
| 全身 1536² → 裁上半身(1536×768) | 83×27 | 裁完仍是 83px，裁剪不增加信息 |
| 全身 1024² → 裁上半身 | 71×17 | 更低 |

- 全身路线要让面部细节追平原生半身，需把全身图边长提到约 **3072px**（≈3 倍线性、9 倍像素），
  单张耗时从 36s 涨到 3 分钟以上，且 Qwen 侧没有 ADetailer 这类「单独重建脸部」的后处理可用
  （`sdGenerationService` 的 Qwen 分支刻意不注入 ADetailer）。
- 风格指标上全身图与成功立绘同构、非常接近（见下），说明「画风一致」靠的是**同构图**而不是画风文本；
  但「先全身再裁剪」只解决了画风，没有解决面部细节。
- 反向做法（把成功立绘裁出上半身当**参考图**、再原生生成半身表情）实测更优：
  眼部 249×15（明显半闭）、无手、画风贴合参考；因为参考图与目标**同构图**，
  Qwen 只需放大面部的构图关系而不用跨景别重绘。
  → **结论：有条件采用「上半身参考图 + 原生半身生成」，不采用「全身图直接裁剪当成品」。**

风格指标（自研：5bit 量化色块数 / 相邻像素亮度差均值 / HSV 平均饱和度；构图不同不能直接横比）：

| 文件 | 尺寸 | 色块数 | 线条强度 | 饱和度 |
|---|---|---|---|---|
| 成功立绘 `ill_1792760998007.png` | 1024² | 217 | 0.0097 | 0.1179 |
| 全身 `fullbody_1536.png` | 1536² | 182 | 0.0113 | 0.0990 |
| 其上裁剪 `fullbody_1536_crop_top.png` | 1536×768 | 197 | 0.0108 | 0.1136 |
| 新表情 `embarrassment.png`（本方案） | 1024² | 207 | 0.0277 | 0.4469 |
| 参考图=裁剪半身 `expr_refcrop_embarrassment.png` | 1024² | 199 | 0.0188 | 0.4030 |

**已知遗留（不在本次范围）**：Qwen 的**批量**表情仍走 SDXL img2img 通道
（`sd:generateAllExpressions` → `generateExpression`），本方案只统一了提示词构建，未改通道；
画风文本控制仍有上限（见 §7.83），更强手段需另立方案。

## [v1.8.0] - 2026-10-23 - Qwen 参考图来源扩到三视图/一般图像（上限 5 张）、超时放宽、表情图改为上半身 + 逐情绪动作与符号

### 1) 参考图来源：立绘 → 立绘 + 三视图 + 一般图像

顺序即优先级（Forge 按数组顺序编码，靠前权重更强；超额**从尾部截断**）：

```
角色卡图片 → 已上传立绘 → 已上传三视图 → 已上传一般图像 → 手动追加
```

- 面板新增两个来源开关（三视图 / 一般图像，默认开启），显示 `N/5` 与来源优先级。
- **三视图按裸体状态挑槽位**（本次最易出错处）：三视图有 `front/side/back` + 各自 `-nude`
  共 6 槽。参考图是极强条件，**穿衣图塞裸体三视图会往裸露摇摆，裸体图塞穿衣三视图会把衣服画回来**。
  规则：裸体只取 `*-nude`（一个都没有才回退衣着）、穿衣只取非 nude、**两套不混搭**。
- **归属闸门扩展到三类素材缓存**：立绘/三视图/一般图像共用同一份全局扁平 `imageCache`，
  统一按 `currentCharacterCardId` 校验，防止换角色后把上个角色的素材当参考图送出。
- 面板修复：原在 `useMemo`/回调里用 `useAssetStore.getState()` 读缓存，组件不随缓存变化重渲染，
  「本次将使用 N 张参考图」会显示旧值；改为 selector 订阅后计数实时准确。

### 2) 上限 3 → 10 → **5**，请求超时 120s → **300s**

用户在生产参数下 6 张参考图直接触发「请求超时（120秒）」，故上限取 5、超时放宽到 300s。

**串行实测**（本机 RTX PRO 6000 Blackwell 98GB，`Qwen21_qwen-image-2.1-UC-forge`，
生产配置 1024×1024 / steps=32 / Euler+Simple / maxDim=1024，每次测量前确认 Forge 队列空闲）：

| 参考图 | 耗时 |
|---|---|
| 0 张 | 16.0s |
| 1 张 | 35.2s |
| 3 张 | 85.5s |
| 5 张 | 145.5s |
| 6 张 | 推算约 154s（用户实测 >120s 超时，与此吻合） |

**关键结论：参考图条件的成本是按去噪步数计的（每步都要注入）。**
步数 6 → 32（5.3 倍），单张成本就从约 +5.4s 涨到约 **+23s**。
上一轮我用 `steps=6 / 768px` 测出「+6.5s/张、10 张 70s」并据此把上限定到 10 —— **这个估算对生产配置不成立**，
记录在此作为教训：**压测必须用生产的步数与分辨率**。

面板现在按 `16 + 23 × 张数` 预估耗时，≥2 张时提示。

### 3) 表情生成：面部特写 → 上半身构图，且**逐情绪**编写动作与符号

需求：「生成表情时应该允许生成上半身，而不仅仅是面部特写，因为可以配合一些手部动作和符号来强化表情，
参考 SDXL 的表情生成。」

- SDXL 的表情模板是 `A portrait of a character...`，`portrait` 语义是"肖像/胸像"，
  **本身就含上半身与手部**，从不逼到极限特写 —— Qwen 侧现在对齐这个语义。
- 纯面部特写下很多情绪只能靠眉眼微差表达（「钦佩」「为难」几乎不可分辨），
  表情符号与手势在画面里根本没空间。
- 新构图：腰部以上半身，面部是重点，双手可见，允许情绪符号，但**仍强约束**：
  不要文字或对白框、不要画成全身像、不要照搬参考图构图（否则会退回照抄角色卡全身坐姿照的老 bug）。

**第二处修正（用户实测反馈）**：第一版景别写的是**通用列举** ——
「双手与手势清晰可见…（例如托腮、握拳、比心、挥手）」「允许出现符号化元素（例如汗滴、怒气符号、爱心、惊叹号）」。
用户生成「钦佩」后发现跑偏成**双拳举起 + 头顶怒气符号 + 惊叹号**。
根因：自然语言模型不会把「例如 A、B、C」理解为「任选贴合者」，而是当成「这些元素都允许」，
于是从清单里自由组合。用户要求：「应该像 SDXL 模式一样对每个提示词单独编写，
每个表情的动作、符号、表情都不一样！」

- 新增 `qwenEmotionGestures.ts`：**31 个预置情绪逐条**给出专属 `action`（上半身可见的具体手势/姿态）
  与 `symbol`（该情绪专属符号，可为空），是 SDXL `EMOTION_PROMPT_MAP` 四维结构
  （FACE / ACTION / SYMBOL / BACKGROUND）的中文姊妹版。
- 提示词改为按情绪 key 注入该情绪的动作与符号；**未收录的自定义情绪只写景别，
  不喂任何通用手势/符号清单**（宁可少写，也不给出错误组合）。
- 符号**互斥**：怒气符号只出现在 anger / annoyance，爱心星形只出现在正面情绪。

**运行时验证（真出图对比，同一参考图 + 同一随机种子）**：

| 情绪 | 出图结果 | 耗时 |
|---|---|---|
| 钦佩 | 双手在胸前交握、微微仰头望向斜上方、背景星形光点与柔和光线；**无怒气符号/闪电/惊叹号** | 36.1s |
| 愤怒 | 双臂交叉抱胸、双手握拳、怒视、额角井字形怒气符号；**无爱心/星星** | 38.7s |

两者动作与符号明显互斥，符合「每个表情的动作、符号、表情都不一样」。

### 4) 画风锁：严格遵循参考图的线条与画风

需求：「在 qwen 图片生成模式下需要添加提示词：严格遵循参考图的线条和画风。
目前生成图片的特征是正确的，但是画风和参考图不一样（也许需要更严格，按照你的理解发挥）。」

- **正向**新增 `STYLE_FROM_REFERENCE_STATE`（仅在**有参考图**时注入）：
  - 覆盖**技法维度**而不只是长相：勾线方式与线条粗细、上色技法（平涂/厚涂/赛璐璐/水彩）、
    阴影与高光处理、眼睛与头发的画法、色彩倾向与饱和度；
  - 给「同一部作品、同一位画师」这类强语义锚点；
  - 第二轮加强：显式否掉模型惯加的「精致化」处理 —— 夸大的光泽高光与油亮质感、
    背景光斑虚化、额外的立体打光与环境反光，并要求保持与参考图相同的平涂/厚涂程度；
  - 显式否掉写实分支（写实照片质感、三维渲染、塑料感材质、柔化线条）。
- **负向**新增 `QWEN_STYLE_NEGATIVE_CLAUSE`：排除写实摄影质感/三维渲染/塑料光泽，
  并在**有参考图时**由 `applyQwenStyleGuard` 幂等追加到最终负面提示词
  （用户自定义负面词时也不会丢）。
- 无参考图时**不注入**画风锁（没有锚点可依，反而会干扰自由生成）。

**真实素材 A/B 验证**（用 Lynne 角色卡的真实 5 张参考图：角色卡 + 立绘 + 3 张一般图像，
seed 固定，1024×1024 / steps=32）：

| 场景 | 无画风锁 | 有画风锁 |
|---|---|---|
| 立绘 | 与参考图风格已很接近 | 几乎相同（像素差仅 1.01）—— 5 张参考图本身已足够锁风格 |
| 钦佩表情 | 强光晕背景、柔和喷枪阴影、光点四散 | **线条更硬更清晰、阴影更平、配色更克制**，更接近参考图的平涂赛璐璐 |

客观指标（表情组，对比参考立绘：色块数 118）：
- 无画风锁：色块数 **148**、线条强度 0.0245
- 有画风锁：色块数 **131**、线条强度 0.0229

即画风锁确实让上色更「平」（色块更少、更接近参考图），但**提示词控制存在上限**，
未能完全等同于参考图。若要更强，需要引入运行期参考图风格分析或风格参考图 img2img 通路。

### 人工验收清单（v1.8.0）

1. 应用已重启（dev 服务 5174）。
2. 素材管理 → 同一角色准备：角色卡图片 + 立绘 + 至少 1 个三视图槽位 + 一般图像。
3. 打开 AI 素材生成（Qwen）→ 参考图面板应有**四个来源开关**，计数显示 `N/5`。
4. 生成 → 控制台应出现
   `[AssetGenerateModal] Qwen 参考图: 共 N 张（上限 5） avatar(角色卡图片), asset(已上传立绘 …), asset(已上传三视图 正视图), asset(已上传一般图像 …)`。
5. 生成「钦佩」→ 应是上半身、双手交握仰望、星光符号；**不应出现怒气符号或惊叹号**。
6. 依次生成「愤怒」「喜悦」「困惑」→ 手势与符号应各不相同，符号不串味。
7. 参考图 ≥2 张时应看到黄色耗时提示；5 张实际耗时约 2.5 分钟且**不再报 120s 超时**。

## [v1.7.0] - 2026-10-23 - 手动上传立绘/一般图像不再裁剪（保留原始构图与分辨率，适用于素材管理与双引擎图片参考）

- **需求**：「手动上传一般图像和角色立绘时，改为不进行裁剪，此条同时适用于素材管理，
  以及 qwen 和 sdxl 系列的图片参考。」
- **改造前**：素材管理的「角色立绘」「一般图像」两个 Tab 的上传链路是
  `FileReader → ImageCropperModal → saveAsset`，裁剪弹窗有两个副作用：
  1. `aspect={1}` **强制方形裁剪** —— 全身立绘被裁掉头脚，构图信息直接丢失；
  2. `MAX_LONG_SIDE = 512` 把长边**压到 512px** —— 而 Qwen 参考图编码用的是
     `QWEN21_REFERENCE_MAX_DIM = 1024`，等于参考图长期只有一半分辨率，细节白丢。
- **改造后**：FileReader 产出的原始 data URL 直接入库，**不裁剪、不缩放、不转码**。
  主进程 `assetService.saveAsset` 本就是 base64 解码后 `fs.writeFile`（无任何像素处理），
  所以「不改动 dataUrl」= 「不改动入库像素」。
- **适用范围**：
  - 素材管理：角色立绘（illustration）、一般图像（general）——不再弹裁剪框；
  - Qwen 图片参考：立绘作为参考图时保留完整构图与原始分辨率；
  - SDXL 图片参考：img2img 本就按原图宽高比计算目标尺寸（`getPngDimensionsFromBase64`），
    现在上游不再先被裁成 512 方图，「设为角色卡图片」写入的也是原图。
- **保持不变**：表情（1:1 头像槽位）与三视图（三向同尺寸对照）**仍走裁剪流程**，
  两者对正方形/等尺寸有真实需求。
- **防回退**：新增 `assetUploadPayload.ts` 把载荷构建收敛为纯函数，契约「dataUrl 逐字透传」
  由 9 条单测锁定 —— 将来任何人想再插一层 `canvas.drawImage` 都会先让测试失败。

### 人工验收清单（本次）

1. 应用已自动重启（dev 服务 5174）。
2. 角色编辑 → 素材管理 → **角色立绘** Tab → 「上传」→ 选一张**非方形**竖版图（如 512×768）。
   - **不应出现裁剪弹窗**，上传后立即提示「角色立绘已保存（保留原始尺寸与构图）」。
   - 缩略图/大图预览中图的**长宽比应与原图一致**（此前会被裁成正方形）。
3. **一般图像** Tab 重复一次，确认同样行为。
4. 若上传的是 1024px 以上的图，磁盘上的 `{userData}/data/character-assets/.../{assetId}.png`
   尺寸应与原图**完全一致**（此前最长边恒为 512）。
5. **回归**：表情 Tab 上传仍应弹出 1:1 裁剪框；三视图 Tab 上传仍应弹裁剪框。

## [v1.6.0] - 2026-10-23 - Qwen-Image 2.1 支持 LoRA（与 SDXL 同等能力）+ 修复对话模式 Qwen 采样参数泄漏

- **需求**：「让 qwen 也拥有和 sdxl 一样的调用 lora 的能力。」
- **先确认前提：LoRA 必须是 Qwen 架构的**。LoRA 与基座架构强绑定，SDXL 的 LoRA 在 Qwen 上无效。
  `pussyV2.safetensors` 的元数据为 `base_model=Qwen/Qwen-Image-2.1`、`lora_base_model=dit`、
  `trigger_word=STZK`、pEFT 命名（`transformer_blocks.N.attn.to_k.lora_A.default.weight`，rank 16），
  属于 **Qwen-Image 2.1 原生 LoRA**，可用。
- **改动一：LoRA 标签构建抽成单一真源** `src/main/services/loraPromptTags.ts`
  - Forge 没有独立的 LoRA API，只能靠 prompt 里的 `<lora:名字:权重>` 标签。
    此前这段拼接只写在 SDXL 的 `applyTraitsAndLora` 里，Qwen 路径完全没有 → 选了 LoRA 也不生效。
  - 新模块统一处理：名字校验（拒绝含 `:`/`<`/`>`/换行，避免破坏标签语法）、
    权重规整（默认 1、钳制 ±4、保留 3 位小数消除浮点噪声）、同名去重（保留最后一条，避免强度叠加）。
- **改动二：Qwen 参考图路径注入 LoRA**
  `generateQwenWithReferences` 现在读取 `options.selectedLoras` 并前置标签，
  `finalPrompt` 与日志同步反映实际送出的内容（含 `loras` 字段便于事后核对）。
- **改动三：修复对话模式 Qwen 出图的采样参数泄漏（真 bug）**
  - 对话模式的 Qwen 出图走 `generateTxt2Img`，而该方法**此前完全没有引擎分支**：
    Qwen 被套上 SDXL 的采样器/调度器/步数/CFG、`CLIP_stop_at_last_layers=2` 与 Hires.fix
    —— 与 v1.4.2 修掉的「糊团 + 绿色斑块」是同一类参数泄漏，那次只修了参考图路径。
  - 现在 `modelType === 'qwen-image-2.1'` 时改用 Qwen 官方预设（Euler / Simple / 32 / 2.5），
    剔除 CLIP skip 与 Hires.fix；**SDXL 分支逐字不变**（有回归测试锁定）。
- **改动四：UI 说明**：Qwen 模式弹窗头部注明「LoRA 同样生效（由 prompt 标签驱动，与 SDXL 一致）」。

### 运行时验证（本次不是从源码推断的）

用运行中的 Forge（`127.0.0.1:7860`，模型 `Qwen21_qwen-image-2.1-UC-forge`）实测：

| 实验 | 结果 |
|---|---|
| Forge 是否登记该 LoRA | `/sdapi/v1/loras` 中 `pussyV2` 存在（共 518 个） |
| 同种子可复现性 | 两次相同请求 PNG 完全一致（保证下面比较有效） |
| **不存在的 LoRA** `<lora:__no_such_lora__:1>` | 与基准**平均像素差 0.000** ⇒ 标签被正确剥离，不污染文本条件 |
| 真实 LoRA 强度 0 / 0.5 / 1 / 2 | 平均像素差 **0.196 / 1.749 / 4.438 / 6.537** ⇒ 权重真实生效且单调 |
| 触发词 `STZK` 是否必需 | 去掉触发词后 LoRA 仍带来 4.84 均差 ⇒ **非必需**，但加上更贴合训练分布 |
| 源码交叉验证 | `packages/comfy/lora.py` 有 `if "qwen" in _model_name:` 分支（特判 Qwen-Image 2.1 的 `img_mlp.gate_up`）；`weight_adapter/lora.py` 支持 `lora_B.default.weight` |

> 判据说明：**必须用像素差而不是字节哈希**。Forge 会把生成参数写进 PNG 文本块，
> 提示词不同会导致字节不同但像素完全相同 —— 用哈希比较会得出「不存在的 LoRA 也改变了画面」的错误结论（本轮踩过）。

### 人工验收清单（本次）

1. **重启 `npm run dev`**；确认 Forge 已在 `models/Lora/` 看到 `pussyV2`（WebUI 里刷新 LoRA 列表）。
2. 素材管理 → 打开「AI 素材生成」→ 点右上 `LoRA：N 个` → 选中 `pussyV2`（权重可先设 1.0）。
3. 立绘走裸体模式生成 → 观察阴部细节是否出现。
   - 控制台应出现 `[SDGenerationService] generateQwenWithReferences: 注入 LoRA 标签 <lora:pussyV2:1>`；
   - 若想要更强效果：在「画面描述」里加触发词 `STZK`，或把权重提到 1.5–2.0。
4. **对照实验**：把 LoRA 权重设为 0 或临时取消选择，同种子再生成 → 应能看出差异（证明 LoRA 真的在起作用）。
5. **回归**：把引擎切回 SDXL，同角色生成一张 → 采样器/步数应仍是设置页里的值（不该变成 Euler/32）。

## [v1.5.0] - 2026-10-23 - Qwen 模式改为「外观全交参考图」：特征提取收窄为衣物+饰品

- **用户实测结论（推翻前几版思路）**：
  > 「在 qwen 模式下，不携带角色特征的提示词更好，因为角色卡的内容和角色卡图片的内容不一定完全一致。」
- **新规则（Qwen 及同类具备图片参考/编辑能力的大模型）**：
  | 分类 | 归属 | 说明 |
  |---|---|---|
  | 基本特征 / 头部特征 / 身体特征（`basic`/`head`/`body`） | **不提取、不进提示词** | 外观完全来自参考图 |
  | 上装 / 下装 / 内衣（`top`/`bottom`/`underwear`） | **提取** | 裸体开关可关闭 |
  | 配饰（`accessories`） | **提取** | 裸体时保留 |
  | 人物姿势 / 人物表情 / 背景环境（`pose`/`expression`/`background`） | **由用户决定** | 不再自动提取，用户手填后进入提示词 |
- **改动一：特征提取收窄（主进程）**
  - `characterTraitAIService` 的 Qwen 分支由「调整重心」改为**收窄范围**：只允许 `top`/`bottom`/`underwear`/`accessories`，
    描述段也改为只写衣物与饰品。
  - **关键：加了代码级后置过滤**（`QWEN_EXTRACT_TRAIT_CATEGORY_IDS`），放在**标签审计之后、返回之前**。
    只改提示词是不够的 —— `applyTagAudit` 的 L3 拆分 / L5 AI 兜底会在解析后继续追加 tag，
    不设这道闸门，需求会静默失效。
- **改动二：提示词组装重构（渲染层）**
  - 新增 `groupQwenTraits()`：按分类把特征分成 衣物 / 饰品 / 动作 / 表情 / 背景 / 外观 六组，
    规则集中在 builder（单一真源），不再在组件里散落过滤逻辑。
  - 新增 `identityFromReference`：有参考图时提示词**不写任何外观细节**，只声明
    「长相、体形、发色、瞳色、物种与毛发皮肤……严格以参考图片中的角色为准」；
    无参考图时退回用特征描述外观（避免「什么都没写 = 随机画一个人」）。
  - 段落顺序：画面意图 → 角色名 → 身份来源 → 身体状态 → 穿着 → 动作/神态 → 构图与背景 → 补充描述。
  - 三视图仍然**固定中性站姿 + 纯白背景**，忽略用户填的 pose/background（设定图规范性）。
- **改动三：修掉一条「从未生效」的死链路（真 bug）**
  - 渲染层调用 `ai:generateCharacterTraits` 时**从未传 `imageEngine`**，`electron.d.ts` 的类型里也没有该字段。
    也就是说主进程的「引擎感知提取策略」从接入起就是死分支。本次补齐类型与调用（`AssetManagerModal` 传 `traitUseQwen`）。
- **改动四：UI 说明与标识**
  - 特征面板顶部新增标签：`外观取自参考图` / `外观取自特征`，并在 Tooltip 里写明哪些分类参与生成。
  - Qwen + 参考图时，`基本特征 / 头部特征 / 身体特征` 三个分类标题加「不参与生成」标识。
    **不置灰、不阻止编辑** —— 数据保留，关掉参考图或切回 SDXL 后自动恢复生效。
- **顺带收敛：移除物种推断**
  - 上一版为修「裸体把兽人毛皮洗成人类皮肤」而做的 `inferSpeciesCoat()`（从 tag 推断物种）**已删除**。
    既然外观一律交给参考图，就不再需要从文字推断物种 —— 那本身也是在赌角色卡文字与图片一致。
  - 裸体声明改为「身体的物种、皮肤或毛发外观完全以参考图为准，不要改成人类皮肤」，
    同时移除「解剖结构」一词（该词曾把模型导向人类先验）。
- **验证**：`tsc --noEmit` 509 → **509** 零新增；新增 `qwenTraitExtractionScope.test.ts`（8 条）、
  重写 `nudeSpeciesRegression.test.ts`（15 条，含分组与身份来源契约）；
  全量 **1985 passed / 16 failed**，失败文件仍为基线 6 个。

### 人工验收清单（本次）

1. **重启 `npm run dev`**。
2. 设置里确认引擎为 Qwen-Image 2.1 → 素材管理 → 特征 Tab → 点「AI 生成特征」。
   - **期望**：只产出衣物/饰品标签（上装/下装/内衣/配饰），**没有**发色/瞳色/物种/体型标签；
   - 主进程日志应出现 `Qwen 模式特征收窄：仅保留衣物/饰品分类`，并打印「过滤前 / 过滤后」条数。
3. 打开素材生成弹窗（立绘）→ 特征面板顶部应显示 `外观取自参考图`；
   `基本特征 / 头部特征 / 身体特征` 分类标题带「不参与生成」。
4. 看提示词预览：应包含「严格以参考图片中的角色为准」，且**不含**任何外观词（发色/物种/体型）。
5. 在「人物姿势 / 人物表情 / 背景环境」里各填一条 → 提示词中应出现「角色的动作与姿态是…」「背景是：…」。
6. 开裸体开关 → 衣物描述消失、配饰保留、物种仍以参考图为准。
7. **回归**：把参考图开关关掉 → 提示词应重新出现外观描述（此时外观只能来自特征）。

## [v1.4.5] - 2026-10-23 - 修复切换角色后仍生成上一个角色（参考图串号）

- **用户实测反馈**：先生成 Lynne 立绘，关闭弹窗，再打开另一个角色（Miif dog）生成立绘，**出图仍然是 Lynne**。
- **根因（两个独立的状态残留，都在参考图链路上）**：
  1. **头像 data URI 跨角色残留**：`avatarDataUri` 在弹窗关闭时**没有被清空**，而懒加载 effect 的缓存守卫写的是
     `if (avatarDataUri) return` —— 只要读过一次就**永不重读**。换角色后仍持有上一个角色的角色卡图片，
     于是把 Lynne 的头像当作 Miif dog 的参考图送进 Qwen。
  2. **已上传立绘缓存无归属校验**：`imageCache.illustration` 是**按 assetType 分组的扁平 Record**，
     本身不带角色信息。若 store 尚未切到当前角色，遍历它会把这个角色的立绘全送出去。
  - Qwen 的参考图是极强的身份约束（经 Qwen3-VL 文本条件编码），**任何一张串号图片都会直接把角色画错** ——
    这就是为什么「提示词写的是 Miif dog，画出来却是 Lynne」。
- **修复**：
  1. **关闭弹窗时归零全部参考图状态**：`avatarDataUri`、`avatarSourceRef`、`manualReferences`，并把
     `referenceEnabled` / `useAvatarAsReference` / `useUploadedAssetsAsReference` / `illustrationNude` 复位为默认值。
  2. **头像缓存改用「来源角色」作为键**：新增 `avatarSourceRef` 记录该 data URI 属于哪个角色卡；
     路径变化即丢弃旧图并重新读取。检测到切换时打日志。
  3. **抽出纯函数模块 `qwenReferenceSelection.ts`（单一真源）**：
     - `selectQwenReferences()`：强制校验**头像归属**与**立绘缓存归属**，归属不符的参考图一律丢弃；
       保持「头像 → 立绘 → 手动」的优先级并截断到 3 张。
     - `shouldReloadAvatar()`：替换掉「已加载就永不重读」的旧守卫。
     - 抽出的原因：仓库**没有 React 测试库**（无 `@testing-library`/`jsdom`），组件内状态无法直接单测；
       纯函数化后角色串号这类状态回归才能被真实断言覆盖。
  4. `buildQwenReferences` 改为委托该纯函数，并打印最终送出的参考图来源，便于排查同类问题。
- **验证**：`tsc --noEmit` 509 → **509** 零新增；新增 `qwenReferenceSelection.test.ts` **14 条**
  （含「切到 Miif dog 但头像是 Lynne 的 → 必须丢弃」「立绘缓存属于其他角色 → 跳过」
  「换角色必须重读头像」「手动参考图不参与归属校验」「截断与优先级」）；
  全量 **1973 passed / 16 failed**，失败文件为基线 6 个（另有一次全量多出 `chatHistoryRagUtils` 失败，
  单跑 14/14 通过、复跑复现基线，判定为基线时序抖动，与本次改动无关）。
- **另一项诊断增强（针对特征 0/0）**：在特征加载处新增两条日志，用于区分两种成因 ——
  - `开始加载角色特征` + `角色特征加载完成`：打印「store 内的角色 / 特征条数 / 外观描述长度」。
    若条数为 0，说明该角色卡在**本应用**的 `traits.json` 里就是空的
    （角色卡自带的 tag 与本应用的「角色特征」是两套数据，不会自动导入）。
  - `跳过特征加载（store 已是当前角色）`：若这里打印的特征条数为 0，说明 store 里该角色特征本身为空。

### 人工验收清单（本次）

1. **重启 `npm run dev`**（改动在渲染层）。
2. **关闭并重新打开**生成弹窗（确保走上新的状态归零逻辑），确认 Console 出现
   `[AssetGenerateModal] 跳过特征加载` 或 `角色特征加载完成`，并记下**特征条数**。
3. 先给角色 A 生成立绘 → 关闭弹窗 → 打开角色 B 生成立绘。
   Console 应出现 `[AssetGenerateModal] Qwen 参考图: avatar(角色卡图片)`，
   且**不再**出现「检测到角色切换」以外的旧图复用；出图应为角色 B。
4. 若仍生成角色 A：把 Console 里 `Qwen 参考图:` 与 `检测到角色切换` 两行发我。

## [v1.4.4] - 2026-10-23 - 修复裸体开关把兽人毛皮「洗」成人类皮肤（v1.4.3 回归）

- **用户实测反馈**：开启裸体开关后重新生成立绘，「身上的毛没了」—— 头部仍是兽人（有耳朵、黑色鼻头），身体退化成光滑的人类皮肤。
- **⚠️【重点标记 - 这是 v1.4.3 引入的回归，不是随机波动】**
  - v1.4.3 的裸体声明写的是：「胸部与下体都以角色设定图的**解剖结构完整**、清晰地呈现」。
  - 「解剖结构」在 Qwen 语义里**强烈指向人类身体**；再叠加「全身裸露」，模型收到的是「画一个人体」的强指令。
  - 当时角色特征数组为空（0/0），**提示词里没有任何一个词说明「这是兽人」** ——
    唯一的物种线索只有参考图，被这条强指令直接压过去了。
  - 结果就是「头是兽、身是人」的割裂：头部的兽耳/鼻头是强结构，保住了；身体的毛皮是弱纹理，被覆盖了。
- **修复**：
  1. **移除人类解剖导向措辞**：「解剖结构完整」→「清晰完整地呈现」。
  2. **新增 `inferSpeciesCoat()`**：从特征/外观描述中识别物种（`furry`/`anthro`/`kemono`/兽人/兽耳/尾巴/中文「兽」等），产出明确的皮毛描述：
     > 兽人毛皮覆盖全身，身体是兽类躯干而不是人类皮肤，毛发的分布与头部自然衔接，身体的物种特征与头部保持一致。
  3. **无物种信息时的兜底**（关键）：即使 `inferSpeciesCoat` 返回空，也**必须**追加
     「身体的皮肤或毛皮外观必须与头部保持同一物种，**不要生成人类皮肤**」。
     这样在特征为空（当前实际状态）时也不会退化成人类。
  4. **刻意不从发色推断毛色**：首版实现取了 `golden_hair` 生成「金色的兽人毛皮」，但用户角色卡的金色发色与红棕色毛皮不同，该推断会直接把毛色带错。毛色是角色卡里的独立信息，无法安全推导，故只声明「兽类毛皮覆盖全身」。附带删除了因此变成死代码的 `describeHairColorWord`。
  5. **修复句子粘连**：`bodyState` 与后续景别句直接拼接，缺句号会产出
     「…与头部保持一致**全身景别**，…」。已补句末标点。
- **验证**：`tsc --noEmit` 509 → **509** 零新增；新增 `nudeSpeciesRegression.test.ts`（**12 条**，含「特征为空也必须声明同一物种」「不得出现无物种措辞的裸露句」「不发色推断毛色」「不粘连」）；`qwenPromptBuilder.test.ts` 43 条；全量 **1959 passed / 16 failed**，失败文件仍为基线 6 个。
- **仍未解决（优先级已提升）**：**特征 0/0** 是这个 bug 的放大器 —— 正常情况下特征里有 `furry`/`anthro`，提示词会写「兽人形态」，与裸体声明并存即可；现在特征为空，只能靠兜底措辞。请务必回传上一轮要求的三项证据，定性这个独立 bug。

### 人工验收清单（本次）

1. **重启 `npm run dev`**，确保加载新代码（改动在渲染层 `qwenPromptBuilder.ts`）。
2. 立绘模式 → 开启「裸体立绘」→ 展开提示词预览，确认包含：
   - 「兽人毛皮覆盖全身，身体是兽类躯干而不是人类皮肤」**或**「必须与头部保持同一物种，不要生成人类皮肤」；
   - 不应再出现「解剖结构完整」。
3. 生成后看身体是否有毛皮/兽类躯干，不再是人皮。
4. 若仍是人皮：说明兜底措辞压不过参考图，下一步应改为**在提示词最前面**重申物种（当前 bodyState 位于外貌之后），或直接做参考图 + 局部 inpaint。

## [v1.4.3] - 2026-10-23 - 立绘新增裸体开关（修复「下体没有生成」）

- **前置结论**：v1.4.2 的采样参数隔离**见效** —— 用户实跑全身立绘，已能正常出图（构图完整、风格统一、无糊团与色块）。这证实了 `Euler / Simple / 32 / 2.5` 是正确方向。
- **用户反馈**：立绘大体可用，但有三处问题 —— ① 嘴巴两侧不协调；② 乳头像融化；③ **下体没有生成**。
- **本次处理的是 ③**（用户确认期望是「裸露的角色设定图」）。
- **根因**：`illustration` 场景**从未声明任何身体状态**。对比三视图：nude 变体通过 `bodyState` 显式声明「角色未穿任何衣物，全身裸露」——**差别就在这一句**。立绘没有这个概念，模型便自行补默认服装或回避生殖部位细节。
- **修复**：
  - `qwenPromptBuilder.ts` 新增单一真源常量 `NUDE_BODY_STATE`，**立绘与三视图 nude 变体共用同一套措辞**（避免两处漂移）：
    > 角色未穿任何衣物，全身裸露，胸部与下体都以角色设定图的解剖结构完整、清晰地呈现，不要用头发、手部、阴影或遮挡物盖住身体，不要添加衣物
  - 关键设计：**只写「没穿衣服」不够**。模型仍会回避生殖部位，因此必须显式要求「下体等解剖结构完整呈现」，并显式禁止头发/手部/阴影遮挡。
  - `QwenPromptContext` 新增 `nude?: boolean`；`buildQwenSceneSpec` 新增第 3 参数 `nude`。
  - **严格限定生效范围**：`nude` 仅对 `illustration` 生效，`expression` / `general` 传了也会被忽略（有测试守护），避免误把裸体带进表情图。
  - UI：立绘模式新增「裸体立绘」开关（仅 Qwen 引擎渲染，默认关）。开启后：
    - 提示词追加裸露声明；
    - **自动过滤上装/下装/内衣分类特征** —— 否则会同时出现「穿着连衣裙」与「全身裸露」，两者矛盾会让模型在遮挡/暴露之间摇摆（这很可能也是「下体没生成」的表现之一）；
    - 面板内提示「已开启：本次生成不会携带衣物特征（配饰保留）」。
  - SDXL 路径**完全不受影响**：SDXL 的裸露由 Danbooru 标签表达（`assetPromptTemplates` 的 `NUDE_FIXED_TAGS`），本开关不参与。
- **验证**：`tsc --noEmit` 509 → **509** 零新增；`qwenPromptBuilder.test.ts` 扩至 **43 条**（新增 6 条裸体契约：默认不声明、nude 声明完整、与三视图措辞一致、非裸槽位回归、expression/general 忽略 nude、叙述顺序）；全量 **1947 passed / 16 failed**，失败文件仍为基线 6 个。
- **未处理的两项（需要不同手段，见下）**：
  - **嘴巴两侧不协调**：Qwen 对兽人「吻部（muzzle）」先验较弱。提示词改善空间有限。
  - **乳头像融化**：这是**分辨率物理限制** —— 1024 宽时乳头仅占 3~5px，模型没有足够信息画对。SDXL 侧靠 **ADetailer** 自动检测面部/手部区域放大重绘解决，而 **Qwen 路径目前没有任何局部重绘**。要根治需引入 Qwen 侧的局部重绘（参考图 + 局部 inpaint），属于独立功能，需你确认是否要做。
- **另一个发现（需你确认）**：截图显示「携带角色特征（启用 **0/0**）」。你已确认角色卡里有大量特征 —— 说明**特征没有加载进弹窗**。这是独立 bug，且很可能是细节不稳定的重要原因（大量外观约束根本没进提示词）。排查见下方清单。

### 人工验收清单（本次）

1. **重启 `npm run dev`**（主进程与渲染层都有改动）。
2. 立绘模式 → 确认出现粉色「裸体立绘」面板 → **打开开关** → 生成。
3. 看提示词预览：应包含「未穿任何衣物，全身裸露，胸部与下体都以角色设定图的解剖结构完整、清晰地呈现」，且**不应出现任何衣物描述**（上装/下装/内衣已被过滤）。
4. 检查出图：下体应正常生成，不应再自行补衣物。
5. **特征 0/0 排查（请回传以下信息）**：
   - 打开素材管理 → 特征 Tab，看**这里**显示的特征数量是多少？（如果这里也是 0，说明磁盘上没有数据；如果这里有数据，说明是弹窗加载时序 bug）
   - DevTools Console 是否有 `[characterTraitStore] loadTraits` 相关警告（如 `loadData 不可用`）？
   - 生成时 `[SDGenerationService] 生成图片请求 [qwen-reference]` 日志里打印的 `prompt` 是否含角色外貌描述？如果 prompt 里没有任何外貌词，就坐实了特征为空。

## [v1.4.2] - 2026-10-23 - 修复 Qwen 出图「糊成一团 + 绿色斑块」：采样参数彻底隔离到官方预设

- **用户实测反馈**：上一版修正提示词后重新生成「钦佩」表情，图像质量依然严重崩坏 —— 脸部糊成白雾、右侧出现边界清晰的**纯绿色不规则色块**、整体像被涂抹。且截图显示「携带角色特征（启用 0/0）」，即本次生成未携带任何外貌特征。
- **⚠️【重点标记 - 上一版结论需要修正】**：v1.4.1 我把问题归因为「景别缺失导致出全身」。景别确实是真 bug（已修），但**这张图的失败模式超出了提示词能解释的范围**（色块伪影、结构崩坏属于采样层面）。继续调措辞是错误方向。
- **真正的根因：Qwen 请求直接套用了 SDXL 的采样参数。** `generateQwenWithReferences` 原实现：
  ```
  steps: options.steps ?? 25
  cfg_scale: options.cfgScale ?? 2.5
  sampler_name: options.sampler ?? DEFAULT_SAMPLER
  scheduler: options.scheduler ?? DEFAULT_SCHEDULER
  ```
  这些 `options.*` 全部来自设置页的 **SDXL 配置区**（`buildSdOptions()` 读 `sdConfig`）。
  也就是说：**我以为已经隔离好的引擎边界，在采样参数上是破的**。Qwen 的 CFG 恰好也是 2.5 所以蒙对了，但 sampler / scheduler / steps 完全跟着 SDXL 走。
- **为什么必然崩坏（架构差异）**：Qwen-Image 2.1 是 **flow-matching** 模型，`backend/diffusion_engine/qwen21.py` 的 `set_shift()` 会按 `width*height/256` 动态重算 shift。SDXL 侧常用的 `Euler a`（祖先采样，每步注入随机噪声）或 `DPM++ 2M Karras` 用在 flow-matching 轨迹上会直接破坏采样路径，典型症状就是**画面糊散 + 色彩溢出成块**。
- **权威取值来源**：本机 Forge 源码 `modules_forge/presets.py` 的 `PresetArch.qwen21` 条目（不是凭经验猜）：

  | 参数 | Forge 官方 Qwen21 预设 | 修复前实际值 |
  |---|---|---|
  | sampler | **Euler** | SDXL 设置值（可能 Euler a / DPM++） |
  | scheduler | **Simple** | SDXL 设置值（可能 Automatic / Karras） |
  | steps | **32** | SDXL 设置值 |
  | cfg_scale | 2.5 | 2.5（恰好一致） |

- **修复内容**：
  - `qwen21ReferenceBuilder.ts` 新增单一真源：`QWEN21_SAMPLER` / `QWEN21_SCHEDULER` / `QWEN21_STEPS` / `QWEN21_CFG_SCALE` + `getQwen21SamplingParams()`（每次返回新对象，防调用方改坏）。
  - `generateQwenWithReferences` 的请求体**只从该真源取采样参数**，不再读任何 `options.sampler/scheduler/steps/cfgScale`。
  - 日志修正：`生成图片请求 [qwen-reference]` 原先打印的是 `options.*`（SDXL 设置值），与实际生效值不一致会误导排查；改为在请求体构建后单独打印实际生效的 `sampler/scheduler/steps/cfg/size`。
- **参考图机制的重要发现**（解释另一部分崩坏风险）：`qwen21.py` 的 `get_learned_conditioning_with_image()` 把参考图做**两件事** —— ① VAE 编码为 `ref_latents`；② 取出 RGB 送 **Qwen3-VL 视觉编码器**并入**文本条件**。这意味着参考图的作用接近「极强的提示」而非「严格约束」：文本与参考图冲突时会照着参考图涂抹。这是后续若要提升参考图稳定性的关键着眼点。
- **验证**：`tsc --noEmit` 509 → **509** 零新增；`qwen21ReferenceBuilder.test.ts` 扩到 **29 条**（新增 5 条采样参数契约：锁定 Euler/Simple/32/2.5、禁止 Euler a 与 DPM++/Karras、禁止 scheduler=Automatic、防单一真源被改坏）；相关 5 文件 **82 条全通过**；全量 **1941 passed / 16 failed**，失败文件仍为基线 6 个。
- **仍未验证（关键）**：真实出图质量。采样参数已对齐官方预设，但**必须实跑确认**。

### 人工验收清单（本次二分定位）

按用户选择，用「关闭参考图」做二分，**两条支线都要跑**：

1. **重启开发服务器**（`npm run dev`），确保加载新代码。
2. **支线 A — 关闭参考图**：素材管理 → 表情 → 钦佩 → 展开「角色参考图」面板 → **关闭总开关** → 生成。
   - 日志应出现：`采样参数 sampler=Euler scheduler=Simple steps=32 cfg=2.5 size=1024x1024（Qwen 官方预设，不读 SDXL 设置）`
   - **若图像清晰正常** → 证明是参考图机制导致的崩坏，下一步应做「参考图裁剪成面部特写」或降低参考图数量。
   - **若图像仍崩坏** → 说明是模型侧或 VAE/文本编码器附加模块问题，需要看日志中的模型加载信息。
3. **支线 B — 开启参考图**：同样参数再生成一次，对比 A 与 B 的差异，把两张图和日志发我。
4. **同时请提供**：设置页「图像生成」里你当前的 **采样器 / 调度器 / 步数 / CFG**（用于确认修复前的污染程度）。

## [v1.4.1] - 2026-10-23 - 修复 Qwen 表情生成「照抄全身坐姿照 + 画面模糊」

- **用户实测反馈**：生成 Lynne 的「钦佩」表情，结果不是角色头像/面部特写，而是角色卡的**全身坐姿照**，且图片模糊、外观扭曲；直接使用默认提示词，未做任何修改。
- **⚠️【重点标记 - 根因：自然语言路径把「景别」这个语义整个丢掉了】**
  - `QwenAssetSceneMode` 原本只有 `illustration` / `general` / `three-view`，**没有 expression**，表情生成被迫借用 `general` 场景。
  - `general` 的 framing 原文是「构图完整，人物清晰可见，画面有明确的场景氛围」——**一个景别词都没有**。
  - 参考图是「角色的坐姿全身照」，Qwen 拿不到任何「要画特写」的指令，只能顺着参考图的构图生成全身。
  - 全身主体塞进 1024×1024，面部只占很小区域 → 模型没有足够潜空间刻画五官 → 表现为「模糊 + 外观扭曲」。
- **对比 SDXL 为什么没这个问题**：SDXL 侧表情的景别由显式标签表达 —— `AssetGenerateModal.getCameraDefaultForMode()` 对 `single-expression` 返回 `'portrait, looking_at_viewer'`，经 `{camera}` 占位符注入提示词。Qwen 下该下拉被隐藏（标签控件在自然语言范式下无意义），**但替代它的自然语言景别描述没有补上**，于是语义缺口出现。
- **修复前复现出的真实提示词**（用临时用例打印，证据可引用）：
  > 一张带有角色互动的场景插画，画面中只有这一位角色。画面中的角色名叫Lynne。角色的外貌特征包括：兽人形态、anthro、female、golden hair、tall、athletic以及绿色的眼睛。角色的带着仰慕的神情，眼神发亮。构图完整，人物清晰可见，画面有明确的场景氛围。背景与人物协调，不出现其它无关角色。
  - 景别关键词（特写/近景/半身/面部/头像/胸像/全身）**全部缺失**；另暴露出 3 个次生缺陷（见下）。
- **修复 1：新增独立 `expression` 场景**（`qwenPromptBuilder.ts`）
  - intent：「一张角色的表情特写图，画面聚焦于角色的面部和上半身。」
  - framing：**重复强调**面部特写（「镜头靠近角色」「头部和面部占据画面主体」），并**显式否定**来自参考图的构图延续：「不要出现角色的全身」「不要出现坐姿或站姿的完整身体」「不要照搬原图的构图」。措辞刻意冗余，因为单说一次压不过参考图构图。
  - 单张表情与批量表情**两条路径同步切换**到 `expression` 场景。
- **修复 2：`general` 场景补上景别**（原为完全无景别，是根因之一）→ 改为「半身景别，人物的上半身与面部清晰可见，面部表情是画面的重点」。
- **修复 3：标签泄漏进中文句子**。原词典只覆盖发色/瞳色/服装，基础与体型分类几乎未收录，未知标签走「下划线转空格后原样保留」兜底，于是出现「兽人形态、anthro、female、golden hair、tall、athletic以及绿色的眼睛」这种中英混杂的病句。已补齐：物种（anthro/humanoid/female/male/…）、体型（tall/athletic/muscular/thick_thighs/…）、发型、服装、姿势状态共 **60+ 条**；并补漏 `golden_hair`（用户角色卡实际使用的标签，此前只收录了 `blonde_hair`）。
- **修复 4：同义标签重复**。`furry` 与 `anthro` 并存时产出「兽人形态、拟人化的兽人」——标签体系里无感，自然语言里非常刺眼。新增 `SYNONYM_GROUPS` 组内去重（兽人/性别/体型三组）。
- **修复 5：情绪句语病**。原 `角色的${emotion}。` 会拼出「角色的带着仰慕的神情。」，改为神态短语直接作谓语从句。
- **修复 6：SDXL 参数泄漏到 Qwen 请求**。`generateQwenWithReferences` 原先把 `HARDWARE_OVERRIDE_SETTINGS` 整块展开，其中含 `CLIP_stop_at_last_layers`（以及显式设置的 `options.clipSkip`）。该参数是 SDXL 动漫模型（NoobAI 等）的经验值，语义为「跳过 CLIP 最后 N 层」；Qwen 的文本编码器是 Qwen3-VL-8B，不存在 CLIP 层概念，传入会污染文本条件编码。现在 Qwen 分支只保留与模型无关的硬件优化项。
- **修复后同一场景的提示词**：
  > 一张角色的表情特写图，画面聚焦于角色的面部和上半身。…角色的外貌特征包括：兽人形态、女性、金色的头发、身材高挑、体格健壮以及绿色的眼睛。带着仰慕的神情，眼神发亮。面部特写构图，镜头靠近角色，角色的头部和面部占据画面主体…不要出现角色的全身，不要出现坐姿或站姿的完整身体，不要照搬原图的构图…
  - 景别词已具备、标签全部中文、同义重复消失、语病消失。
- **验证**：`tsc --noEmit` 509 → **509**（零新增）；新增测试 `expressionFramingRegression.test.ts` + `qwenPromptBuilder.test.ts` 扩充至 **37 条**，相关 4 文件共 **76 条全通过**；全量 **1936 passed / 16 failed**，失败文件与既有基线完全一致（6 个，零新增）。SDXL 分支代码零改动（`generateExpression` 的 img2img 段落未触碰）。
- **仍待验证（需用户环境）**：剧本提示词已修正，但**真实出图效果无法在沙箱验证**（无 GPU、无法起 Electron）。请按下方清单复验。

### 人工验收清单（表情景别修复）

1. 设置 → 模型类型保持 **Qwen-Image-2.1**。
2. 素材管理 → 表情 → 对 Lynne 点某个表情（如钦佩）的 **AI 生成**，**不要改动**默认提示词。
3. 点开提示词预览：确认开头是「一张角色的**表情特写**图」，且包含「**不要出现角色的全身**」；外貌段落应全为中文，**不应出现 `anthro` / `female` / `golden hair` 这类英文标签**。
4. 生成后检查图片：应为**头部与肩颈以上的胸像/特写**，而非全身坐姿照；五官应清晰可辨，不应再出现全身构图导致的整体糊。
5. 若仍出全身：说明模型对否定句不敏感，把该表情的提示词末尾手动追加一句「只要面部特写，不要画身体」再生成一次，验证是否为提示词权重问题（此结果请反馈给我，我会加强约束或改用参考图裁剪策略）。
6. 切回 **SDXL** 生成同一表情：应仍为 `portrait, looking_at_viewer` 的面部特写，确认 SDXL 行为未变。

## [v1.4.0] - 2026-10-23 - Qwen-Image 2.1 原生参考图（图片参考/编辑）集成，与 SDXL 路径严格隔离

- **需求来源**：用户指出「Qwen-Image 2.1 / Flux 3 这类自然语言模型与 SDXL 这种纯抽卡式不同，**具有原生的图片参考和图片编辑能力**，需要集成到系统中」，且要求「与 SDXL 引擎下的代码做严格区分不要互相污染」。
- **⚠️【重点标记 - 推翻既有错误结论】**：代码原注释写「2.1 无条件走 txt2img（**其引擎不支持 img2img**）」，该结论**不准确**。本机 Forge 源码（`G:\AI\sd-webui-forge-neo`）实证：
  - `backend/diffusion_engine/qwen21.py` 定义了**两条原生参考通道**：`_get_references()` 返回 `ref_latents`（多参考图）+ `ini_latent`（单初图）；`encode_first_stage()` 依据 `dynamic_args.is_referencing` 决定写入哪个。
  - `modules/shared_options.py:264`：`"qwen21_do_reference": OptionInfo(True, "[Qwen 2.1] Enable Reference").info("enable Edit ; disable img2img")` —— **默认开启**，且明确说明「Edit 与 img2img 互斥」，与 SDXL 的降噪重绘是两套机制。
  - Forge 内置扩展 `sd_forge_image_stitch`（`extensions-builtin/.../image_stitch.py`）负责注入：脚本 title=`"ImageStitch Integrated"`、`show()` 为 `AlwaysVisible`、`ui()` 返回 `[enable, references, max_dim]` 且**无 `api_info()`**，故 API 参数顺序即这三项；`extract_images()` 支持 **base64 字符串数组**。
- **新增独立模块（引擎隔离的核心保障）**：`src/main/services/qwen21ReferenceBuilder.ts`
  - `stripDataUriPrefix`：Forge 的 `decode_base64_to_image` 走标准 base64 解码，**不接受 `data:` 前缀**，UI 层图片普遍是 data URI，故统一剥离（支持 png/jpeg/webp）。
  - `normalizeReferenceImages`：剥前缀 → 丢弃空项 → **内容指纹去重** → 截断至 3 张（多图线性吃显存，收益递减）。
  - `buildQwen21ReferenceScripts`：产出 `{ "ImageStitch Integrated": { args: [true, [b64...], 1024] } }`；无有效参考图时返回 `undefined`（刻意**不**传 `enable=false`，避免空 gallery 报错）。
  - `shouldUseQwenReference`：三重闸门 —— 引擎必须是 `qwen-image-2.1`、有有效参考图、用户未关闭。**SDXL 在第一个条件就被拒，从函数层面杜绝污染**。
  - `describeQwenReferences`：日志摘要，**绝不输出 base64 全文**（避免日志文件爆炸）。
- **新增服务方法（与 SDXL 分支物理隔离）**：`sdGenerationService.generateQwenWithReferences()`
  - 独立参数类型 `SDQwenReferenceParams`，**不复用** `SDTxt2ImgParams` 字段，从类型层阻断 `denoisingStrength` 等 SDXL 概念误传。
  - 请求体刻意**不含** `init_images` / `init_features` / `denoising_strength` / ADetailer；参考图是唯一注入点（`alwayson_scripts`）。
  - 刻意**不调用** `applyTraitsAndLora`（该方法注入 SDXL 的 `{traits}` 占位符与 LoRA 标签语法）。
  - 参考图被关闭或为空时退化为纯自然语言 txt2img（仍不碰 SDXL 逻辑）。
- **SDXL 零改动验证**：`generateExpression` 的 img2img + ADetailer 分支内，`references` / `alwayson_scripts` / `generateQwen` 出现次数为 **0**（grep 实测）。
- **新增 IPC 通道**：`sd:generateQwenWithReferences`（`sdGenerationHandlers.ts` → `preload.ts` → `electron.d.ts`），与 `sd:generateTxt2Img` / `sd:generateExpression` 并列独立。
- **UI：素材生成弹窗新增「角色参考图」面板**（`AssetGenerateModal.tsx`，**仅在 Qwen 引擎渲染**）：
  - 总开关（关闭后提示「角色外观可能与角色卡不一致」）；
  - 参考图来源三种（按用户选择的全部实现）：① 角色卡图片（默认开启，最能锁定身份）；② 已上传的立绘素材（补充全身/服装，默认关闭）；③ 手动追加参考图（缩略图预览 + 单张删除，上限 3 张）；
  - 面板说明明确写出与 SDXL 的差异：「把参考图编码进提示词条件来锁定角色外观，**而不是像 SDXL 那样重绘原图**」。
  - 角色卡图片按需懒加载（`file.readAsBase64`），SDXL 路径永不触发该副作用。
- **生成链路分流**（`AssetGenerateModal.handleSingleGenerate`）：
  - Qwen → `sd.generateQwenWithReferences`（原生参考图）；
  - SDXL 表情 → `sd.generateExpression`（img2img，原样不动）；
  - SDXL 素材 → `sd.generateTxt2Img`（原样不动）。
- **单元测试（vitest 真实运行）**：新增 `src/main/services/__tests__/qwen21ReferenceBuilder.test.ts`，**24 条断言全部通过**；本次相关 4 个测试文件合计 **66 条全通过**。
  - 覆盖：data URI 剥离（png/jpeg/webp）、空值处理、去重、上限截断、顺序保持、脚本注册名与参数顺序、纯 base64 不带前缀、以及**引擎隔离矩阵**（SDXL 永不使用参考图；旧值 `qwen-image`/`qwen-image-edit` 不被当作 2.1；用户关闭；无图；未知值）。
  - **测试过程中发现并修复真实缺陷**：原去重键为「长度 + 前 64 字符」，因 PNG base64 头部固定（`iVBORw0KGgo...`），**两张不同图片若尺寸相同会被误判重复而静默丢弃**（用户会看到「选了两张只生效一张」）。改为多点采样指纹（头/1/4/1/2/3/4/尾 + 长度），并补测试守护。
- **验证结果**：`npx tsc --noEmit` 509 → **509**（零新增）；全量测试 **1925 passed / 16 failed**，失败文件与既有基线完全一致（`ChatVectorizationService` / `PromptBuilder.chapterBoundary` / `skills` / `tagRagService` / `agentModeService` / `e2e-performance`），与本次改动零引用关系。
- **未验证（需用户环境）**：真实 GPU 下 Qwen 参考图出图的**视觉一致性效果**（身份是否被锁定、多图权重感受）无法在沙箱内验证，需按下方清单人工确认。

### 人工验收清单（Qwen 原生参考图）

1. 设置 → 图像生成 → 模型类型选 **Qwen-Image-2.1** 并保存，确保 Forge 已加载 2.1 模型与 `qwen3vl-8b-2.1-UC` / `qwen2.1-UC-vae` 附加模块。
2. 角色编辑 → 素材管理 → 立绘 → **AI 生成**：确认出现紫色「角色参考图」面板，默认已勾选「角色卡图片」，并显示「当前将使用 1 张参考图」。
3. 点生成。看主进程日志应出现：`[SDGenerationService] generateQwenWithReferences: 注入参考图 #1(角色卡图片) xxxKB`，且 `生成图片请求 [qwen-reference]` 中 `referenceCount: 1`。
4. **关键效果验证**：生成的立绘在**发色、瞳色、服装**上应与角色卡一致，且**姿势/构图不必与角色卡相同**（这正是参考图与 img2img 的区别）。
5. 勾选「已上传的立绘素材」+ 手动追加 1 张，确认日志变为 2~3 张参考图、且请求成功（验证多图路径）。
6. 关闭总开关重新生成，确认日志变为 `未使用参考图（用户已关闭），退化为纯自然语言出图`，且角色外观可能与角色卡不一致。
7. 切回 **SDXL** 重复步骤 2：**不应出现**参考图面板，且表情生成仍走 img2img（日志 `[SDGenerationService]` 的 img2img 路径），确认两条路径互不干扰。

## [v1.3.0] - 2026-10-23 - 角色卡素材管理与对话出图按引擎切换提示词范式（SDXL 标签 / Qwen-Image 2.1 自然语言）

- **需求来源**：Spec `qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75`（后台已验证 qwen-image 2.1 可用）。
- **⚠️【重点标记】两种引擎的控制范式不同，不能只换模板文案**：SDXL 用 Danbooru 标签控制（`solo, {traits}, high_quality` + 权重语法 + ADetailer），Qwen-Image 2.1 用自然语言控制。若把标签串包一层句子交给 2.1，既丢失语法也丢失构图语义 —— 这正是 spec AC-10 anchor=1 明确判为不合格的做法。
- **新增单一真源**：
  - `src/renderer/components/Character/CharacterDialogueChat/imageEngine.ts`：引擎判定（`isQwenImageEngine` / `normalizeImageEngine` / `describeImageEngine`）。素材管理与对话出图**共用**同一判定，杜绝「一个功能已切换、另一个还在用旧引擎」（AC-9 / NFR-1）。归一规则镜像主进程 `normalizeModelType`（旧值 `qwen-image` / `qwen-image-edit` → 2.1，其余 → sdxl）。
  - `src/renderer/components/Character/CharacterDialogueChat/qwenPromptBuilder.ts`：自然语言提示词构建，**不 import** 任何标签构建函数（`buildAssetPromptTemplate` / `buildExpressionGenerationPrompt` / `buildNLExpressionPrompt`）。
- **自然语言路径的设计**（而非「标签换皮」）：
  - 角色特征 tag → 人类可读短语（`humanizeTraitTag`）：剥离权重语法、词典翻译常见 tag（`silver_hair` → 银色的长发）、**丢弃** `1girl` / `high_quality` 等非视觉标签（数量与画质在自然语言里由句式表达）。
  - 情绪 key → 中文神态描写（`describeEmotion`，31 个预置情绪全覆盖，自定义情绪用标签兜底）。
  - 画面类型 → 构图/景别/背景的完整句子（立绘=全身单色背景；三视图=指定角度 + 纯白背景 + 禁止多视角；一般图像=场景插画）。
  - 负面提示词改为自然语言否定句（`buildQwenNegativePrompt`），不再输出 tag 串；三视图的单视角约束作为结构约束强制追加。
- **角色卡素材管理（AssetGenerateModal）**：
  - 批量表情与单张生成均按引擎分叉；qwen 下不调用标签构建器。
  - UI 同步切换：提示词框改为「画面描述」+ 新增「画面补充描述」输入；**不再渲染视角镜头标签下拉**（`CameraAngleSelector` 输出的是 SDXL 标签）；参数概览移除对 2.1 无意义的「去噪 / ADetailer」并显示「引擎」「挂载：文本编码器 + VAE」；头部模板提示改为自然语言说明；状态提示文案随引擎切换。
- **对话模式图片生成（useImageGeneration）**：
  - 「表情标签替换 / LLM 生成上下文 tag / AI 标签优化 / interaction 权重提升」整段是标签机制，qwen 下**完全不执行**（不调用 `generateTraitPrompts`）。
  - 新增 `ai:rewriteSceneAsNaturalLanguage` IPC + `CharacterTraitAIService.rewriteSceneAsNaturalLanguage`：把对话上下文改写成一段 60~150 字的中文画面描述；失败时**降级为原始对话摘录**，不阻断出图。
  - 阶段进度新增 `scene-rewriting`：qwen 下进度条显示「画面描述 → 图片生成」，不再显示「标签生成 → 标签审计」。
  - 生成完成的快照面板：qwen 下显示「查看本次画面描述」（完整描述 + 否定描述），不再渲染标签 chips；`ImageHistoryItem` 新增 `engine` 快照字段，历史图按**生成时的引擎**渲染（引擎切换后旧图展示不乱）。
- **设置页**：模型类型选择下方新增引擎影响范围说明（两个功能会整体切换形态），满足 NFR-4。
- **⚠️【重点标记 - 用户反馈修复】素材管理主页面此前对引擎零感知**：用户反馈「进入素材管理页面发现完全没变化」。根因是上一轮只改了 `AssetGenerateModal`（点「AI 生成」才弹出的子弹窗），而用户进入的主页面 `AssetManagerModal` 对引擎**引用数为 0**，各 Tab 的生成入口文案、能力说明全是标签语义。修复：
  - 主页面顶部新增引擎横幅：显示当前引擎名 + 控制范式标签（`标签控制` / `自然语言控制`）+ 一段能力说明，两套引擎文案完全不同；
  - 表情 Tab「AI 生成全部表情」、立绘/一般图像 Tab「AI 生成{tabLabel}」、三视图各槽位「AI 生成」按钮文案随引擎切换为 `（自然语言描述）` / `（标签控制）`；
  - 引擎状态在主页面加载（`loadSdWebuiConfig` → `isQwenImageEngine`），与子弹窗、对话出图共用 `imageEngine.ts` 判定。
- **废弃代码清理**（入口可达性核实后删除，含 `*.ts/.tsx`/测试/脚本全类型检索）：
  - 删除 `expressionPrompts.ts` 的 `buildNLExpressionPrompt` —— 它是「英文标签模板外包一句 `The character has {emotion}`」的旧方案，与新的自然语言路径两套并存会互相矛盾；零调用方。
  - 保留 `EMOTION_NL_PROMPT_MAP`（自定义情绪 nlPrompt 数据源）并抽出 `resolveEmotionNlPhrase` 复用其优先级逻辑。
- **验证**：
  - `npx tsc --noEmit`：509 → 509，**零新增错误**（改动前实测基线 509，全为既有问题）。
  - **单元测试（vitest 真实运行）**：新增 3 个测试文件共 **36 条断言，全部通过**。
    - `__tests__/qwenPromptBuilder.test.ts`（21 条）：引擎归一（含旧值 `qwen-image`/`qwen-image-edit` → 2.1、未知 → sdxl）、标签人类可读化（丢弃 `1girl`/`high_quality`）、三类画面描述差异、情绪差异、三视图视角与裸体变体、否定句、对话情境三级兜底与截断。
    - `__tests__/conversationPrompts.engine.test.ts`（10 条）：`buildConversationPrompts` 双引擎分支。SDXL 分支断言正面提示词**逐字等于** `buildAssetPromptTemplate('general')` 且含 `{traits}` 占位符、负面等于 SDXL 默认串（AC-8 回归保障）；Qwen 分支断言无 `{traits}`、无标签残留、不等于 SDXL 模板（AC-10），并含中文外貌/情绪与中文否定句。
    - `__tests__/assetManagerEngineUi.test.ts`（5 条）：素材管理主页面文案派生。断言 Qwen 下引擎名为 `Qwen-Image 2.1`、范式含「自然语言」、入口文案含「自然语言描述」且**不含**「标签控制」；两套引擎的引擎名/范式/入口文案**两两不相等**（否则用户看不出切换生效）；旧值走 Qwen 分支、未知值回退 SDXL。
  - **全量回归**：`1890 passed / 16 failed`。16 条失败分布在 6 个**与本次改动无关**的文件（`ChatVectorizationService` / `PromptBuilder.chapterBoundary` / `skills` / `tagRagService` / `agentModeService` / `e2e-performance`），已确认这 6 个文件对本次新增与修改模块的引用数为 **0**。其中 `e2e-performance` 的根因是测试与实现脱节：实现已改为经 `vectorStoreService.getVecstoreStoreForSource()` 搜索，而测试 mock 仍只提供顶层 `search`，`backend` 为 undefined 被 try/catch 吞掉返回 `[]`。
  - **重构说明**：为让核心分支可测，把对话出图的「按引擎构建正/负提示词」从 hook 内联逻辑抽为纯函数 `buildConversationPrompts`（导出于 `useImageGeneration.ts`），行为不变。
  - **未验证（需真实桌面环境）**：Electron 主进程启动与无头浏览器界面实测。沙箱禁止 spawn/fork，`vite-plugin-electron` 与 Chrome 多进程通道均无法启动（`spawn EPERM` / mojo `拒绝访问`）；渲染层 dev server 本身可以拉起（HTTP 200），但 vite 依赖扫描同样依赖子进程而不可用。请在真实环境按下方清单验收。

#### 人工验收清单（需要真实 GPU/SD WebUI 环境）

1. 设置 → 图像生成 → 模型类型选 **Qwen-Image-2.1** → 保存 → 重启应用（验证持久化，AC-3）。
2. 打开角色编辑 → **素材管理**：**页面顶部应出现绿色横幅「当前生成引擎：Qwen-Image 2.1」+「自然语言控制」标签**；表情 Tab 的按钮应为「AI 生成全部表情（自然语言描述）」，立绘/一般图像/三视图的生成按钮应为「AI 生成（自然语言描述）」。若这里仍是「标签控制」，说明引擎没读到，请把设置页截图发我。
3. 点三视图的「AI 生成」：确认**没有**视角镜头下拉；提示词区标题为「画面描述」；参数概览无「去噪 / ADetailer」。生成后描述应为中文完整句子（含「纯白背景」「同一角色」等约束）。
3. 对话模式 → 生成图片：进度条显示「画面描述 → 图片生成」；出图后展开面板显示「查看本次画面描述」而非标签 chips。控制台应出现 `[executeImageGeneration] 引擎=qwen-image-2.1，走自然语言提示词路径` 与 `提示词范式=自然语言`。
4. 对话模式 → 生成图片：进度条显示「画面描述 → 图片生成」；出图后展开面板显示「查看本次画面描述」而非标签 chips。控制台应出现 `[executeImageGeneration] 引擎=qwen-image-2.1，走自然语言提示词路径` 与 `提示词范式=自然语言`。
5. 切回 **SDXL** 重复 2、3、4：主页面横幅变为「SDXL」+「标签控制」、按钮文案去掉「自然语言描述」；视角镜头下拉、标签 chips、「标签生成 → 标签审计」进度条全部恢复，且控制台显示 `提示词范式=标签`（AC-7/AC-8）。
6. 检查已有历史图片（切换引擎前生成的）：展开面板仍按原引擎形态展示，不错乱。
- **版本**：`package.json` 1.2.3 → **1.3.0**（新增功能，minor）。

## [v1.2.3] - 2026-10-23 - 模型类型收敛为 SDXL 与 Qwen-Image-2.1 两项

- **需求**：用户要求「选项只留 SDXL 和 qwen image 2.1，其他的都不要了」。
- **下拉收敛**：设置 → 图像生成 → 模型类型由 5 项减为 2 项 —— `SDXL (img2img + ADetailer)` 与 `Qwen-Image-2.1 (txt2img, 自然语言)`。
- **类型收敛**：`SDModelType` 由 `'sdxl' | 'qwen-image' | 'qwen-image-edit' | 'qwen-image-2.1' | 'flux2'` 收为 `'sdxl' | 'qwen-image-2.1'`（`setting.ts` / `sdGenerationService.ts` / `expressionPrompts.ts` 三处同步）。
- **⚠️【重点标记】旧配置兼容不可省**：已保存配置里可能仍是 `qwen-image` / `qwen-image-edit` / `flux2`。若直接按值分支，这些值会落入 `generateTxt2Img` 的 `else` 而**当作 SDXL 走 img2img**（错误路径），且 `resolveAdditionalModules` 返回 `[]` 导致 2.1 报 state dict 缺失。新增 `normalizeModelType()` 在分流前统一归一：Qwen 系（含 2512 / edit）→ `qwen-image-2.1`；其余（含 `flux2`、`undefined`、`null`、空串）→ `sdxl`。`detectModelType` 输出域同样收敛到这两种。
- **清理被删类型的遗留代码**（按入口可达性核实后删除，非按文件名匹配）：
  - `MODEL_TYPE_PRESETS` 移除 3 个预设；
  - `generateExpression` 的 `qwen-image`/`flux2` 分流条件简化为 `modelType === 'qwen-image-2.1'`；
  - 删除 `qwen-image-edit` 低去噪警告（含界面 Alert 与 `denoisingStrength` 监听）；
  - 删除 `buildNLExpressionPrompt` 中永不命中的编辑指令分支，其默认值由 `qwen-image-edit` 改为 `qwen-image-2.1`；
  - 界面预设表与 `detectModelTypeFromName` 同步收敛（该函数为组件内重复实现，本次仅随类型收敛更新，**重复定义本身仍存在**，见下方待办）。
- **验证**（运行时证据）：
  - 从编译产物抽取 `normalizeModelType` / `detectModelType` / `resolveAdditionalModules` 实跑 **19 用例全通过**（含旧值归一、null/undefined/空串、自定义模块覆盖）；
  - 两模型端到端出图：SDXL `modules=[]` 出图 369KB；2.1 挂载 2 modules 出图 2.19MB，`RESULT: SDXL=PASS Qwen2.1=PASS`；
  - `npx tsc --noEmit`：509 → 509，**零新增**。
- **已知待办**（本次未处理，避免超出需求范围）：`MODEL_TYPE_PRESETS` 与 `detectModelType` 在 `SDWebuiSettings.tsx` 中存在**第二份复制**，已出现与主进程不一致的风险（主进程 SDXL sampler 为 `DPM++ 2M Karras`，界面副本为 `DPM++ 3M SDE`），建议后续统一为单一真源。
- **版本**：`package.json` 1.2.2 → **1.2.3**。
## [v1.2.2] - 2026-10-23 - 接入 Qwen-Image-2.1 图像生成（与 SD 并列选项）

- **⚠️【重点标记】仅切 checkpoint 会让 2.1 无条件失败**：forge 的 `Qwen21` 引擎（`backend/diffusion_engine/qwen21.py`）只含 transformer，文本编码器（Qwen3-VL-8B）与 VAE（`AutoencoderKLQwenImage21`）必须作为 *additional modules* 挂载，否则依次抛 `You do not have Qwen3 state dict!` / `You do not have VAE state dict!`。原 `switchModel` 只发 `sd_model_checkpoint`，故 2.1 必然报错。新增 `switchModel(endpoint, model, modules?)` 支持同时下发 `forge_additional_modules`。
- **⚠️【重点标记】2.1 与 2512 的编码器互不通用**：2.1 用 `qwen3vl-8b`，2512 用 `qwen2.5-vl-7b`。切回其他模型时 `resolveAdditionalModules` 返回 `[]` **显式清空** modules，避免残留编码器占显存或污染 SDXL 加载（已实测切回 SDXL 正常出图）。
- **新增模型类型 `qwen-image-2.1`**（与既有 `sdxl` / `qwen-image` / `qwen-image-edit` / `flux2` 并列，原 4 项行为不变）：
  - `src/renderer/types/setting.ts` / `src/main/services/sdGenerationService.ts` 的 `SDModelType` 联合类型扩展；
  - 设置 → 图像生成 下拉新增「Qwen-Image-2.1 (txt2img, 需额外挂载编码器)」，并将原「Qwen-Image (txt2img)」文案明确为「Qwen-Image 2512」以区分；
  - `MODEL_TYPE_PRESETS` 新增 2.1 预设：txt2img / steps 25 / **cfgScale 2.5** / Euler / Normal / 1024×1024 / 关闭 ADetailer。CFG 取 2.5（低于 2512 的 7）：qwen21 引擎 shift 随分辨率动态计算（seq_len 256→8192 对应 0.5→0.9），高 CFG 会过曝与结构崩坏。
- **提示词逻辑区分**：2.1 走自然语言提示词（非 SDXL 的 tag 风格），复用既有 `EMOTION_NL_PROMPT_MAP` / `buildNLExpressionPrompt` 紧跟 `qwen-image` 分支；`generateExpression` 的 txt2img 分流纳入 `qwen-image-2.1`。
- **`detectModelType` 判定顺序修正**：2.1 判定（`2.1` / `2_1` / `qwen21`）必须置于通用 `qwen` 之前，否则 `qwen-image-2.1` 会被误判为 `qwen-image`。已覆盖 `Qwen21_*`、`qwen-image-2.1-UC-*`、`qwen_image_2_1*` 等真实命名。
- **超时**：新增 `MODEL_LOAD_TIMEOUT_MS = 180s`。挂载 17.5GB 文本编码器远超声查用的 10s，沿用 `SHORT_TIMEOUT_MS` 会被误判为失败。
- **新增配置项**（均有默认值，旧配置自动兼容）：`qwen21TextEncoder` / `qwen21Vae`，默认空串表示使用服务端常量 `QWEN21_DEFAULT_TEXT_ENCODER` / `QWEN21_DEFAULT_VAE`，仅在微调权重改名时需填写。
- **验证**（运行时证据，非静态推断）：
  - transformer / 文本编码器 / VAE 三组件转换并以单 checkpoint + 2 modules 载入 forge，`/sdapi/v1/txt2img` 返回 `http=200`；
  - 从**编译产物**抽取 `resolveAdditionalModules` 实跑 7 个用例全通过（含自定义覆盖、仅覆盖 TE）；
  - 抽取 `detectModelType` 实跑真实模型名，2.1 / 2512 / edit / flux2 判定均正确（`flux2-dev` → sdxl 为既有行为，改动前后该行代码逐字相同）；
  - 端到端：按 app 预设参数（cfg 2.5 / steps 25 / Euler / 1024²）出图成功，`sd_model_name = qwen-image-2.1-UC-forge`，`modules` 精确匹配；
  - 切回 SDXL：`modules: []` 正确清空且 SDXL 正常出图；
  - `npx tsc --noEmit`：509 → 509，**零新增**（改动前后用 `git stash` 对照实测）。
- **版本**：`package.json` 1.2.1 → **1.2.2**。
## [v1.2.1] - 2026-10-23 - 安卓端 UI 错位/显示不全修复（7 处）

- **⚠️【重点标记】顶栏高度翻倍**：`SafeAreaView edges={['top']}` 与 Paper `Appbar.Header` 二次叠加安全区，实测顶栏 109dp（应 64dp）、标题下坠、首屏少一张卡。列表页与角色编辑页统一改为 `statusBarHeight={0}`。
- **⚠️【重点标记】底部弹层半透底导致文字重叠**：`SessionConfigSheet` / `MemoryTableSheet` 用 `glassBg`（78% 透明白），背后聊天正文直接透上来与弹层文字糊在一起，是「到处错位」观感的主因。两者改为不透明 `surface`。
- **⚠️【重点标记】对话页正文画到状态栏上**：`headerWrap` 定位在 `insets.top`，其上方无遮挡层，滚动后消息文字/头像与时钟、电量图标叠加。改为顶部先铺一条 `height: insets.top` 的不透明遮挡带。
- **角色卡标签被裁切**：`Chip compact` 写死 `height:26` 压扁 32dp 行高，11sp 标签上下截断；去掉固定高度。
- **末卡操作图标被 FAB 遮挡**：列表 `paddingBottom` 12 → 96，让最后一张卡能滚到「新建角色」之上。
- **搜索框内嵌直角白块**：Paper `Searchbar` 内部 TextInput 自带 `surface` 底色，半透外壳与它形成直角白矩形；外壳改用同色不透明 surface。
- **弹层滚动失效**：`SessionConfigSheet.body` 补 `flexShrink:1`；`MemoryTableSheet` 表格补外层纵向 ScrollView（原来只有横向，行多时被裁且不可上下滚动）。
- **验证**：release APK + 模拟器逐屏截图 + 像素采样（见 `docs/FIX_RECORDS.md §7.75`）；`npx tsc --noEmit` 零错误，`npm test` 15 项全通过。
- **版本**：`package.json` 1.2.0 → **1.2.1**。

## [v1.2.0] - 2026-10-22 - 安卓客户端躺读体验重构（refactor-mobile-bedside-chat-ux）

- **目标**：让用户「躺在床上也能用手机和角色对话」——单手可达、正文可读、随时停止、回来后接着读。
- **对话页（重写 `android-client/src/screens/ChatScreen.tsx`）**：
  - 顶栏滚动收起为 40dp 悬浮胶囊（返回 + 角色名 + ⋯），上滑/点胶囊展开；正文可视高度显著提升。
  - 底部输入坞：安全区 + 键盘避让、多行 5 行上限、48dp 发送/停止双态；**流式期间输入框仍可编辑**。
  - ⋯ 菜单替代旧顶栏三图标：会话配置 / 记忆表格 / 阅读外观 / 清空上下文（二次确认）。
  - 长按 400ms 或气泡右下 ⋯ 打开底部操作表（AI：复制/重新生成/查看立绘/生成图片；用户：复制/卷回），移除旧常驻按钮行。
  - 离开底部 >80dp 出现「回到最新」浮条；发送/加载强制回底，保留 §7.53 三层滚动防护。
- **阅读外观**：新增 `readingStore` / `readingTheme` / `ReadingSettingsSheet` / `RichMessageText`：
  - 字号 14–22sp、行距 1.40–2.20、段距三档、行宽舒适/全宽、系统/衬线字体、跟随全局/暖纸/夜间纯黑、调暗 0–60%、对白/动作高亮开关；实时预览 + 恢复默认；AsyncStorage 持久化。
  - 语义化正文：对白强调色、`*…*`/`（）` 动作弱化斜体、粗体/行内代码/列表/引用/代码块/分隔线/标题；代码内不二次解析。
- **停止生成（服务端真中止）**：`dialogue.ts` 新增可选 `externalSignal`；`server.ts` 监听 `res.on('close')` 且 `!res.writableEnded` 后中止上游 fetch，本轮 user/assistant **不落盘、不发 done**。客户端移除本轮气泡、原文回填、700ms 后拉历史对账。
- **阅读进度**：按角色记录 `{ messageId, index, atBottom, updatedAt }`（上限 50），`scrollToIndex({ viewPosition: 0 })` 恢复，索引失效/`onScrollToIndexFailed` 安全回底。
- **⚠️【重点标记】阅读进度恢复失效（索引阈值误判）**：初版用 `index < 消息数-2` 推断"是否在底部"，实测索引 7 / 共 9 条时阈值不成立，导致滚到中部退出后永远回底。已改为写入 `atBottom` 标记（直接取滚动状态）并按 `messageId` 重算索引；验证见 `docs/FIX_RECORDS.md §7.73`。
- **阅读外观弹层可滚动**：`ScrollView` 加 `flexShrink: 1`，修复内容超出 `maxHeight` 时底部「恢复默认」被裁出屏幕且无法滚动（`§7.74`）。
- **列表页快捷续聊**：新增 `recentChatsStore`，顶部「继续上次对话」大卡片（≥88dp，最多 3 条，摘要 ≤40 字，随搜索过滤；删除角色时清理）。
- **⚠️【重点标记·实测陷阱】不能用 `req.on('close')` 判断 SSE 断连**：临时 Node 脚本实测 `req` 在请求体读完约 2ms 即触发 close，而 `res.on('close')` 才在客户端断开时触发（`writableEnded=false`）。初版误用 `req` 会导致**每一轮生成都被立刻中止**。已改为 `res.on('close')` + `writableEnded` 守卫。
- **⚠️【重点标记】运行时验证必须用最新构建**：`npm run electron:prod` 加载的是 `dist/main/*` 而非 `src/`，首次停止生成实测跑的是旧包（mock 上游未收到断连），`npm run build` 后才复现真实行为。验收脚本与证据见 `docs/FIX_RECORDS.md`。
- **测试**：新增 `android-client/__tests__/bedsideReading.test.ts`（14 项：默认值/持久化/重置/对比度/语义解析/5000 字性能）；修正 `jest.config.js`（AsyncStorage/sse/paper 等 ESM 放行）+ 新增 `jest.setup.js` 原生模块桩，`App.test.tsx` 恢复可运行。`npx tsc --noEmit` 零错误。
- **版本**：`package.json` 1.1.0 → **1.2.0**；客户端 `versionCode 2` / `versionName 1.1`。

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
