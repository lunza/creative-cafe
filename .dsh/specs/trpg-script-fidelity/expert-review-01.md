# 外部专家评估纪要 · 第五轮（2026-11-09）

> 调用方式修正：此前对**已禁用**的专家团使用 `expert_team_summon`（`list_expert_teams` 返回空列表，实际启用数为 0）。
> 本次改用 `summon_experts` 调用专家插件（`agency-agents`，24 位工程专家可用），6 位专家全部返回。

## 一、PM 亲验成立的四条（推翻/修正既有判断）

| # | 结论 | 证据 | 影响 |
|---|---|---|---|
| **E1** | **`droppedIds` 运行时零消费** | 全仓搜索：`droppedIds` 仅在 `contextBudgeter.test.ts` 被读取；`trpgRoundExecutor.ts:298-301` 与 `:611-614` 直接取 `.blocks` | 规则块被丢弃是**完全静默**的，用户与开发者都看不到 |
| **E2** | **`previousSettlement` 声明并传入，但从未被读取** | `judgeProtocol.ts:74` 只有声明；全文件无第二处引用；`trpgRoundExecutor.ts:597` 传入后即丢弃 | 提示词要求「在上一轮数值上累加」，但**模型拿不到上轮数字**。承诺 > 供给 |
| **E3** | **`MAX_NARRATION_ITEMS` 双真源 + 三方冲突** | `judgeProtocol.ts:43` = 8；`effectValidator.ts:92` = 8；`judgeProtocol.ts:290` 硬编码「本轮上限 2 条」 | 提示词同时说 8 和 2，校验器实际按 8 放行。「2」在任何代码里不存在 |
| **E4** | **法官席位 `system_prompt` 被完全孤立** | `ChatModeCore` 内只有 `modeProfile.ts:166` 读 `system_prompt`（属玩家 persona）；执行器 `trpgRoundExecutor.ts:592` 只取 `trpg.judgePrompt` | AI 生成的守秘人 `systemPrompt`（含「扮演所有 NPC」）**写入即废弃**。故 D4 是「潜伏冲突」，不是当前活跃故障 |

**对既有判断的修正**：
- D4「法官职责自相矛盾」→ 降级。矛盾真实但**当前不生效**（该字段未被读取）。它真正的问题是**生成内容被静默丢弃**。
- PM 第三轮批准的「`includes` 去重」→ **作废**。见 E5。

## 二、专家提出、PM 认可的新增缺陷

### E5（阻断）`includes` 去重判据会**误删规则**
- 专家 Code Reviewer：`scenarioRules` 是**带标题的组装稿**（`【场景】\n…`），`config.rules` 是未 trim 原值，二者**不是原文与副本**关系。
- 致命方向：**极短字段（1~2 字符）命中率≈100% → 判定「已覆盖」→ 跳过注入 → 规则丢失**。
  这比重复注入严重得多：重复只是浪费 token，漏注入是玩法彻底失效。
- 更可靠方案：装配时**显式记录 `mergedFields`**（不靠字符串嗅探）；不确定时**一律注入**。

### E6（阻断）生成侧存在「无槽位失败」
- 专家 Prompt Engineer：`buildSetupPrompt` 的 JSON schema **没有任何字段能承载**地点清单、NPC 名单、结算表字段。
- 模型行为：schema 是硬约束、保留是软要求 → **先满足结构，再牺牲内容**。这是 21/1 的真正机制。
- 附加：`MAX_STATE_DEFS = 4` 硬截断；`temperature: 0.7` 用于保真任务；`readText` 静默截断。

### E7（阻断）`LIMITS.globalRules = 4000` 在上游先砍
- 专家 Senior Developer：5957 字规则在**生成阶段**就被 `slice(0,4000)` 砍掉 1957 字。
- 下游裁剪再怎么修，后半段的剧情触发/结算表**根本不存在**。

### E8（高）`estimateTokens` 高估中文 40~70%，但真正风险是超时
- 专家 Desktop Engineer：CJK 1 字 1 token 是**高估**（实际约 1.4~1.7 字/token），我们一直在浪费预算。
- 真风险：`roleTimeoutMs = 60000`，而本地 27B 生成 400~700 字实测 **70~120s**。提预算会增加 prefill，**超时降级概率上升**。
- 建议：预算 **9000**（非 8000）+ 超时 60000→90000；并解耦 `trpgRoundExecutor.ts:431` 把 `roleContextTokens` 同时当世界书预算的问题。

### E9（高）预算常量三层散落 + 死字段
- `maxRounds` 在 `chatMode.types.ts:151` / `trpgRoundExecutor.ts:105` / `sessionOrchestrator.ts:263` 各一份。
- `maxLlmCallsPerRound` 是**无人读取的契约字段**，而实际执行上限是 `MAX_JUDGE_LLM_CALLS = 2`。

## 三、修订后的必修清单（替代 pm-ruling-04）

| 优先级 | 项 | 要点 |
|---|---|---|
| P0-1 | 生成侧补「容器」 | schema 增加可承载地点/NPC/结算表的落点，或提高 `globalRules` 上限并**分段写**；消灭「无槽位失败」 |
| P0-2 | 去掉 `includes` 去重 | 改为装配时记录 `mergedFields`；不确定则注入 |
| P0-3 | `droppedIds` 接审计 | 任何块被丢弃必须 `emitAudit`，不能静默 |
| P0-4 | `previousSettlement` 要么渲染进提示词，要么删掉「累加」要求 | 二者必须一致 |
| P0-5 | `MAX_NARRATION_ITEMS` 单真源 | 提示词与校验器共用一个常量；「2 条」必须真实进入校验 |
| P0-6 | 裁剪改「按节保留」 | 已由 PM 实测：头尾裁剪 1600 token 下只剩 6/22 骨架；按节裁剪 22/22 |
| P1-1 | 法官席位 `system_prompt` 接线或删除 | 当前写入即废弃，属「生成内容被丢」 |
| P1-2 | 预算常量收敛到 `DEFAULT_TRPG_BUDGET` | 删执行器/编排层副本 |
| P1-3 | 预算 4000 → 9000，超时 60000 → 90000 | 需 CEO 确认（涉及体验） |
| P1-4 | 世界书预算与角色预算解耦 | `trpgRoundExecutor.ts:431` |

## 四、待 CEO 决策（阻塞开发）

1. **`roleContextTokens` 定值**：专家建议 9000（非 8000），并同步调 `roleTimeoutMs` 到 90000。是否采纳？
2. **旁白条数定值**：提示词说 2、校验器拦 8。定 2 还是 8？（改 2 是行为变更，需同步改测试断言 `judgeProtocol.test.ts:192`）
3. **旁白单条字数**：120 还是 150？两处必须二选一。
