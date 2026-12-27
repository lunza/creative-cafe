# 安卓客户端（android-client）开发与集成文档

> Spec: `add-android-chat-client`（V1）/ `fix-android-chat-feature-parity`（V2 功能补全与布局修复）/ `fix-android-chat-parity-v3`（V3 对话模式对齐 + 主题切换）/ `add-mobile-character-card-editor`（V4 移动端角色卡编辑，**v1.44.0 已下线**）/ `redesign-mobile-chat-ui`（V5 移动端 UI 全面重新设计）/ `refactor-mobile-bedside-chat-ux`（V7 躺读体验）/ `redesign-mobile-minimal-chat-client`（v1.44.0 极简重构）· 客户端为**纯客户端**形态：不含任何模型/提示词/生成参数等本地功能配置，全部功能由服务端 LAN API 决定；v1.44.0 起本地仅保存最近一次成功连接的服务器地址与界面主题偏好（亮/暗，纯外观）。

## 1. 架构总览

```
┌─────────────────────────┐        同一 WiFi（HTTP 明文，仅限局域网）        ┌──────────────────────────────┐
│  Android 客户端          │ ─────────────────────────────────────────────▶ │  creative-cafe 桌面端          │
│  android-client/ (RN)   │   http://<电脑IP>:8787/api/...                  │  Electron 主进程内嵌 LAN API   │
│  - 连接页（地址+测试）    │                                                │  src/main/services/lanApiServer│
│  - 角色列表页（搜索/刷新）│ ◀───────────────────────────────────────────── │  /server.ts（HTTP 路由）        │
│  - 对话页（SSE 流式）     │        JSON / PNG / SSE(chunk|emotion|done)    │  /dialogue.ts（headless 管线）│
└─────────────────────────┘                                                └──────────────────────────────┘
```

- **服务端**：Electron 主进程内嵌 Node `http` 服务，绑定 `0.0.0.0:8787`（默认），随桌面端启动自动开启；关闭桌面端即下线。对话历史与桌面端**共用同一存储**（`chatStorageService` / TestChatData），两端实时同源。V4 新增角色卡写端点，复用 `characterService` 既有 CRUD（与 PC 端 IPC 同一实现），双端数据同源。
- **客户端**：React Native 0.87（新架构）+ react-native-paper（Material 3）+ zustand + react-native-sse。**三屏结构：自动发现连接页 → 角色列表页 → 对话页**（v1.44.0 起移除角色卡编辑屏与会话配置弹层，配置全部回 PC 端）。

## 2. 服务端 LAN API 说明

Base URL：`http://<电脑局域网IP>:8787`（端口可通过设置文件 `lanApi.port` 修改；`lanApi.enabled=false` 可关闭）

> ⚠️ **安全边界**：服务仅供局域网使用，**禁止端口映射/暴露公网**（明文 HTTP，无鉴权）。所有 `:id` 参数做白名单校验（与角色卡目录内真实文件名精确匹配），杜绝路径穿越。

所有错误统一返回 JSON：`{ "error": { "code": string, "message": string } }`

| 方法 | 路径 | 说明 | 成功响应 |
|---|---|---|---|
| GET | `/api/health` | 连接测试 | `{ status:"ok", service:"creative-cafe-lan-api", version, time }` |
| GET | `/api/characters` | 角色卡列表 | `{ characters: [{ id, name, description, tags, creator, version, cardVersion, avatarUrl, modified }] }` |
| GET | `/api/characters/:id` | 角色卡详情 | `{ character: { id, spec, data: {...} } }` |
| GET | `/api/characters/:id/avatar` | 头像二进制 | `image/png` 等 |
| GET | `/api/characters/:id/expressions` | 表情清单 | `{ emotions: [{ key, type, label, url }], hasCustom }` |
| GET | `/api/characters/:id/expressions/:emotion` | 情绪立绘二进制 | `image/png` |
| GET | `/api/chats/:characterId` | 历史消息 | `{ messages: [{ id, role, content, timestamp, emotion?, imageAttachment? }], updatedAt, needsFirstRoundInit }` |
| POST | `/api/chats/:characterId/messages` | 发送消息（SSE） | `text/event-stream` |
| POST | `/api/chats/:characterId/clear` | 清空上下文（同时清空叙事记忆并重置角色状态为卡默认值） | `{ success: true, stateReset, needsFirstRoundInit: true, memoryCleared?: { narrativeCleared, errors } }` |
| GET | `/api/chats/:characterId/sessions` | 对话会话列表（v2.11.0，与桌面端共用 `data/memories/dialogue-sessions/cs_<hash>.json`） | `{ success, activeSessionId, sessions: [{ id, title, createdAt, updatedAt, messageCount, preview, chatId, isDefault }] }` |
| POST | `/api/chats/:characterId/sessions` | 新建会话并自动激活（v2.11.0，body `{ title? }`） | 同上 |
| POST | `/api/chats/:characterId/sessions/:sessionId/activate` | 切换活动会话（v2.11.0） | 同上 |
| POST | `/api/chats/:characterId/sessions/:sessionId/rename` | 重命名会话（v2.11.0，body `{ title }`） | 同上 |
| DELETE | `/api/chats/:characterId/sessions/:sessionId` | 删除会话（v2.11.0；默认会话返回 400；级联清理该会话聊天记录/角色状态/状态版本/叙事记忆） | 同上（删除后 `activeSessionId` 为回落项） |
| POST | `/api/chats/:characterId/first-round` | 首轮初始化（v2.5.0，与 PC 一致：body `{ personaId: string \| null }` → 人设写回、AI 初始值/人设匹配、状态落库、first_mes 或 AI 开场白落库 + 开场记忆） | `{ success, kind, values, firstMessage, greetingSource, warnings }` |
| GET | `/api/chats/:characterId/state` | 角色状态快照（v2.6.0：数值 + 定义 + 当前阶段名/行为） | `{ defs: [{ key,label,defaultValue,min,max,stages:[{index,anchorValue,name}] }], runtime, stages: { [key]: { name, behavior } } }` |
| PUT | `/api/chats/:characterId/state` | 手动调整状态（v2.6.0，body `{ values }`，服务端按 min/max 钳制） | 同 GET 快照 |
| POST | `/api/chats/:characterId/state/reset` | 重置角色状态为角色卡默认值（v2.6.0） | 同 GET 快照 |
| POST | `/api/chats/:characterId/user-reply` | AI 代写用户回复（v2.6.0，body `{ instruction?, person?: first\|second\|third }`） | `{ success, content }` |
| POST | `/api/chats/:characterId/polish` | 润色输入框文本（v2.6.0，body `{ text, person? }`） | `{ success, content }` |
| GET | `/api/chats/:characterId/export?format=md\|json` | 导出对话记录（v2.6.0） | `{ format, filename, content }` |
| POST | `/api/chats/:characterId/continue` | 续写最后/指定 AI 回复（v2.7.0，SSE；body `{ messageId? }`，不新增用户消息） | SSE `chunk/reasoning/emotion/options/done/error`（done.content 为合并后全文） |
| POST | `/api/chats/:characterId/self-drive` | 角色自驱单段（v2.7.0，SSE；body `{ hours, segmentIndex?, segmentTotal?, fromStoryTime?, replaceMessageId? }`；v2.8.3 `replaceMessageId` 为原地重生成已有自驱消息，不卷回前置消息） | SSE 同上；消息落库带 `selfDrive` 元数据 |
| GET | `/api/chats/:characterId/token-usage` | Token 使用量（v2.7.0） | `{ used, total, remaining, percent, threshold, needsCompact, messageCount, enabled }` |
| POST | `/api/chats/:characterId/compress` | 手动压缩上下文（v2.7.0，70% 阈值 + AI 摘要 + 保留最近 10 轮） | `{ success, noop?, message, before?, after?, usedBefore?, usedAfter?, total?, summary? }` |
| PUT | `/api/chats/:characterId/messages/:messageId` | 编辑消息内容（v2.7.0，body `{ content }`） | `{ success, message }` |
| GET/POST | `/api/chats/:characterId/versions` | 版本列表 / 创建手动快照（v2.7.0，POST body `{ remark? }`） | `{ versions } / { success, version }` |
| POST/DELETE | `/api/chats/:characterId/versions/:versionId[/restore]` | 恢复版本（POST .../restore）/ 删除版本（DELETE） | `{ success, messages, messageCount } / { success }` |
| POST | `/api/chats/:characterId/quality-check` | 对话质量检查（v2.7.0，三维度评分 + 问题清单） | `{ success, report?, error? }` |
| GET/DELETE | `/api/chats/:characterId/quality-history` | 质量检查历史 / 清空历史（v2.7.0） | `{ success, history } / { success }` |
| POST | `/api/chats/:characterId/quality-fix` | AI 修正指定问题（v2.7.0，body `{ issue, targetMessageId? }`） | `{ success, fixedContent?, error? }` |
| GET/DELETE | `/api/chats/:characterId/style` | 角色风格学习结果 / 删除（v2.7.0） | `{ success, style } / { success }` |
| POST | `/api/chats/:characterId/style/learn` | 从当前对话学习角色风格（v2.7.0） | `{ success, resource?, error? }` |
| GET | `/api/chats/:characterId/assets-info` | 素材信息只读视图（v2.7.0：表情 / 特征 / 插图·三视图·通用素材） | `{ emotions, traits, assets }` |
| GET | `/api/engines` | 已有 AI 引擎只读列表（v2.8.0，不含密钥；未设置激活时回退第一个） | `{ activeEngineId, engines:[{ id, name, modelName, provider?, isActive }] }` |
| POST | `/api/engines/active` | 切换当前引擎（v2.8.0，body `{ id }`；仅允许已配置引擎，不可增删改） | `{ success, activeEngineId, engines }` |
| POST | `/api/chats/:characterId/rollback` | 卷回消息（V5，body `{ messageId }`，从该 user 消息起截断；叙事模式同时回退记忆） | `{ success: true, content, removedCount, memoryRollback? }` |
| GET | `/api/favorites` | 角色收藏列表（V6，与 PC 端共用 `userData/character-favorites.json`） | `{ favorites: [{ name, addedAt }] }`（name=文件名） |
| PUT | `/api/favorites` | 全量替换收藏（V6，body `{ favorites: [{ fileName, addedAt }] }`，幂等） | `{ favorites: [...] }` |
| GET | `/api/chats/:characterId/session-config` | 读取会话配置（V2） | `{ config: {...} }` |
| PUT | `/api/chats/:characterId/session-config` | 保存会话配置（V2） | `{ config: {...} }` |
| GET | `/api/personas` | 用户人设清单（V2） | `{ personas: [{ id, name, description, avatarUrl? }] }` |
| GET | `/api/personas/:id/avatar` | 人设头像二进制（V2） | `image/png` 或 404 |
| GET | `/api/knowledge-scopes` | 知识库作用域清单（V2） | `{ scopes: [{ id, label, sourceType, sourceName, vectorCount }] }` |
| GET | `/api/chats/:characterId/memory-narrative` | 叙事记忆只读预览（v1.39.0；记忆表格已下线，无 memory-table 路由） | `{ success, chatId, memoryMode, events, facts, arcs, meta, stats }` |
| POST | `/api/chats/:characterId/messages/:messageId/image` | 生成对话图片（V2） | `{ imageAttachment: {...} }` |
| GET | `/api/assets/:characterId/:assetId` | 读取素材图片（V2） | `image/png` |
| PUT | `/api/characters/:id/card` | 更新角色卡字段（V4，白名单字段级合并） | `{ success: true }` |
| PUT | `/api/characters/:id/avatar` | 更换头像载体图（V4，base64 PNG，保留卡数据） | `{ success: true }` |
| POST | `/api/characters` | 新建角色卡（V4，载体图+字段） | `{ success: true, id: "xxx.png" }` |
| DELETE | `/api/characters/:id` | 删除角色卡（V4，仅删卡，与 PC 端 character:delete 一致） | `{ success: true }` |
| GET | `/api/characters/:id/worldbook-relations` | 读世界书绑定（V4） | `{ relations: [{ worldBookPath, worldBookName?, enabled, priority, filterTags? }] }` |
| PUT | `/api/characters/:id/worldbook-relations` | 写世界书绑定（V4，整组替换） | `{ success: true, relations }` |
| GET | `/api/worldbooks` | 世界书清单（V4） | `{ worldbooks: [{ name, path, size, modified }] }` |

- `:id` 即角色卡文件名（如 `AmazingAA.png`），请求时需 `encodeURIComponent`。
- 无历史时 history 接口返回 `messages: []` + `needsFirstRoundInit: true`，不再临时合成问候（v2.5.0 起与桌面端一致：先选开局人设 → `POST /first-round` → 开场白落盘后再拉 history）。
- 首轮流程（v2.5.0）：空对话/清空后手机端弹出不可关闭的「选择开局人设」弹窗；确认后服务端按 PC 顺序初始化，失败项以 `warnings` 返回并在手机端 Snackbar 提示。
- 对话模式补齐第一批（v2.6.0）：⋯ 菜单新增「角色状态」「导出对话」「斜杠命令帮助」；输入坞新增「AI 代写」「润色」「/ 命令」；支持斜杠命令 `/clear` `/retry` `/roll` `/help`（由手机端拦截处理，不走消息发送）；AI 代写/润色按当前用户人设与历史生成，代写结果只填入输入框不自动发送；正文渲染前清洗残留协议标签。
- 对话模式全量对齐（v2.7.0）：
  - 输入坞上方 Token 使用量条（`used / total tokens · %` + 进度条 + 压缩按钮）；发送/续写/压缩/编辑/版本恢复后自动刷新；
  - 继续生成（气泡操作表最后一条 AI 回复 / ⋯ 菜单 / `/continue`）、角色自驱（输入坞「自驱」/ ⋯ 菜单；小时数、1~4 分段串行、起始剧情时间、自驱徽章、可停止；v2.8.3 对自驱消息重新生成或失败重试均原地重跑该条，不卷回前一条消息，停止恢复原内容）；
  - 消息操作表新增「编辑消息」；⋯ 菜单新增「对话配置」「继续生成」「角色自驱」「上下文压缩」「检查本次对话」「消息版本历史」；
  - `ConfigSheet` 页签：AI 参数 / AI 引擎（v2.8.0 只读列表，仅可切换已有引擎）/ 记忆与知识库 / Token 管理 / 图片生成 / 风格学习 / 素材管理（素材为只读预览）；
  - `VersionHistorySheet`（快照/恢复/删除）；`QualityCheckSheet`（检查/AI 修正预览采纳/历史/清空）；斜杠命令新增 `/continue` `/ai-reply`。

### 2.1 SSE 对话协议

请求：

```http
POST /api/chats/AmazingAA.png/messages
Content-Type: application/json

{"content": "你好，请简单打个招呼"}
```

响应（`text/event-stream`，每 15s 一条 `: ping` 注释心跳）：

```
event: chunk
data: {"delta":"*坐在电竞椅上"}

event: chunk
data: {"delta":"，微微一笑* \"嗨~\""}

event: emotion
data: {"emotion":"cheerfulness"}

event: done
data: {"messageId":"assistant-1787071212087-n2fsx3","emotion":"cheerfulness","content":"...权威全文...","timestamp":1787071212087}
```

事件语义：

| 事件 | 次数 | data 字段 | 说明 |
|---|---|---|---|
| `chunk` | 0..N | `delta: string` | 增量文本（已剥离 `<think>` 与 `<<<EXPRESSION>>>` 标记）；`done.content` 为权威全文 |
| `reasoning` | 0..N | `delta: string` | **V3**：思考过程增量（仅 `think_tag_mode=fold` 时流式推送；存储/权威全文处理见 §2.2 think 三态） |
| `emotion` | 0..1 | `emotion: string` | 解析出的情绪键（在 `done` 前推送） |
| `table` | 0..N | `{ enabled, sheets, headers, data, sheetDescriptions }` | **V2**：AI 输出表格编辑指令并执行成功后推送最新表格数据（在 `emotion` 后、`done` 前） |
| `options` | 0..1 | `options: string[]` | **V3**：辅助模式推荐选项（`assist_mode=true` 时 AI 回复末尾生成 3 条，服务端解析剥离后推送；客户端渲染为可点击 chips，**V5 起点击填入输入框可编辑后发送**） |
| `done` | 1 | `messageId/userMessageId/emotion/content/timestamp` | 本轮完成，user+assistant 已持久化；`userMessageId`（V5）供卷回/重新生成按服务端 id 定位；`stateChanges?`（v2.12.0）为本轮数值变更（`{key,label,from,to,delta,reason?}[]`），供气泡即时展示 |
| `error` | 1（失败时） | `{ code, message }` | 失败；**不写入** assistant 消息，历史保持原样 |

事件序列（V3）：`reasoning*?` → `chunk*` → `emotion?` → `table?` → `options?` → `done`，向后兼容（未开启思考折叠/辅助模式时无 `reasoning`/`options` 事件）。

错误码：`AI_NOT_CONFIGURED`（服务端未配置引擎）/ `AI_TIMEOUT` / `AI_REQUEST_FAILED` / `AI_EMPTY_RESPONSE` / `CHARACTER_NOT_FOUND` / `BAD_REQUEST`。

**客户端主动断开（V7 停止生成语义）**：客户端直接关闭 SSE 连接即可停止。服务端监听 `res.on('close')` 且 `!res.writableEnded`（正常完成时 `writableEnded=true`，不会误触发），随后 `AbortController.abort()` 中止上游 AI fetch；本轮 **user/assistant 均不落盘、不推送 `done`**。实测证据见 `docs/FIX_RECORDS.md` 2026-10-22 条目。

### 2.2 会话配置（V2 起，session-config）

每角色独立持久化于服务端（`{userData}/data/lan-session-config/<hash>.json`，与桌面端配置互不影响）：

```jsonc
{
  "selectedPersonaId": "profile-xxx" | null,   // 用户人设（{{user}} 指向人设名）
  "customParameters": {                         // AI 参数子集（未设置时沿用桌面端引擎配置）
    "temperature": 0.7, "top_p": 0.9, "max_tokens": 4096,
    "min_response_chars": 0,                    // 回复字数下限（注入提示词约束）
    "language": "zh" | "en" | "",               // 回复语言约束
    "expression_display": true,                 // false 时无表情提示注入、不解析情绪
    "image_gen_enabled": false,                 // 安卓端"生成图片"入口开关
    "image_size": "768x1024",                   // 图片尺寸
    "think_tag_mode": "strip",                  // V3 思考内容处理三态，见下
    "assist_mode": false,                       // V3 辅助模式（回复末尾 3 个推荐选项）
    "frequency_penalty": 0.1,                   // V3 防重复参数（三档预设写入，见下）
    "presence_penalty": 0.1,
    "dry_multiplier": 0.4
  },
  "boundKnowledgeBaseIds": [],                  // 绑定的知识库作用域（RAG 检索注入）
  "memoryMode": "narrative" | "table" | "off",  // v1.39.0 记忆模式（未设置时按 memoryTableEnabled 回落）
  "memoryTableEnabled": false,                  // 旧表格开关（= memoryMode === 'table'）
  "memoryTableAutoOrganize": false,             // v1.39.0 叙事记忆自动记录（每轮 <memoryEdit>）
  "memoryWriteLevel": "lite" | "structured",    // v1.39.0 写入档位
  "memoryCompactEveryTurns": 10,                // v1.39.0 摘要间隔（2-50）
  "customStopSequencesEnabled": false,
  "customStopSequences": []                     // 自定义停止序列（与引擎停止序列合并）
}
```

- PUT 仅接受白名单字段，非法值返回 `400 VALIDATION_ERROR`；读缺省自动返回默认值。
- **双源差异（v1.39.0 调整）**：会话参数仍仅作用于 LAN（安卓）会话管线；
  但**记忆 4 字段以角色卡同目录 `.json`（桌面端角色配置）为唯一真源**，
  `GET` 时合并 PC 值、`PUT` 时写回 PC，手机不再另存一份记忆设置；历史消息存储仍同一份。
- **v1.44.0 起手机端只读**：安卓端仅 `GET` 该配置用于渲染（思考三态 / 图片开关 / 人设名 / 记忆模式），
  **不再调用 `PUT`**；人设、采样、知识库、记忆模式等调整一律在 PC 端完成，下次请求自动沿用。

**V3 思考内容处理三态（`think_tag_mode`，对齐桌面端）**：

| 取值 | 存储内容 | 气泡渲染 | 流式行为 |
|---|---|---|---|
| `strip`（默认） | 彻底剥离 `<think>` | 无思考 | 无 |
| `strip_render` | 保留 `<think>` 于消息 content（其他端可查看） | 渲染时剥离，不显示思考 | 无 |
| `fold` | 保留 `<think>` 于消息 content | 气泡内折叠面板（点击展开/收起，流式期间自动展开） | 服务端经 `reasoning` 事件推送思考增量 |

**V3 防重复强度三档预设（客户端选择器写入以下参数组合）**：

| 档位 | frequency_penalty | presence_penalty | dry_multiplier |
|---|---|---|---|
| 宽松 | 0 | 0 | 0（关闭 DRY） |
| 标准（推荐） | 0.1 | 0.1 | 0.4 |
| 严格 | 0.3 | 0.3 | 0.8（可能缩短回复） |

**V3 辅助模式（`assist_mode`）**：开启后服务端注入提示词，要求 AI 在回复末尾以固定标记输出 3 个推荐选项；服务端解析剥离后经 SSE `options` 事件推送，客户端渲染为可点击 chips（点击即作为用户消息发送）。正文存储不含选项标记。

> ⚠️ **max_tokens 配置陷阱（重点）**：若角色使用推理型模型（think 阶段消耗输出 token），`max_tokens` 设得过小（如 1024）会导致思考未完成即截断、正文为空，客户端收到 `AI_EMPTY_RESPONSE`。**建议 max_tokens ≥ 4096** 或不设置（沿用引擎配置）。

### 2.3 对话图片生成（V2）

`POST /api/chats/:cid/messages/:messageId/image`（body：`{"regenerate": false}`）：

- 仅对 **assistant 消息**生效（用户消息 404 `MESSAGE_NOT_FOUND`）；`regenerate=true` 时 history 追加不覆盖。
- 服务端 headless 管线：角色 traits + LoRA（含权重）→ 父消息 emotion 动态表情标签（对齐桌面端 §7.43 冲突过滤 + interaction 权重提升）→ SD txt2img → 素材落盘 → 更新消息 `imageAttachment`。
- SD 未配置/未连接/超时返回结构化错误码（`SD_NOT_CONFIGURED` 等），旧 history 不受影响。
- 响应 `imageAttachment`：`{ currentAssetId, emotion, createdAt, history: [{ assetId, usedTags, usedPrompt, usedLoras }], currentIndex, status }`；图片本体走 `GET /api/assets/:cid/:assetId`（白名单校验，路径穿越 404）。
- 生成耗时较长（客户端超时 300s），进行中重复请求返回 `IMAGE_GENERATION_IN_PROGRESS`。

### 2.4 V2 范围边界（未移植清单）

| 桌面端功能 | V2 处理 | 原因 |
|---|---|---|
| `ai_optimize_traits`（AI 优化特征再生成图） | 响应 `notices` 标记 `unsupported`，忽略执行 | headless 管线依赖桌面端交互上下文，收益低 |
| 图片查看器缩放/拖拽 | 简版全屏查看（点按关闭） | 最低风险优先，后续可增强 |
| 桌面端其余引擎高级参数（rep_pen/top_k 等） | 不暴露 | 会话配置仅开放高频子集，降低误配风险 |

curl 示例：

```powershell
'{"content":"你好"}' | Out-File -Encoding utf8 "$env:TEMP\msg.json"
curl.exe -N -X POST -H "Content-Type: application/json" --data "@$env:TEMP\msg.json" `
  "http://192.168.x.x:8787/api/chats/AmazingAA.png/messages"
```

## 3. 客户端源码结构

```
android-client/
├─ App.tsx                      # PaperProvider（动态亮/暗主题）+ 四屏切换（connect/list/chat/edit）+ StatusBar 明暗
├─ index.js                     # RN 入口（模板默认）
├─ src/
│  ├─ types.ts                  # 全部类型（对话/记忆/图片；v1.44.0 移除角色卡编辑相关类型）
│  ├─ theme.ts                  # V5 主题系统：中性暖色主色调 + 玻璃态语义色（glassBg/scrim/skeleton/accentBar）+ themeOf(mode)
│  ├─ store.ts                  # zustand：baseUrl + 导航 + connectionState/discoveryProgress + AsyncStorage（地址 + 主题）
│  ├─ readingStore.ts           # V7：阅读外观设置（字号/行距/段距/行宽/字体/主题/调暗/高亮）+ AsyncStorage 持久化 + 阅读进度
│  ├─ readingTheme.ts           # V7：跟随全局 / 暖纸 / 夜间纯黑三套正文配色 + contrastRatio()
│  ├─ recentChatsStore.ts       # V7：最近会话（最多 3 条，角色 id/名称/摘要/时间）
│  ├─ api/
│  │  ├─ client.ts              # fetch 封装（对话所需读接口 + 收藏写 + v2.11.0 会话管理五接口）
│  │  ├─ scan.ts                # v1.42.0：常见网段并发探测 /api/health
│  │  ├─ discovery.ts           # **v1.44.0**：自动发现编排（上次地址优先 → 扫描 → 网段优先级排序）
│  │  └─ sse.ts                 # react-native-sse 封装（V1/V2/V3）
│  ├─ utils/
│  │  ├─ messageMarkup.ts       # V7：对话正文语义解析（块级 + 行内），代码内不二次解析
│  │  └─ think.ts               # V3：<think> 拆分
│  ├─ components/               # V2-V3 组件（V5 全部玻璃态化）
│  │  ├─ ImageBubble.tsx        # 对话图片气泡（自适应宽高比/16dp 圆角/骨架屏/胶囊控件）
│  │  ├─ ConfigSheet.tsx        # **v2.7.0**：对话配置 7 页签（AI 参数 / AI 引擎 / 记忆与知识库 / Token 管理 / 图片生成 / 风格学习 / 素材管理）
│  │  ├─ SessionSheet.tsx       # **v2.11.0**：对话会话（列表 / 切换 / 新建 / 重命名 / 删除，默认会话不可删）
│  │  ├─ StateSheet.tsx         # **v2.6.0**：角色状态查看 / 手动调整 / 重置
│  │  ├─ VersionHistorySheet.tsx# **v2.7.0**：消息版本历史（快照创建 / 恢复 / 删除）
│  │  ├─ QualityCheckSheet.tsx  # **v2.7.0**：检查本次对话（评分 / AI 修正 / 历史 / 清空）
│  │  ├─ NarrativeMemorySheet.tsx # **v1.39.0**：叙事记忆只读预览（摘要/事件/事实/统计）
│  │  ├─ AvatarViewer.tsx       # 头像/立绘全屏查看器（V5 新增：双指捏合 1x-4x/双击 1x↔2.5x/放大后拖拽平移/单击或返回键关闭）
│  │  ├─ RichMessageText.tsx    # **V7 新增**：语义化正文（对白/动作/粗体/行内代码/列表/引用/代码块/分隔线/标题）
│  │  ├─ ReadingSettingsSheet.tsx# **V7 新增**：阅读外观底部弹层（控件 + 实时预览 + 恢复默认）
│  │  └─ MessageActionSheet.tsx # **V7 新增**：通用底部操作表 + 消息操作表（AI/用户两套项）
│  └─ screens/
│     ├─ ConnectScreen.tsx      # **v1.44.0**：自动发现四态（启动占位 / 发现中 / 失败 / 多命中选择），手动地址折叠在「高级」
│     ├─ CharacterListScreen.tsx# 角色列表页（收藏置顶/搜索/继续上次对话；顶部轻量连接状态条；
│     │                         #   **v1.44.0 移除编辑/新建/删除入口**）
│     └─ ChatScreen.tsx         # 对话页（躺读重构：悬浮收起顶栏、底部输入坞+停止生成、⋯菜单、回到最新浮条、
│                               #   长按/⋯操作表、阅读外观与阅读进度；**v1.44.0 ⋯ 菜单收敛为阅读类操作**）
└─ android/                     # Gradle 工程（applicationId com.creativecafe.androidclient）
```

> **v1.44.0 删除**：`screens/CharacterEditScreen.tsx` 与 `components/SessionConfigSheet.tsx`。
> 手机端不再提供角色卡编写/删除、人设选择、采样参数、知识库绑定、记忆模式等配置入口；
> 这些能力全部在 PC 端完成，手机只读 PC 已保存的配置用于渲染。

关键实现约定：

- **地址规范化与自动发现（v1.44.0）**：`normalizeServerAddress` 去协议前缀并校验 `host[:port]`；
  同时显式拦截 `0.0.0.0`（PC 端监听占位地址）、`localhost` / `127.0.0.1`（手机上指向手机自身）。
  启动流程由 `api/discovery.ts` 编排：**上次成功地址健康检查通过即复用**，否则扫描常见网段
  （校验 `service === 'creative-cafe-lan-api'`），多命中按 `192.168 > 10 > 172.16-31` 排序；
  全部失败才展示排查提示，手动输入地址折叠在「高级」里。
  **启动占位（boot）**：读缓存 + 健康检查期间只渲染品牌与转圈，命中即直接进列表、不闪连接页；
  需要扫描时才切换到发现 UI（无历史地址时立即切换，不让用户干等）。
- **明文 HTTP**：`android/app/build.gradle` 中 `manifestPlaceholders = [usesCleartextTraffic: true]`（debug/release 均生效），仅用于局域网。
- **立绘回退**：`emotion` 事件先查表情清单（`expressionKeys`），有立绘才请求 `/expressions/:emotion`；`onError` 置 `expressionFailed` 回退头像。
- **失败重试**：失败气泡标记 `failed`，普通气泡点"重试"移除该气泡与对应用户消息后原样重发；自驱气泡点"重试/重新生成"走原地重跑（`replaceMessageId`，不卷回前置消息，v2.8.3）。
- **主题系统（V3）**：`theme.ts` 定义亮/暗两套 Palette + Paper MD3 主题；`store.themeMode` 持久化于 AsyncStorage（纯外观偏好，非功能配置），`toggleTheme` 即时切换。所有自绘样式经 `createStyles(palette)` 工厂取色，Paper 组件由 `PaperProvider theme` 自动跟随；连接页/列表页右上角太阳/月亮按钮切换。RN 0.87 edge-to-edge 下 `StatusBar` 仅设置 `barStyle`（`backgroundColor` 属性已移除）。
- **思考三态渲染（V3）**：`splitThink()` 以正则提取全部 `<think>` 块；`strip`/`strip_render` 渲染剥离正文，`fold` 模式由 `ThinkingPanel` 折叠展示（流式期间自动展开+加载指示，完成后收起，点击切换）；流式思考优先用 SSE `reasoning` 增量，完成态从 content 提取。
- **对话交互对齐 PC（V5）**：气泡圆角 18（用户右下小角 4/AI 左下小角 4）、内边距 16/12、名字行（用户名/角色名 + 情绪标签 + AI `#n` 序号徽章，颜色 `palette.nameUser/nameAI` 对齐 PC `#818cf8/#a78bfa`）；头像点击弹出 `AvatarViewer` 全屏查看；AI 气泡下方操作行「复制/重新生成」、用户气泡下方「卷回到输入框」（`rollbackChat` 截断服务端+本地历史，内容回填输入框；重新生成 = rollback 最后 user 消息 + 原文重发，SSE `done.userMessageId` 保证按服务端 id 定位）；辅助模式选项点击 `setInput` 填入输入框（不直接发送）；流式期间操作按钮不渲染（`!item.streaming`）。
- **滚动跟随（L7，⚠️ 重点，见 FIX_RECORDS §7.53）**：三层防护——① `onContentSizeChange` 仅在 `streaming` 期间触发跟随（静态浏览历史时图片加载/windowing 重布局不滚底）；② 用户上滑离底 >80px 暂停跟随、滚回底部自动恢复（`onScroll` 的 `contentSize.height` 在 Android Fabric 上可能为 0，用 `onContentSizeChange(_, contentH)` 参数缓存到 `lastContentHRef` 作可靠回退）；③ 主动场景（发送消息/历史加载完成）`scrollToBottom(true)` 强制回底。另注意：发送后 `input disabled` 会导致键盘自动收起，此时按系统 BACK 会直接退出应用并取消 SSE 流。
- **躺读体验（V7，Spec `refactor-mobile-bedside-chat-ux`）**：
  - **顶栏**：完整态 52dp 悬浮于消息区之上；向下滚动 >120dp 收起为 48dp 胶囊（返回 ‹ + 角色名 + ⋯，两个按钮触控区均 48×48），上滑或点胶囊展开。正文区顶部 padding = `insets.top + 60`，收起后可视高度 ≥75%。
  - **输入坞**：底部安全区 + 键盘避让（`Math.max(insets.bottom,8)+keyboardHeight`）；多行 `maxHeight` 5 行；发送/停止按钮 48×48 双态；**流式期间输入框仍可编辑**，发送按钮切换为红色停止。
  - **⋯菜单（v2.7.0 全量对齐后）**：**对话会话（v2.11.0）** / 阅读外观 / 叙事记忆（只读预览）/ 对话配置 / 继续生成 / 角色自驱 / 上下文压缩 / 检查本次对话 / 消息版本历史 / 角色状态 / 导出对话 / 斜杠命令帮助 / 清空上下文（二次确认）/ 断开连接（二次确认）。记忆表格已下线，无对应入口。
    - 会话面板（`SessionSheet`）与桌面端同一份索引：切换 / 新建后关闭面板并重载该会话历史（空会话进入首轮人设初始化），删除活动会话按服务端回落项重载；流式生成中禁用切换 / 新建 / 删除；默认会话不可删除。
  - **消息操作表**：长按 400ms 或气泡右下 ⋯（44×44 视觉尺寸 + `hitSlop={8}`，可点区 60×60）打开；AI：复制 / 重新生成 / 查看立绘 / 生成图片；用户：复制 / 卷回。表项 ≥52dp，适配底部安全区；流式期间禁用重生成/卷回。旧常驻 `actionRow/actionBtn` 已删除。
  - **阅读外观**（`readingStore` + `readingTheme`）：字号 14–22sp、行距 1.40–2.20、段距三档、行宽舒适/全宽、系统/衬线字体、主题跟随全局/暖纸/夜间纯黑、调暗 0–60%（`pointerEvents="none"` 覆盖层）、对白/动作高亮开关；弹层含实时预览与恢复默认；全部持久化于 AsyncStorage。
  - **语义化正文**（`RichMessageText`）：行内对白 → 强调色、`*…*`/`（）` 动作 → 弱化斜体、`**粗体**`、行内代码；块级标题/列表/引用/代码块/分隔线；代码块内不二次解析；流式增量下仍由 `parseMessageMarkup` 即时解析，无「先显示 `*` 再消失」。
  - **停止生成**：客户端 `EventSource.close()` → XHR abort → 服务端 `res.on('close')`（`writableEnded=false`）→ `AbortController` 中止上游 fetch → 本轮**不落盘、不发 done**；客户端移除本轮两条气泡、原文回填输入框、Snackbar「已停止，可修改后重发」，700ms 后拉取历史对账（若服务端已落盘则同步历史并清空输入）。**不得用 `req.on('close')` 检测断连**（Node 在请求体读完即触发，会误中止每一轮）。
  - **阅读进度**：按角色记录 `{ messageId, index, atBottom, updatedAt }`（容量 50），历史就绪后 `scrollToIndex({ viewPosition: 0 })`；**以 `atBottom` 标记判断是否回底**（退出时直接取滚动状态，不用索引阈值——索引会因流式临时气泡/卷回漂移）；索引失效/`onScrollToIndexFailed` 安全回底；与「加载完成滚底」二选一。
  - **回到最新**：离开底部 >80dp 出现浮条，点击回底并恢复流式跟底；浮条位置由 `onLayout` 测得的输入坞高度决定，不重叠。
  - **单手操作与流畅度收口（Task 5，2026-12-08）**：
    - **触控区 ≥48dp**：发送/停止 `sendBtn` 48×48、完整顶栏 `headerBtn` 48×48、收起胶囊 `capsuleBtn` 48×48（胶囊高度同步 40→48）、「回到最新」`jumpPill` 高 48、操作表项 `row.minHeight` 52；气泡右下 ⋯ 保持 44×44 视觉尺寸，用 `hitSlop={8}` 把可点区扩到 60×60（不改视觉位置）。
    - **图片惰性加载 + 骨架**：`ChatScreen` 的 `FlatList` 设 `windowSize={5}` / `maxToRenderPerBatch={6}` / `initialNumToRender={8}` / `removeClippedSubviews`（仅 Android），离屏图片气泡不挂载、不发起解码；`ImageBubble` 图片启用 `progressiveRenderingEnabled`（Android 原生渐进解码）。
    - **骨架高度稳定**：骨架期宽高比用常量 `PLACEHOLDER_ASPECT_RATIO = 0.75`（3:4，对齐服务端默认出图 768×1024），骨架与未加载图片盒共用同一 `width`/`aspectRatio`，加载完成前后高度基本一致，长列表不因图片解码产生纵向跳动。
  - **列表页快捷续聊**：进入对话/收到回复时写入 `recentChatsStore`（摘要 ≤40 字，最多 3 条倒序）；列表页顶部大卡片 ≥88dp，搜索联动，删除角色时同步清理最近会话与阅读进度。
  - **布局纪律（V7.1，2026-10-23，⚠️ 重点，见 FIX_RECORDS §7.75）**：
    - 外层已用 `SafeAreaView edges={['top']}` 时，`Appbar.Header` 必须显式传 `statusBarHeight={0}`——Paper 默认把 `useSafeAreaInsets().top` 再叠加一次，实测顶栏高达 109dp（44.9 安全区 + 64），列表/角色编辑页因此「标题下坠、首屏少一屏内容」。
    - **弹层（Modal/底部 sheet）一律用不透明 `palette.surface` 作底**，不要用 `glassBg`：半透底会让背后聊天正文透上来，与弹层文字视觉重叠，看起来像「到处错位」。
    - 所有带 `maxHeight` 的 sheet 内 `ScrollView` 必须 `flexShrink: 1`，否则内容按自然高度溢出、滚动失效（`SessionConfigSheet` / `ReadingSettingsSheet`）。
    - Paper `Searchbar` 内部 `TextInput` 自带 `theme.colors.surface` 底色：外壳背景色要设成同一个不透明 surface，用半透色会露出直角白色方块。
    - 卡片内 `Chip compact` 不要写死 `height`（行高约 32dp），压到 26dp 会把 11sp 标签文字上下裁掉；列表 `paddingBottom` 要 ≥96 让末卡滚到 FAB 之上。
    - 边缘到边缘（edge-to-edge）下，任何「悬浮顶栏」都必须在 `insets.top` 高度内铺一条不透明遮挡带，否则消息正文/头像会画到状态栏上与时钟叠加（ChatScreen `headerWrap` 已按此实现）。

  - **断线可见与恢复（v1.44.0）**：
    - 列表页与对话页都有轻量连接状态条；对话页的条位于悬浮顶栏内、**覆盖式**渲染
      （不改变列表 `paddingTop`），断开瞬间消息内容不位移，与悬浮顶栏的滚动穿透行为一致。
    - 流式 SSE 遇 `NETWORK` 错误 → `connectionState='failed'`（断线条自动出现）；
      `done` 成功 → 回 `connected`。
    - 重试走 `checkHealth`：成功 `setConnectionState('connected')` 并刷新数据，
      失败保持断开态 + 提示「仍无法连接，请确认电脑端已启动」（**不静默假装连上**）。

## 4. 构建说明

环境要求：Node ≥ 22、JDK 17、Android SDK（platform-tools + platforms;android-35 + build-tools;35.0.0）。

```powershell
# 环境变量（首次）
$env:JAVA_HOME   = "C:\Program Files\Microsoft\jdk-17.0.20.8-hotspot"   # 本机安装路径
$env:ANDROID_HOME= "G:\Android\Sdk"
$env:Path = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"

# 安装依赖 & 构建（在 android-client/ 下）
npm install
cd android
.\gradlew.bat assembleDebug     # Debug APK
.\gradlew.bat assembleRelease   # Release APK（当前使用 debug 签名占位，见下）
```

产物路径：

| 变体 | 路径 |
|---|---|
| Debug | `android-client/android/app/build/outputs/apk/debug/app-debug.apk` |
| Release | `android-client/android/app/build/outputs/apk/release/app-release.apk` |
| 交付副本 | `android-client/apk/creative-cafe-{debug,release}.apk` |

> ⚠️ **Release 签名占位**：`signingConfig signingConfigs.debug`（模板默认）。仅供个人局域网使用；若需正式分发，请生成自有 keystore 并修改 `android/app/build.gradle` 的 `signingConfigs.release`。

> **[2026-12-27] 当前源码与 APK**：`versionCode 14` / `versionName 1.10.0`（[v2.12.0] 气泡展示本轮数值变更：变更值 + 理由，`ChatMessage.stateChanges` 随历史返回、`done` 事件实时下发；上一版 1.9.0 为对话多会话）。
> `android-client/apk/creative-cafe-release.apk` 已于 **2026-12-27 重新构建**（61,552,113 bytes；aapt2 抽验 versionCode=14 / versionName=1.10.0；`assets/fonts/` 19 个含 MaterialCommunityIcons.ttf）。上一版为 versionCode 13 / 1.9.0（61,550,873 bytes）。
> **真机验证状态**：多会话切换与数值变更气泡的真机交互尚未验证（按 AGENTS §七不由 Agent 驱动界面）；需安装后人工核对。
> 桌面端需为 **v2.12.2**（含「理由含逗号导致标签解析失败」与「启动迁移误删会话聊天记录」两处修复；缺 `stateChanges` 时气泡不显示，但对话功能不受影响）。
> `versionCode` 必须随每次修复递增（写在 `android/app/build.gradle` 的 `defaultConfig`），
> 否则真机上无法覆盖安装同一 versionCode 的包；装到真机用 `adb install -r <apk>` 或直接把 APK 拷进手机点击安装。
> 真机运行前提：桌面端已启动并开启局域网 API（8787），手机与电脑在同一 WiFi。
> 构建环境（本机已装）：Node 24 / JDK 17（`C:\Program Files\Microsoft\jdk-17.0.20.8-hotspot`）/ Android SDK `G:\Android\Sdk`（platform 37、build-tools 37.0.0、NDK 27.1.12297006、cmake 3.22.1）。首次构建约 10 分钟（下载依赖）。

> ⚠️ **图标字体集成（§7.52 教训，勿删）**：`android/app/build.gradle` 中必须保留
> `apply from: "../../node_modules/react-native-vector-icons/fonts.gradle"`
> （dependencies 块内）。缺失时构建不报错，但 APK 无任何 .ttf → 所有图标渲染为空（按钮只剩背景色）。构建后可解包抽验：APK `assets/fonts/` 应含 MaterialCommunityIcons.ttf 等 19 个字体。

## 5. 调试指南

### 5.1 找服务端地址

桌面端启动日志中查找（主进程控制台）：

```
[LanApi] LAN API 服务已启动: http://0.0.0.0:8787 （仅供局域网使用，请勿暴露公网）
```

电脑局域网 IP：`ipconfig` → WLAN 适配器 IPv4。手机浏览器验证 `http://<IP>:8787/api/health`。

### 5.2 常见连接问题

| 现象（客户端提示） | 排查 |
|---|---|
| `[不可达]` | 手机与电脑不同 WiFi/网段；电脑防火墙拦截 8787（首次放行或入站规则放行 Node/Electron）；桌面端未启动 |
| `[超时]` | 地址可达但无响应：确认端口（默认 8787，是否被设置改为其他）；路由器 AP 隔离 |
| `[服务端错误] HTTP xxx` | 服务端异常，看桌面端主进程日志 |
| 连接成功但发送消息 error 事件 `AI_NOT_CONFIGURED` | 桌面端未配置 AI 引擎（API 地址/模型名），先在桌面端设置 |

### 5.3 日志

- 客户端：`adb logcat -s ReactNativeJS`（`console.warn` 的 SSE 错误码/消息）。
- 服务端：桌面端主进程控制台 `[LanApi]` 前缀日志（启动、dispatch 异常）。
- Metro 调试（开发期）：`cd android-client && npm start`，设备摇晃/开发者菜单 → Settings → Debug server host 设置电脑 IP:8081。

### 5.4 功能自测清单（快速）

1. （v1.44.0）桌面端启动 → 手机连同一 WiFi → 打开 App **无需任何输入**：
   有历史地址则只看到品牌启动占位、随后直接进列表（**不闪连接页**）；
   无历史地址则立即显示扫描进度，命中后进列表；扫描失败展示排查提示 + 「重新扫描」
2. （v1.44.0）同时有 2 台 PC 提供服务 → 自动发现列出地址列表 → 点选其一 → 进入列表且下次优先该地址
3. （v1.44.0）历史地址失效 → 自动转扫描 → 命中后进入列表（不卡在连接页）
4. （v1.44.0）对话中关闭桌面端 → 列表/对话顶部出现断开提示 → 重开桌面端 → 点重试恢复，阅读位置不跳
5. 搜索框输入角色名/tags → 过滤正确；下拉刷新 → 数据重同步
6. 点角色 → 有历史直接加载；空对话（首次/清空后）先弹「选择开局人设」→ 确定后出现 first_mes/生成开场白 → 发消息 → 气泡逐字增长 → 立绘切换情绪
7. 桌面端打开同一角色 → 历史与手机端一致（同一存储）
8. （v1.44.0）列表页无「编辑 / 新建 / 删除」入口；对话页 ⋯ 菜单无「会话配置」入口
9. （v1.44.0）在 PC 端调整人设 / 思考三态 / 图片开关 / 记忆模式 → 手机重进对话页按新配置渲染（手机不再能改）
10. 对话页 ⋯ → 清空上下文 → 双端历史/叙事记忆清空 + 角色状态重置 → 弹出「选择开局人设」→ 确定后出现开场白
11. （V2）AI 回复气泡出现「生成图片」按钮（PC 端已开启）→ 点击 → loading → 图片内嵌展示 → ‹›切换历史 → 重新生成 → 点图全屏
12. （V3）PC 端把思考内容处理切到「可折叠查看」→ 手机重进对话 → 气泡内出现「思考过程」折叠面板（流式期间自动展开）→ 完成后收起 → 点击可再展开
13. （V3/V5）PC 端开启辅助模式 → 手机发消息 → AI 回复下方出现 3 个推荐选项 chips → 点击任一 → **文本填入输入框**（可编辑后发送）
14. （V3）连接页/列表页右上角主题按钮 → 亮↔暗即时切换 → 三屏与弹层、气泡/思考面板/选项 chips 均配色正确 → 杀进程重启后主题记忆
15. （v1.39.0 起，记忆表格已下线）PC 端记忆模式为「叙事记忆 + 自动记录」→ 手机 ⋯ 菜单显示「叙事记忆」→ 点开仅可只读预览事件/事实/摘要（修改、删除、清空在 PC 端「记忆中心」）
16. （V2）小屏（360dp 级）/常规/横屏三档检查：立绘无裁切变形、键盘不遮挡输入框、长文本折行不溢出、情绪徽章不与正文重叠
17. （V5）点击 AI 气泡左侧头像/立绘 → 全屏查看器（黑遮罩）→ 双击在 1x/2.5x 间切换 → 放大后单指拖拽平移 → 单击遮罩/右上角 ✕/系统返回键均可关闭
18. （V5）AI 气泡「复制 / 重新生成」操作行（长按或 ⋯ 打开）→ 复制后 Snackbar 反馈；重新生成 → 消息被卷回重发（历史无重复 user 消息）
19. （V5）用户消息「卷回到输入框」→ 该条及其后消息移除（服务端同步）→ 内容回填输入框；流式期间禁用
20. （V6）收藏置顶排序：列表页并行拉取 `/api/characters` + `/api/favorites` → 收藏置顶（组内保持服务端顺序）→ 非收藏在后；搜索先过滤再分组
21. （V6）心形按钮 toggle → 实心粉心 + Snackbar + 移入/移出置顶区；PC 端下次启动后收藏状态一致
22. （V7）对话页向下滚动 >120dp → 顶栏收起为 48dp 胶囊（返回 + 角色名 + ⋯）；上滑或点胶囊展开；收起态正文可视高度 ≥75%
23. （V7）阅读外观弹层调整字号/行距/段距/行宽/字体/主题/调暗/高亮 → 已渲染消息即时变化且预览同步；杀进程重启后保留；「恢复默认」生效
24. （V7）夜间纯黑主题下正文与背景对比度 ≥7:1，暖纸/跟随全局 ≥4.5:1；调暗覆盖层不拦截点击与滚动
25. （V7）长按气泡 400ms 或点气泡右下 ⋯ → 操作表从底部弹出（项高 ≥52dp）；AI 项「复制/重新生成/查看立绘/生成图片」、用户项「复制/卷回」；复制已剥离 ` thinking`；流式期间重生成/卷回禁用
26. （V7）流式期间输入框可编辑；点红色停止 → 1s 内文本停止增长 → 本轮两条气泡消失、原文回填输入框；`GET /api/chats/:id` 条数不变
27. （V7）读到历史中部退出 → 重新进入恢复该消息附近；上次在底部则定位底部；离底 >80dp 出现「回到最新」浮条
28. （V7）完成回复后返回列表页 → 顶部「继续上次对话」卡片（≥88dp，角色名 + ≤40 字摘要）→ 一步进入
29. （v1.39.0）PC 端记忆模式为「叙事记忆 + 自动记录」→ 手机重进对话页 → ⋯ 菜单显示「叙事记忆」→ 完成一轮后打开弹层 → 统计/事件/事实有数据（只读）
30. （v1.39.0）叙事模式卷回用户消息 → Snackbar 提示「记忆回退 N 条」
31. （V7）语义化正文：对白强调色、动作弱化斜体、粗体、行内代码、列表/引用/代码块/分隔线/标题渲染正确，代码内标记不解析；5000 字长文滚动不卡顿
32. （v2.5.0 首轮对齐）清空/首次进入空对话 → 不可关闭「选择开局人设」弹窗（可点系统返回无效）→ 选定并确定 → 服务端执行 AI 初始值/人设匹配/状态落库/开场白；PC 端角色状态面板初始值同步、开场白出现在手机与 PC 两端、叙事记忆出现「开场：…」事件；AI 失败时 Snackbar 提示回退默认值且仍可正常开聊
33. （v2.6.0 对话补齐）⋯ 菜单：角色状态面板（数值/阶段/行为，±调整保存、重置默认）与 PC 状态面板一致；导出对话 MD/JSON 可分享；输入坞「AI 代写」选人称后填入输入框不自动发送、「润色」替换输入框；斜杠 `/clear` `/retry` `/roll` `/help` 生效；含旧版残留 `<<<STATE_UPDATE>>>` 等标签的消息渲染不露标签
34. （v2.7.0 全量对齐）Token 条显示用量/百分比并可一键压缩（无需压缩有提示）；最后一条 AI 消息可「继续生成」且停止后原文还原；「角色自驱」按小时分段生成带徽章的消息、可停止；消息可编辑并落库；版本历史可创建快照/恢复/删除（版本列表含自动存档）；「检查本次对话」给出评分/问题并可 AI 修正采纳；配置面板六页签可保存并在 PC 端会话配置生效；斜杠 `/continue` `/ai-reply` 可用
35. （v2.8.0 引擎切换）配置面板「AI 引擎」页签列出电脑端已有引擎（名称/模型/提供方，当前引擎有标记）；点击其他引擎立即切换并提示成功；刷新列表可用；界面无编辑/新增/删除入口；切换后手机发消息走新引擎且无需重启 PC（PC 设置页刷新可见当前引擎）
36. （v2.8.1 渲染与回底）含未闭合/JSON 形式 `<<<EXPRESSION>>>`、`<memoryEdit>` 等残缺标签的历史消息在手机正文不显示任何标签或 JSON 碎片；长对话向上翻看历史后，点击右下「最新」一次即可回到底部并重新隐藏浮条，手动拖动时不抢滚动
37. （v2.8.3 自驱原地重生成）对任意自驱消息点「重新生成」只重跑该条自驱气泡，前一条消息与其他自驱分段均保留；失败的自驱气泡点「重试」同样原地重跑且不删除前一条 user 消息；重生成中停止会恢复原自驱内容；PC 端刷新记录仍是同一消息位置与 id
