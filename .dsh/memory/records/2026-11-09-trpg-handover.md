# [2026-11-09] 跑团模块接手 + 失败态静默修复（v1.25.3）

## 接手核对（全部实测，非推断）

| 断言 | 实测结果 | 依据 |
|---|---|---|
| 5 个参考项目仓库存在且完整 | ✅ | `git -C sillytavern-source/<repo> log --oneline -1` + `rev-list --count` |
| 6 份分析报告存在 | ✅ | `REPORTS/` 下 00-INDEX + 5 份，共 732 KB |
| 分析进入开发 | ✅ | `redesign-trpg-optimal-architecture/spec.md` 69 处「设计依据」引用 |
| 跑团任务完成度 | ✅ tasks 251 行全勾选 | `tasks.md` |
| 交接文档准确性 | ⚠️ 部分失效 | HANDOVER 版本写 1.20.1（实际 1.25.2）；索引落点文件已被删 |

## 真实会话取证（本次修复的触发点）

`appData/data/groupchats/gc-1793972538959-1bpoxa.json`（「债务游戏：狗头人夫妻的生存挣扎」）

- `createdAt` 21:42:18 → `updatedAt` 22:10:33，共 1695 秒；
- 3 轮、3 条消息，全部是 `judge` 的「本轮裁决暂缺，申报已保留。」；
- `runtime.totalLlmCalls=3`、`totalTokens=0`；
- 主进程日志 `logs/ai-handler/ai-handler_20261106.log`：9 次请求（2 角色 × 3 轮 + 3 次法官）全部 `fetch failed`；
- 法官请求的 user 段是「（本轮无申报）」——角色申报早已失败，但渲染层**零日志**。

## 根因

1. `TrpgRoundExecutor.runRoleTurn()` 末尾 `catch {}` 无日志无原因返回 `absent`；
2. `publish()` 降级分支**无条件**写「申报已保留」，与本轮实际无申报矛盾。

## 修复

- `RoleTurnResult` 新增可选 `absentReason`（`aborted`/`empty`/异常 message），仅透传不参与状态判断；
- `runRoleTurn` 三处失败路径都带原因，异常路径 `console.warn('[ChatMode][role] 申报调用失败…')`；
- `buildRoleDeclarationMessages({ absentNotice: true })`：缺席角色以本人身份写 `kind:'narration'`、`visibility:'public'`、
  `phase:'declaration'` 的「（本轮未能形成申报，已跳过）」，并逐条发 `degraded` 审计事件；
- 新增 `MISSING_RULING_NO_DECLARATION`，`publish` 按 `hasDeclarations` 分叉文案；
- 法官视图的申报条目附带「（缺席：原因）」。

## 验证证据

- 单测：`40 files / 513 tests passed`（基线 508 + 新增 5）；
- `tsc --noEmit` = 498（=基线），两个改动文件零命中；
- CDP（真实 Electron 渲染进程，Vite transform 的真实模块，fake LLM 抛 `fetch failed`）：
  `absentPlaceholders/absentAuthorsAreRoles/absentPublic/noFalseClaim/auditHasReasons` 全 true，
  发布结果 = 2 条角色缺席占位 + 1 条「本轮未产生有效裁决…」；
- dev 重启复核：5174 监听、Electron 4 进程、`设置加载成功`、`[group-chat] handler 已注册`。

## 未验证

- 未用真实本地模型跑完整 3 轮（本地 `127.0.0.1:5000` 当时未启动）。

---

# 附录：[2026-11-09] v1.26.0 法官=旁白角色

## 用户需求

截图「残酷的债权人 · 法官 · 待机」+ 原话：「法官是旁白角色，仅负责每轮播报或和统计，不参与跑团剧情。」

## 改前取证（重要：先证伪了自己的假设）

| 假设 | 实测 | 结论 |
|---|---|---|
| 法官会替角色「补申报」 | 裁决契约无 `roleSpeeches`；`routeReport` 只处理 narration/directed/hidden/rulings | ❌ 不成立 |
| 法官会裁决「缺席角色」 | `effectValidator` 按 role 存在性校验，缺席角色不在名单内 | ❌ 不成立 |
| 角色栏把法官画成玩家 | `buildCastSeats` 对法官仍走玩家 status 枚举（idle/pending/declared），缺省「待机」 | ✅ 成立（用户截图现象） |
| 法官提示词缺叙事边界 | 原身份段只有「不得替玩家角色行动或发言」，无「不替角色决定/不推动剧情」 | ✅ 成立 |

## 改动

1. `CastRail.tsx`：新增 `CastJudgeStatus = 'standby'|'reporting'|'observed'`、`getJudgeStatusLabel()`、
   `JUDGE_ROLE_TOOLTIP`；法官不显示角色状态条、常驻职责 Tooltip；玩家语义保持不变。
2. `workspaceController.ts`：纯函数 `resolveJudgeStatus(messages, roundIndex, state)`；
   `judgeStatus` 仅注入法官席位；`selectRole()` 拒绝对法官切换选中。
3. `judgeProtocol.ts`：身份段改为「旁白播报与结算统计」+【你的职责】三件事 +【你的边界】不参与剧情；
   `hard_limits` 第 5 条与反例补 narration 不得替角色发言。

## 验证

- 单测 **40 文件 / 519 用例全绿**（新增 6：法官职责状态 3、文案/Tooltip 3；提示词边界断言并入既有用例）；
- `tsc --noEmit` 498 = 基线；
- CDP（真实 Electron 渲染进程）：`getJudgeStatusLabel` → `["旁白 · 只播报结算","结算播报中","本轮已播报"]`，
  玩家仍为 `["待机","等待中","已申报"]`；`judge_identity` 含三处边界文案，`hard_limits` 含叙事护栏。

## 踩坑记录

- PowerShell 管道会把中文 UTF-8 传成乱码 → `-like '*中文*'` 假阴性，**必须用 node 自取 http 校验**。
- CDP `Runtime.evaluate` 无超时会永久挂起（页面处于 chrome-error 时）。
- `edit` 在本项目再次误删相邻行（judgeProtocol.test.ts 残留 3 行），靠「总用例数从 519 掉到 498」发现。

---

# 附录二：[2026-11-09] v1.27.0 提示词污染治理 + 状态系统生效

## 用户取证数据

会话 `appData/data/groupchats/gc-1794211333552-js9p2j.json`（「债务游戏」，3 轮 / 33 条消息，16:02→16:30）
+ `logs/ai-handler/ai-handler_20261109.log`（9 次请求）。

| 现象 | 证据 |
|---|---|
| 法官提示词被灌入无关世界书 | 请求 #3 system = 11220 字符，含精灵球 / PRO 模组 / 神界原罪2 / 穿越者面板；`prompt_tokens=8326` |
| 角色请求混入无关条目 | 请求 #4/#5 的 user 段含「地卜学派」「死灵学派」→ 第 3 轮剧情凭空出现禁忌魔法 |
| 冲突规则只进法官 | `100至300字` / `第三人称` / `长篇大论` / `保持简短` / `Do Anything Now` 全部只在法官请求（来自 `main_Role play instructions` 常驻条目） |
| 状态 key 缺失 | 法官 system 中 `health`/`family_status` 均为 false，`effects` 恒空 |
| 角色自造状态 | 正文出现 `**【当前状态】健康状态…怀孕概率：0%**` |
| 调用计数失真 | `runtime.totalLlmCalls=3`（本应 ≈9） |
| 角色越界 | 克莱尔第 2 轮代写保罗台词（「你说什么？！克莱尔，你疯了！」） |

## 修复与对照实测（用户引擎 127.0.0.1:5000）

| 指标 | 修复前 | 修复后 |
|---|---|---|
| 法官 system 长度 | 11220 | **2051** |
| 法官 prompt_tokens | 8326 | **2252** |
| 无关世界书命中 | 有 | **无** |
| effects 条数 | 0 | **2**（`family_status -1`、`health -1`） |
| 角色提示词含状态块 | 否 | **是** |

## 关键改动文件

- `adapters/loreAdapter.ts`：`hasBoundKnowledgeBase()`，空绑定直接返回且不检索
- `domain/infoBroker.ts`：`RoleSnapshot.stateFields`、`toStateFields()`、`stripOtherRoleSpeeches()`
- `domain/judgeProtocol.ts`：参与角色段列出「可结算状态」key/当前值/范围；硬上限口径改写
- `domain/modeProfile.ts`：`StateDefLike`、`resolveStateRange/Value/Stage`、`buildStateBlock()`、`buildCastStateValues()`；`RoleContextInput.stateValues`
- `runtime/trpgRoundExecutor.ts`：`readRoleStateValues()`、角色越界闸门接入、`stateValues` 透传
- `orchestrator/sessionOrchestrator.ts`：`recordLlmCall()`、`correctRuntimeCounters()`、`pendingLlmCalls`
- `components/CastRail.tsx` + `workspaceController.ts`：角色状态栏（值 + 值域 + 阶段名），删除旧 `toStateValues()`

## 验证

- 单测 **41 文件 / 535 用例全绿**（新增 `trpgPromptPurity.test.ts` 15 条）
- `tsc --noEmit` 498 = 基线
- CDP：越界闸门 `hits=1/stripped=true/keptOwn=true`；端到端 1 轮链路跑通（`llmCalls=3`、提示词无噪声、状态块已注入）
- **未完成**：引擎进程 PID 41748 进入 CloseWait，最后一次「真实引擎返回正文」未成功


