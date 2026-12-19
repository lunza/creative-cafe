# PM 裁定书 · 第三轮（2026-11-09）· 争议终结

> 本轮由 PM **独立复现**，不复用任何一方的测试脚本。结论如下。

## 一、争议裁决（PM 亲测）

### 争议 1：`scenario` 块是否会被整块丢弃 —— **工程师正确**

PM 复现脚本（`getModeProfile('trpg').buildRoleContext` + `trimToBudget`，预算 4000）：

| 规则长度 | 裁剪后块 | `scenario` 在场 |
|---|---|---|
| 1900 | persona, scene, scenario, history | ✅ |
| 2500 | persona, scene, scenario, history | ✅ |
| 2800 | persona, scene, scenario, history | ✅ |
| 3600 | persona, scene, scenario, history | ✅ |
| **3900** | persona, scene, history | ❌ **整块消失** |
| **5000** | persona, scene, history | ❌ |
| **9000** | persona, scene, history | ❌ |

**裁定**：
- 测试经理「2802 字不裁」在**其测试点成立**，但**阈值之后确实整块丢弃**，它低估了风险；
- 工程师「3900 字时 `dropped=[scenario]`」**属实**；
- **采纳工程师方案：块内上限 + pinnedIds 双管齐下**。只做 pinned 会撑爆上下文（工程师实测 20000 字 → 20206 tokens），只做块内上限仍会被整块丢。

**PM 自我修正**：第二轮裁定「采纳测试经理、不做 pinnedIds 改动」是**错的**，现予推翻。

### 争议 2：`tsc` 基线是 498 还是 502 —— **498 正确，工程师错了**

PM 用文件重定向实测：`total_lines=603`、`error_lines=498`。
工程师此前用 `| grep -c` 得到 502，是 PowerShell 管道提前关闭导致的计数错误（它自己在报告里也记录了这个坑，但仍踩了一次）。

**裁定**：基线维持 **498**。后续一切「新增错误 = 0」的判定以 498 为准。

### 争议 3：`config.rules` 的处理方式 —— **采纳工程师**

工程师核实到 `config.rules` 有 7 个读取点，其中 **v2 引擎 `groupPromptBuilder.ts:65-69 / 162-163` 对这四字段零保护地 `.trim()`**，
清空会导致 `TypeError` 崩溃；且 `castFactory.generated.test.ts:74-77` 会变红。

**裁定**：采纳**渲染层跳过 + 去重**方案，不动数据层。

### 争议 4：P0-1「法官扮演所有 NPC」的定级 —— **降为中危，但必须修**

工程师核实：`judgePrompt` 只来自用户输入框（`GroupChatConfigPanel.tsx:613`），
模型生成的 judge.`systemPrompt` 存进法官席位 `system_prompt`，而 v3 跑团链路**从不读取**它。
故默认路径（`judgePrompt=''`）走 `DEFAULT_JUDGE_PROMPT`，不矛盾。

**裁定**：矛盾**真实存在**但在特定路径触发 → **中危**，仍须修（`createDefaultJudge` 措辞 + 注入处边界更正）。

### 争议 5：`description` 的实际来源 —— **采纳工程师**

`GroupChatRole` 顶层**没有** `description` 字段；`castFactory.buildGeneratedRole` 把生成器的 description 存进 `characterCardContent`。
直接读 `role.description` 永远为空。

**裁定**：读 `characterCardContent`（函数已给 `description ?? characterCardContent` 双读）。

## 二、批准落地的 17 个 hunk

| 文件 | hunk | 内容 |
|---|---|---|
| `modeProfile.ts` | A-1/A-1b/A-2/A-3/A-4 | persona 补 description（双读）、块内裁剪基础设施、规则块去重与硬顶、优先级说明 |
| `judgeProtocol.ts` | B-1~B-4 | 长字段去重（24 字阈值）、scenario 去重、优先级说明、守秘人设定边界更正 |
| `trpgRoundExecutor.ts` | C-1~C-3 | 块内裁剪 + `scenario` 加入 pinnedIds |
| `GroupChatSetupGeneratorService.ts` | D-1~D-6 | 截断告警、兜底 roleCount 统一为 4、缺省法官措辞修正 |

**采纳工程师对 PM 方案的修正**：短字段（<24 字）不做包含性去重，否则 `scene: '雨夜古堡'` 这类短标题会被规则全文「包含」而永久跳过，导致向导配置进不了法官提示词。

## 三、落地时 PM 需自行补充的验证

工程师未写进仓库的 3 条建议测试，PM 落地时一并加入：
1. `persona` 携带 description 且位置在 personality 之后；
2. 规则超长时仍进提示词、带省略标记与行动要求；
3. 兜底 4 角色 + 截断写 warn 日志。

## 四、仍未验证（不因落地而消失）

1. **真实模型端到端**：以上全部是单元/集成级证据。真实模型遇到「省略标记」是否会合理补齐、结算表字段是否齐全，**没有证据**。
2. **提示词措辞待签署**：B-4 的「守秘人设定适用边界」文案需提示词工程师 finalize。
3. **评测方案未执行**：提示词工程师设计的 4 题材 / 200 次串行调用评测，尚未开跑。
