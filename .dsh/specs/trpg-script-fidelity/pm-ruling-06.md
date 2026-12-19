# PM 裁定书 · 第六轮（2026-11-09）· CEO 决策落地

## 一、CEO 决策（最高优先级，覆盖此前一切方案）

| # | 决策 | 原状 | 目标 |
|---|---|---|---|
| **C1** | **`roleContextTokens` 不设上限，以模型自身最大上下文为准** | 硬编码 4000（`trpgRoundExecutor.ts:99`、`chatMode.types.ts:154`） | 不再用固定小预算裁剪；预算来源改为模型上下文窗口 |
| **C2** | **`roleTimeoutMs` 不设限，流式仍在响应就一直等** | `60000`（角色）/ `120000`（法官），且 `electronLlmPort` 传 `timeout = request_timeout`（默认 300000）做**总时长**超时 | 改为**空闲超时**语义：只要还在出 chunk 就永不中断；仅当流停顿超过阈值才中止 |
| 其余 | 按专家建议执行 | — | 见第三节 |

### 技术前提（PM 已核实）

- 引擎配置**没有**上下文窗口字段（字段仅：`api_url / api_key / model_name / temperature / max_tokens / top_p / frequency_penalty / presence_penalty / request_timeout / connection_timeout / api_key_transmission`）。
- `electronLlmPort.ts:176,289-290` **已经在用流式**（`stream: true` / `streaming: true`），但 `:289` 传 `timeout: engine.requestTimeout` 是**总时长**定时器。
- `aiHandlers.ts:225-261`：`timeout === 0` 才同时跳过连接超时与请求超时；否则 `timeoutId` 在**请求开始时一次性设置**，即使流仍在出数据也会到点中止。
  → 这正是「流式还在响应却被杀」的机制原因。

## 二、C1 / C2 的实现要求

### C1 上下文预算

1. 引擎配置新增 `context_window?: number`（模型真实上下文窗口，单位 token）。可选，不填则**不裁剪**。
2. `TrpgBudget.roleContextTokens` 语义改为：`0` 或未设 = **不裁剪**；`>0` 时仍按旧逻辑（保留给需要限制的用户）。
3. `trpgRoundExecutor` 取值顺序：`config.trpg.budget.roleContextTokens`（显式配置）→ `engine.context_window`（若配置，扣除 `max_tokens` 输出预留）→ **不裁剪**。
4. `trimToBudget` 必须支持「不裁剪」分支：预算 ≤ 0 或未提供时，原样返回全部块，且 `droppedIds = []`。
5. **同时修复 E1**：若确实发生丢弃，必须 `emitAudit`（不允许静默）。

### C2 流式空闲超时

1. `electronLlmPort` 与 `trpgRoundExecutor` 对跑团角色/法官调用传 `timeout: 0`（无总时长限制）。
2. `aiHandlers` 流式分支：当 `timeout === 0 && streaming` 时，启用**空闲超时**——
   每收到一个 chunk 就 `clearTimeout` 并重设；超过 `IDLE_TIMEOUT_MS` 无新 chunk 才 abort。
   阈值建议 120000ms（本地 27B 出首个 token 可能很慢，但停顿超过 2 分钟视为卡死）。
3. 非流式分支保持现有行为（总时长超时），避免影响其他调用方。
4. `trpgRoundExecutor` 的 `roleTimeoutMs` / `judgeTimeoutMs` 若为 0 → 不设总超时。

## 三、其余必修（按专家建议，此前已定）

| 优先级 | 项 | 责任 |
|---|---|---|
| P0-1 | 生成侧补「容器」：schema 必须能承载地点/NPC/结算表字段（消灭「无槽位失败」） | 提示词工程师 + 工程师 |
| P0-2 | **废除 `includes` 去重** → 装配时记录 `mergedFields`；不确定一律注入 | 工程师 |
| P0-3 | `droppedIds` 接 `emitAudit` | 工程师 |
| P0-4 | `previousSettlement` 要么渲染进提示词、要么删除「累加」要求 | 提示词工程师 |
| P0-5 | `MAX_NARRATION_ITEMS` 单真源；「2 条」必须真实进校验 | 提示词工程师 + 工程师 |
| P0-6 | 裁剪改「按节保留」（PM 实测：头尾 6/22 → 按节 22/22） | 工程师 |
| P0-7 | `LIMITS.globalRules = 4000` 上游截断必须解除或显著提高 | 工程师 |
| P1-1 | 法官席位 `system_prompt` 接线或删除（当前写入即废弃） | 工程师 |
| P1-2 | 预算常量收敛到 `DEFAULT_TRPG_BUDGET` | 工程师 |
| P1-3 | 世界书预算与角色预算解耦（`trpgRoundExecutor.ts:431`） | 工程师 |

## 四、待确认的小决策（PM 代定，如 CEO 有异议再改）

- 旁白条数：**2 条**（与 CEO「旁白太碎片化」的实测诉求一致），校验器同步改为 2。
- 旁白单条字数：**120 字**（删除 60~150 的另一套）。
- 空闲超时阈值：**120000ms**。

## 五、验收锚点（不可妥协）

**T24**：构造 1900~6000 字设定 → `createGeneratedGroupChatSession` → 完整角色提示词装配 →
断言骨架关键词 **≥18/21** 出现在最终提示词中；且 `droppedIds` 为空且无审计告警。

没有这条用例，「修好了」不可判定。
