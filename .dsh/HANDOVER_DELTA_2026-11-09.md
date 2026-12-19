# 接手档案 · 跑团（TRPG）模块 —— 2026-11-09

> 背景：用户在 Trae 中通过 run 模式开发了本项目的「跑团/群聊/剧本」模块，并参考了
> `sillytavern-source/` 下 5 个开源项目。本文件由 DSH 会话在接手时实测生成，
> **只记录已验证事实与未验证项，不凭推断补全**。

---

## 一、先说结论（TL;DR）

| 问题 | 答案 |
|---|---|
| 5 个参考项目与 6 份分析报告是否真实存在？ | ✅ 都存在，且仓库完整可查（见 §三） |
| 分析结果有没有进入开发？ | ✅ 已进入：`v1.24.0` 的 spec 逐条标注了借鉴来源（69 处引用） |
| 代码现在能不能跑？ | ✅ 测试 40 文件 / 513 用例全绿；tsc 498 与基线一致；dev 可正常起 |
| 交接文档可信吗？ | ⚠️ 有失效内容：HANDOVER 版本停在 1.12.0；分析报告索引的落点路径已被 v1.24 删除（已就地更正） |
| 最该马上处理的坑？ | 已修 1 个（v1.25.3 跑团失败态静默），剩余见 §五 |

---

## 二、git 真实状态（2026-11-09 实测）

```
git log --oneline -1        → e5e08d5 chore(release): 版本号统一至 1.1.0 并重写 README
git rev-list --left-right --count origin/main...main → 0  0   （本地与远端完全同步）
git status --short          → 103 个已跟踪文件被修改 + 77 个未跟踪条目
git diff --stat             → 103 files changed, 13006 insertions(+), 2020 deletions(-)
package.json version        → 1.25.2（本次接手后升到 1.25.3）
```

**关键事实：从 v1.2.0 一直到 v1.25.2 的全部成果（约 26 个版本）从未提交**。
最后一次 commit 仍是 v1.1.0，而 `origin/main` 与之同步——所以问题不是「没推送」，而是**整个工作区都没提交过**。
跑团模块的核心文件也全部处于未跟踪状态：

```
?? src/main/services/groupChat/
?? src/main/ipc/handlers/groupChatHandlers.ts
?? src/shared/types/groupChat.types.ts
?? src/shared/types/chatMode.types.ts
?? src/renderer/components/Creative/ChatModeCore/
?? src/renderer/components/Creative/GroupChatMode/
```

`.dsh/`（本目录，含 HANDOVER 与本档案）同样未跟踪。
`sillytavern-source/` 已被 `.gitignore:29` 忽略，不会污染提交。

> **风险**：这 1.3 万行改动没有任何版本存档，一次误操作即可全部丢失。强烈建议先建一个本地分支或 stash 备份。

---

## 三、5 个参考项目与 6 份分析报告（已核实）

根目录 `G:\AI\creative-cafe\sillytavern-source\`，报告在 `REPORTS/`：

| 项目 | HEAD | 提交数 | 报告 | 体量 |
|---|---|---|---|---|
| SillyTavern | `06bde939`（release） | 11805 | `01-SillyTavern-技术分析.md` | 121 KB |
| WorldSeed | `4ffeabf`（main） | 19 | `02-WorldSeed-技术分析.md` | 157 KB |
| AI Town | `1b2f7d8`（main） | 1149 | `03-AI-Town-技术分析.md` | 136 KB |
| CAMEL | `123f0c60`（master） | 2314 | `04-CAMEL-技术分析.md` | 157 KB |
| AnyWorld | `578f2cb`（main） | 193 | `05-AnyWorld-技术分析.md` | 143 KB |

汇总索引：`REPORTS/00-INDEX.md`（横向对比 + 可借鉴度评分 + P0/P1/P2 建议）。
分析计划：`.trae/documents/reference-projects-deep-analysis-plan.md`。

**分析 → 开发的落点**：`.trae/specs/redesign-trpg-optimal-architecture/spec.md`
逐条写有「设计依据」，例如 WorldSeed 的 `perceiver.py` per-observer 过滤 → 我方三视图
`ChatModeCore/domain/infoBroker.ts`；AI Town 的 `while` 循环预算 → `sessionOrchestrator`；
AnyWorld 的泄漏审计 → `domain/leakAuditor.ts`。tasks.md 251 行全部勾选。

> **交叉验证结论**：报告索引 §5 的判断「没有任何开源项目实现『法官 + N 个角色各自独立视图』的完整闭环，
> 我们的设计在开源里是超前的」与代码一致——`buildRoleView` / `buildJudgeView` / `buildUserView` 确实在数据层做隔离。

---

## 四、基线与验证证据

| 检查项 | 结果 | 说明 |
|---|---|---|
| `npx tsc --noEmit` | **498** 条 | 与 CHANGELOG 历次记录一致，改动前=改动后 |
| `vitest run`（Creative + groupChat） | **40 文件 / 513 用例全绿** | 改动前 508 条，本次新增 5 条 |
| dev 运行时 | 5174 监听 / Electron 4 进程 / `设置加载成功` / `[group-chat] handler 已注册` | 按 AGENTS §二 流程（先清 `ELECTRON_RUN_AS_NODE`） |
| CDP 注入验证 | 5 项断言全 true | 真实 Electron 渲染进程执行 `TrpgRoundExecutor`，模块经 Vite transform |

### 环境限制（区分「项目问题」与「我方环境」）

- **DSH 沙箱禁止子进程**：`spawn EPERM`。`npx vitest run` 与 `npx vite` 在默认沙箱下都会失败在启动阶段
  （分别卡在 config bundling 的 esbuild 与 Vite 的 esbuild 服务）。
  - 单独验证过：`execSync('cmd /c echo hi')` → `EPERM`；`spawn(..., {stdio:'inherit'})` → 正常。
  - **结论：是我方环境限制，不是项目缺陷。**
  - 沙箱内的测试跑法：`npx vitest run --configLoader native --config <临时配置>`（临时配置含 `pool: 'threads'` +
    `singleThread`，验证完已删除）。**正式验证仍请用 `npx vitest run`。**
- 本次用了 `danger-full-access` 启动 dev（用户随后把策略改为 danger-full-access）。**不是代码问题**。
- 本地 LLM 引擎 `127.0.0.1:5000` 在实测时**未运行**——这正是 v1.25.3 要修的静默失败场景的真实现场。

---

## 五、本次修了什么（v1.25.3）与剩余 backlog

### 已修：跑团失败态静默（详见 CHANGELOG `[v1.25.3]`）

真实会话取证：`gc-1793972538959-1bpoxa.json` 3 轮只有 3 条「本轮裁决暂缺，申报已保留。」，
而 `ai-handler_20261106.log` 显示 9 次请求全部 `fetch failed`。

1. `runRoleTurn` 的 `catch {}` → 增加 `console.warn` 与 `absentReason`；
2. 降级文案按「本轮是否真有申报」分叉，不再谎称「申报已保留」；
3. 缺席角色以本人身份留公开占位 + 逐条 `degraded` 审计事件。

### 剩余 backlog（按建议优先级，**均未开始**）

| 优先级 | 事项 | 依据 |
|---|---|---|
| P0 | **提交积压**：26 个版本的改动从未提交，先备份再分批提交 | §二 |
| P1 | 法官 `max_tokens=131072`（日志实测），多数本地模型不认这个值，可能被静默截断或直接 400 | `ai-handler` 入参 |
| P1 | 法官/system 提示词里混入**与本次跑团无关的世界书条目**（「精灵球…宝可梦」），说明世界书命中过宽 | 同日志 L109 |
| P2 | 角色提示词把「设定」在 system 与 user 各写一遍，属冗余 token | 同日志 L1-L17 |
| P2 | 跑团链路仍无渲染层日志文件，排障只能读主进程 `ai-handler` | 本次定位过程 |
| P2 | 5 份报告第 6 章「借鉴点」中的我方文件行号部分因 v1.24 重构失效 | `REPORTS/00-INDEX.md` §6（已更正路径） |

---

## 六、本次对交接文档的更正

- `.dsh/HANDOVER.md` §1 的「当前版本 1.20.1」→ 实测 `package.json` 为 1.25.2（本次升 1.25.3），已更正。
- `sillytavern-source/REPORTS/00-INDEX.md` §6 的落点
  `GroupChatMode/trpg/trpgInfoBroker.ts` 等 3 个文件**已不存在**（v1.24.0 删除旧引擎），
  正确落点为 `ChatModeCore/domain/{infoBroker,judgeProtocol,effectValidator}.ts` 与 `runtime/trpgRoundExecutor.ts`，已更正。
