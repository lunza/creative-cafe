# PM 裁定书 · 第四轮（2026-11-09）· 推翻自己

> 本轮 PM **驳回自己在第三轮批准的补丁批次**。技术评审的论证经 PM 独立复现成立。

## 一、PM 的自我否定（必须记录）

第三轮我批准了「块内头尾裁剪 + pinnedIds 加 scenario」的方案。技术评审驳回，理由是：
**「这次批准的是让 `scenario` 块不消失的补丁，而事故是骨架内容丢失，两者不是同一件事。」**

**PM 独立复现（构造 5957 字、8 段、22 个骨架关键词的规则）**：

| 策略 | 1600 token | 3000 token |
|---|---|---|
| A 头+尾裁剪（**我批准的原方案**） | 完整小节 **2/8**，骨架 **6/22** | 完整小节 4/8，骨架 13/22 |
| B 按节裁剪（评审建议） | 完整小节 **8/8**，骨架 **22/22** | 8/8，**22/22** |

丢掉的具体内容：理查德、陶德、琪琪、第 15 天、第十天、贝拉、100 美元、1500 美元、
健康初始 5、家庭地位、怀孕概率、禁止报警、禁止私自修改价格、200 美元、债务总额、NPC 好感度。
——**正是原事故的全部受害者**。

**裁定：原方案作废。采纳「按节裁剪」。**

## 二、采纳的 P0（重排后）

### P0-1 根因在写入侧，不在渲染侧
- 位置：`castFactory.ts:306-328`
- 事实：`config.rules` 四段与 `trpg.scenarioRules` 的重复**是在建会话时被制造出来的**，
  不是渲染时偶然重复。只在渲染层去重等于末端打补丁。
- 改法：`createGeneratedGroupChatSession` 只落一个权威槽（`trpg.scenarioRules` 全量）；
  `config.rules` **不清空**（v2 引擎 `groupPromptBuilder.ts` 对四字段零保护 `.trim()`，清空会崩），
  改为不再参与渲染，或只存「一句话摘要」且渲染层按**标题节**判定而非子串。

### P0-2 `sourceRules` 无上限（技术评审新发现，原团队遗漏）
- 位置：`GroupChatSetupGeneratorService.ts:328`、`castFactory.ts:287`、`:478`
- 事实：`LIMITS` 给 globalRules 定了 4000、boundaries 2000，唯独**最长的「权威底稿」没有上限**。
  用户贴 2 万字 → `scenarioRules` 无上限 → 规则块必然撑爆 → 整块消失。
- 改法：新增 `LIMITS.sourceRules = 8000`，两处入口都走限长读。

### P0-3 裁剪改为「按节裁剪」
- 改法：按 `\n\n` 或 `【…】` 标题切节；每节保留标题，正文按 token 配额按比例削，
  节内加「…（本节已节选）」；`maxTokens < 200` 时不裁剪并告警（避免产出纯省略标记噪声）。
- 位置：**放进 `contextBudgeter.ts`**（与 `estimateTokens` 同源），不放 `modeProfile.ts`。

### P0-4 `pinnedIds` 加 `scenario` 必须配「裁剪生效」硬断言
- 事实：`contextBudgeter.ts:83-86` 对 pinned 块完全不看预算，`:103` 的 `overflow` 只返回不阻断。
- 改法：裁剪后若 `overflow === true` 必须 `emitAudit('degraded', …)`，不能静默；
  且裁剪必须作用于 `scenario` 块的**完整 content**（规则原文 + 全局设定 + 行动要求）。

### P0-5 `estimateTokens` 补扩展 B 区间
- 事实：`contextBudgeter.ts:38` 的 CJK 字符类不含 `\u{20000}-\u{2FFFF}`，
  emoji 与扩展 B 生僻字落入 `other` 被 4 除 → **低估约 4 倍**（实测 100 字估成 25 tokens）。
- 改法：补区间并按 2 token/字计。

### P0-6 去重判据改「整节比对 + 比例」
- 事实：`rawRules.includes(字段)` 在「字段含换行 / 全角空格差异 / 字段被 LIMITS 截断」时**判不出来**，
  且判不出来时无兜底。`DEDUPE_MIN_LENGTH = 24` 过低——1200 字的场景字段很容易被规则全文「包含」而永久跳过。
- 改法：比对 `【标题】\n字段` 整节；或 `字段长度 ≤ rawRules 长度 × 0.6` 才允许去重；两侧共用同一函数。

### P0-7 法官职责矛盾要改「接线」不是「文案」
- 事实：`trpgRoundExecutor.ts:592` 传的是 `trpg.judgePrompt`（用户在配置面板填的），
  **不是**法官席位的 `system_prompt`。补丁只改 `createDefaultJudge` 的 fallback 措辞，
  模型的 `judge.systemPrompt` 仍会覆盖它，而法官席位的 system_prompt **根本没接进提示词**。
- 改法：`judgePrompt` 取值改为 `trpg?.judgePrompt || judgeRole?.system_prompt || ''`；
  把 judgePrompt 放到【你的边界】**之前**，并声明冲突时以边界为准。

## 三、P1（随批修）

- 抽 `NARRATION_MIN_CHARS` / `NARRATION_MAX_CHARS`，让 `hard_limits` 与 `output_contract` 共用同一真源（消除 120 vs 150 冲突）
- `MAX_NARRATION_ITEMS = 8` 与「上限 2 条」的文案统一，不暴露 8
- **取消 `背景 → 处境` 改名**（技术评审：旧会话语义会被静默翻转，且与本次改动无关）
- `D7`（禁止词语义替换）**本轮明确不修**，写进已知限制
- 澄清 roleCount 改动到底落在 `buildFallbackSetup` 还是 `normalizeSetup`（`normalizeSetup` 本身最小 2 名，不受影响）

## 四、验收前置条件（技术评审提出，PM 采纳）

技术评审指出：**必须先定义「修好了」是什么，再决定补丁批次。**

PM 裁定：以 **T24 端到端用例**作为唯一验收锚点——
构造 1900~6000 字设定 → `createGeneratedGroupChatSession` → 走完整角色提示词装配 →
断言用户原文中的**骨架关键词至少 18/21 出现在最终提示词里**。

没有这条用例，任何「修好了」都不可判定。

## 五、仍缺的证据

- 真实模型端到端（D9）：至今没有一次真实 Electron + 真实本地模型的完整跑团取证
- 技术评审列出的 5 项「未核实」（narration 条数校验上限、测试断言耦合、真实 tokenizer 压缩比、无跑团关键词时的法官席位、`readTextLogged` 调用点覆盖度）
