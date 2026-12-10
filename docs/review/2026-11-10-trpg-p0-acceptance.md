# [2026-11-10] 跑团 4×P0 + P1 修复 · 独立技术验收

> 验收人：技术总监（独立审查，不看开发者说法，只认代码 + 可复现输出）
> 工作区：`G:\AI\creative-cafe`　只读验收：未改任何业务代码/数据/提示词，未重启 Electron，未 git commit。
> 取证时序：2026-11-10 03:02–03:12（Asia/Shanghai）

## 〇、结论

**可交付（附 3 项待确认 / 2 项未验证）**。
9 个验收项中 9 项 PASS；无「改测试过关」证据；无新增 tsc 错误；测试口径与工程师自报完全一致。
唯一需要产品裁决的行为变更：申报改为 `private` 后，**默认关闭「上帝视角」的时间线不再显示角色申报**（详见 §4-R1）。

## 一、必须自己跑的两条基线（实测）

| 项目 | 工程师自报 | 我的实测 | 判定 |
|---|---|---|---|
| `npx vitest run …/ChatModeCore …/GroupChatMode …/services/groupChat` | 46 files / 625 tests | **46 files / 625 tests passed**（exit 0，3.51s） | ✅ 一致 |
| `npx tsc --noEmit` | 498 | **498**（exit 2 = 有错即基线），改动文件命中 **0** | ✅ 持平 |

日志：`tmp/verify-vitest.log`（尾部 `Test Files 46 passed (46) / Tests 625 passed (625)`）、`tmp/verify-tsc.log`。

**基线口径交叉核对**（防止测试被删）：
- 更宽口径 `Creative + groupChat + ipc` 实测 **50 文件 / 663 用例**；`CHANGELOG.md:51`（v1.29.1）记录同口径 **46 文件 / 605 用例**。
- 差值 +4 文件 = 本轮新增的 4 个测试文件（`trpgRoundExecutorFixes` 17 + `settlementCheck` 15 + `roleOutputGate` 7 + `leakAuditorSharedTerms` 6 = **45 用例**）；其余 **+13 用例**来自既有测试文件的**追加**。
- `git status`：三个目标目录整体未跟踪（`??`），**无任何测试文件删除记录**（唯一删除的跟踪文件是无关的 `WorldBookCharacter/WorldBookRelationPanel.tsx`）。
- 目录内 `it.skip/only/todo` 命中 **0**。

## 二、逐项验收

### P0-01 申报可见性 —— PASS

证据（代码）：
- `domain/modeProfile.ts:648-657` `resolveTrpgVisibility`：`isDeclaration` 时 `public` 配置→`'public'`，否则→**`'private'`**（`[2026-11-10]` 注释说明为何不用 `'judge'`）。
- `runtime/trpgRoundExecutor.ts:1502-1518` 申报与**缺席占位共用同一 `visibility` 变量**（同档）。
- `domain/infoBroker.ts:163-186` `isVisibleToRole`：`judge`→全不可见；`authorId===roleId`→可见；`private`→他人不可见。
- `domain/infoBroker.ts:243-294` `buildJudgeView`：`allMessages: messages`（**不过滤**），`roles[].declarations` 按 `authorId+kind==='declare'` 取，**不看 visibility**。
- `domain/judgeProtocol.ts:770-784`：裁决按 `options.rulingVisibility?.[roleId] ?? 'public'`，`directed` 时带 `visibleTo:[roleId]`。
- `runtime/trpgRoundExecutor.ts` `resolveRulingVisibility`：申报非 public 的角色 → 裁决 `directed`；`publish` 与 `onJudgePreview` **两处同口径**（:956 / :1019）。

证据（我自己的运行时探针，真实会话数据 `gc-1794248543615-wa0mam.json`，把第 3 轮 declare 置 private 后跑真实 `InfoBroker`）：

```
[A] 自己的申报条数: 3 | A 看得到 B 的申报: false
[B] 自己的申报条数: 3 | B 看得到 A 的申报: false
[Judge] 第3轮申报: ["保罗:…","克莱尔:…"]
[directed ruling] A(本人)看到: true | B(伴侣)看到: false
[public] A 看得到 B 的申报: true
```
（`tmp/probe-views.mjs`；`resolveCanReceiveDirected` 缺省 `true`，故 directed 裁决本人可见——这是**
关键**：若默认 false，本人也看不到自己的裁决。）

测试：`trpgRoundExecutorFixes.test.ts:110/130/143/169`（private / public / 双向视图 / 裁决 directed）；
`modeProfile.test.ts:241-276`（默认 private、public 配置仍 public）。

### P0-02 状态定义 / 空 stateDefs / droppedAllEffects —— PASS

- **中文 key 保留**：`GroupChatSetupGeneratorService.ts:34` `STATE_KEY_INVALID_CHARS = /[^\p{L}\p{N}_-]/gu`（`\p{L}` 含汉字）；`:170-215` 每条丢弃都 `addLog(..., 'warn')`（非对象 / key-labe 空 / key 重复 三类）。
  测试 `GroupChatSetupGeneratorService.test.ts:252-280` 断言 `['健康状态','家庭地位']`、`['怀孕概率']` 原样保留。
- **全空 stateDefs 向导可见**：`GroupChatNewSessionWizard.tsx:399-407`，`mode==='trpg' && roles.every(stateDefs.length===0)` → `Typography.Text type="warning"` 明确写「状态结算会被全部丢弃」。
- **跳过无意义 L1 重试 + 审计**：`trpgRoundExecutor.ts:857-884` `repairImpossible = onlyEffectKeyRejections && !hasSettleableStateKeys(session)` → `emitAudit('degraded', …已跳过 L1 修复重试…)` + `console.warn`，**不进重试分支**。
- **droppedAllEffects 进 degradedLevel**：`effectValidator.ts:526-528` `degradedLevel = droppedAllEffects || rejected.length>0 ? 'partial' : 'none'`；`:543` 同时交回 `effectsStats`；`trpgRoundExecutor.ts:941-949` 发布阶段发 `degraded` 审计。
- 测试：`effectValidator.test.ts:713-765`（partial + true / 合法 key 时 false / 模型没给 effects 时不误报）。

### P0-03 结算表算术自检 —— PASS

- 我用真实数据直跑真实函数（非测试替身）：

```
issues: [{ path:'settlement.rows[2].change',
           reason:'结算表「当前资金」本轮变化 180 与说明里的金额合计 210 不一致' }]
正确表格 440/+210 → issues: []
5/5、日期行、无符号说明（两人工作各得100）→ 不误报
```
（`tmp/probe-gate.mjs`；上一轮 = 真实 #17「230 / +30」，本轮 = 真实 #29「410 / +180」，note `200-15/+75/-50` → 210）

- 实现要点：`settlementCheck.ts:97-113` note 求和要求「≥2 个数字且至少一个显式正负号」，`COMPOSITE_VALUE=/[/／%％]/` 跳过 `5/5`、`50%`；`:120-140` 上一轮表格解析失败返回空 Map（**只跳过跨轮，不误报**）。
- **二次修复失败不静默**：`trpgRoundExecutor.ts:929-940` `settlementIssues` 仍在 → `emitAudit('degraded', '结算表数值不一致（已保留原文）…')` + `console.warn`，**`raw` 保留模型原文、不改写、不丢表**。
- **单一基准**：`:770` `previousSettlementText` 只取一次，同时用于提示词回灌（`:790`）与算术自检（`:850/:911`），避免两处解析不同消息。
- 测试：`trpgRoundExecutorFixes.test.ts:448-497` 断言 `requests.length===2`、修复提示词含 `settlement.rows[1].change`、`judge.raw` 仍含 `410/+180`、审计命中；`:498-537` 正确表不重试；`:538-568` 复合值不误报。

### P0-04 私密裁决 / 泄漏治理 —— PASS

- **裁决走 directed + visibleTo**：见 P0-01 的 `judgeProtocol.ts:770-784` 与探针（伴侣 false）。
- **只审 narration/speak**：`trpgRoundExecutor.ts:243` `LEAK_AUDITED_KINDS = new Set(['narration','speak'])`，`:1720` 过滤 `visibility==='public' && LEAK_AUDITED_KINDS.has(kind)` —— `ruling/brief/settlement` **不再进审计**（这正是 #16 / #26 误伤的根因）。
- **命中改公开占位、不整条消失**：`:1735-1747` 保留消息位，`content = LEAK_PLACEHOLDER（该段公开信息涉及隐秘行动，已隐藏）`，`audit.leakSuspected=true`；**仍发 `leak_suspected` 审计事件**（`:1726-1733`）。
- **共享词豁免**：`leakAuditor.ts:36-70` `DEFAULT_SHARED_TERMS`（随机事件/隐秘判定/行动点/当前资金/好感度…），`:281-289` 先从秘密里剥掉共享词再比对——注意方向正确：**剥秘密侧的通用词**，不是剥候选。
- 测试：`trpgRoundExecutorFixes.test.ts:330-364`（#16 brief / #26 ruling 不被降级、正文保留）、`:365-389`（共享词不误判 narration）、`:390-419`（真泄漏 → 占位 + `leakSuspected` + `leak_suspected` 事件）；`leakAuditorSharedTerms.test.ts:15-38` 复刻两条真实误伤文本。

### P1-06 roleOutputGate —— PASS

- 我用真实 `declare` 直跑：
  - #18（结算段在前、行动申报在后）：`removed:["**【当前状态结算】**"]`，1067→915 字，**`【保罗的行动申报】` 与「行动：卖淫（1行动点）」全部保留**。
  - #19（行动申报在前、结算段在尾）：结算段整段剥离，行动申报保留。
  - 正常叙事「…帮我结算一下。」→ `removed: []`，**原文一字未改**。
- 实现：`roleOutputGate.ts:19-28` 只认 `【…】` 小节标题（`SECTION_HEADER`），结算标题族仅 `状?态|结算`；`:60-74` 遇其他小节即恢复保留 → **不按关键字删行**，故不会误删叙事。
- 测试：`roleOutputGate.test.ts` 7 条 + `trpgRoundExecutorFixes.test.ts:217-315`（真实结构 / 结尾整段 / 不误伤 / 整条只剩结算表→视为无有效申报）。

### P1-08 调用计数只计一次 —— PASS

- `sessionOrchestrator.ts:749-754` `recordLlmCall` **只累加 `pendingLlmCalls/pendingLlmTokens`，不写 session.runtime**；`:761-776` `correctRuntimeCounters` 发布后**一次性写回** `callsBefore + pending`；`:935-936` `resetRoundScratch` 每轮归零。
- **法官重试计入**：`trpgRoundExecutor.ts:809` `recordLlmCall(tokens, outcome.value.llmCalls ?? 1)`，`runJudgeTurn` 返回真实 `llmCalls`（`:972`），L1 重试分支 `llmCalls += 1`（`:905`）。
- **trpg publish 不再自增**：`trpgRoundExecutor.test.ts:348-351` 断言 `next.runtime.totalLlmCalls === session.runtime.totalLlmCalls`。
- **3 轮 10 次有断言**：`sessionOrchestrator.test.ts:736-737` → **9**（3×(2 角色+1 法官)）；`:759-795` → **10**（第 3 轮法官重试 2 次 = 6+4），并显式注释「不是 18」。

### P1-10 / P1-11 / P1-12 —— PASS

- **P1-10 空白名单不重试**：见 P0-02 `repairImpossible`；测试 `trpgRoundExecutorFixes.test.ts:569-617`（`llmCalls===1` 且审计）。
- **P1-11 stopReason 只在 burst 暂停写**：`sessionOrchestrator.ts:542-551` 仅「撞单次连跑上限」分支写 `burst_limit:${maxRoundsPerBurst}`；`start/step/run/pause/resume` 全部先清空（:370/:392/:403/:425/:437）。
  测试 `sessionOrchestrator.test.ts:799-841`：burst→`paused + burst_limit:1`；**ENDED 时 `stopReason` undefined**；user interrupt 清空。
- **P1-12 席位 params 透传**：`trpgRoundExecutor.ts:194-220` `buildSeatParams` 从 `cast[].params` 取 12 个数值键；`:648-654` 角色请求、`:832-835`/`:903` 法官请求（含 L1 重试）都带 `params`。
  测试 `trpgRoundExecutorFixes.test.ts:619-660`。

### 8. 测试是否被弱化 —— PASS（附口径限制）

- 4 个新增文件我逐条读过（`trpgRoundExecutorFixes` 全 17 条、`settlementCheck` 全 15 条、`leakAuditorSharedTerms`、`roleOutputGate`+`settlementCheck` 直跑复现）：**都走真实执行器 / 真实 InfoBroker / 真实审计函数**，断言是精确值（`toBe('private')`、`toEqual(['甲的私密行动。'])`、`toHaveLength(1)`、`toBe(10)`），**不是** `toBeTruthy()` 之类放水写法。
- 5 个既有测试文件的改动全部带 `[2026-11-10]` 标记，形态是**追加用例 + 按新契约更新期望**（例：`trpgRoundExecutor.test.ts:410/435/466/520` 把硬编码 `public` 改为「跟随配置」；`modeProfile.test.ts:241` 默认值 public→private）。这属于 P0-01 契约变更的必然同步，**不是为过测试而放宽**。
- **口径限制（必须写明）**：这三个目录整体**未纳入 git**（`??`），无法与基线逐字 diff，因此「某条旧断言是否被删除」只能靠「无 skip + 文件数/用例数只增不减 + 阅读改动点」间接判定，**不是逐字比对**。若需要 100% 证明，需先提交基线再 review diff。

### 9. 提示词治理 —— PASS（需记录，不阻断）

- 本轮**未发现**对静态提示词措辞的改写；发现 1 处**代码生成块**新增：
  `judgeProtocol.ts:368-373` —— `hasSettleableKey===false` 时注入「硬性上限 **第 9 条**：本局没有配置任何可结算状态 key…effects 必须输出空数组」，属条件生成条款，已在源码用 `[2026-11-10]` 注释标注来源（代码判定）。
- 既有待签事项仍在：`judgeProtocol.ts:308/341` 申报块「不可信数据」横幅注释写着「**建议文案，待提示词工程师签署**」（v1.29.1 遗留，`CHANGELOG.md` 同标注）。
- 需提示词 Owner 补签：**第 9 条 + 上述横幅**。未签不改判为阻断（措辞由代码闸门 `effectValidator` 兜底，且第 9 条只是把「白名单为空」的事实告诉模型）。

## 三、未验证项（明确列出，不得当作已完成）

1. **UI 渲染层**：向导空 stateDefs 警告条、`TrpgScenarioPanel` 的「申报公开」开关、时间线「仅法官」徽标——**未在真实 Electron 里看过**（本次验收禁止重启 Electron）。代码与单测可证逻辑，**渲染效果未验证**。
2. **真实本地模型端到端 3 轮**：未跑（P0-03 的修复价值依赖真实模型再犯同类算术错误）。
3. **提示词 Owner 签署**：第 9 条与「不可信数据」横幅未签。

## 四、回归与风险（按严重度）

**R1（P1，需产品裁决）**：申报默认 `private` 后，**用户时间线默认看不到角色申报**。
`workspaceController.ts:482` `let godMode = false;` → `buildUserView(session, false)`（`infoBroker.ts:305-318`）只保留 `public` 或 `authorId==='user'`；而申报现在是 `private` → 被过滤。改动前申报是硬编码 `public`，时间线可见。
缓解：`buildDeclarations`（`workspaceController.ts:284-308`）**不过滤 visibility**，法官控制台（`JudgeConsole.tsx:279-282`）仍能看到全部申报；用户也可手动打开「上帝视角」（`TimelineView.tsx:299`）。
风险点：这与本项目既有教训「整条消失=用户不知道少了什么」同型。建议产品明确「私密申报是否默认在时间线显示」，并补一条 user-view 断言（当前无任何测试覆盖此行为）。

**R2（P3，清理项）**：`trpgRoundExecutor.ts:1598`（非跑团 publish 分支）仍自增 `totalLlmCalls`，被编排层 `correctRuntimeCounters` 覆盖 → **双写但结果正确**。trpg 分支已去掉自增，此处属遗留，建议下轮删掉以免日后误读。

**R3（P3）**：`auditAndDegrade` 里 `visibility==='private'` 的 secret 采集分支实际不可达（该函数只收到法官消息，法官从不产 private）。无害死分支，记录备查。

## 五、证据清单（可复现）

| 证据 | 路径/命令 |
|---|---|
| 跑团三目录测试 | `npx vitest run src/renderer/components/Creative/ChatModeCore src/renderer/components/Creative/GroupChatMode src/main/services/groupChat` → `tmp/verify-vitest.log` |
| 宽口径交叉核对 | `npx vitest run src/renderer/components/Creative src/main/services/groupChat src/main/ipc` → `tmp/verify-vitest-wide.log`（50 files / 663 tests） |
| 类型检查 | `npx tsc --noEmit` → `tmp/verify-tsc.log`（498，改动文件 0 命中） |
| 4 个新测试单跑 | 4 files / 45 tests passed |
| 真实数据直跑闸门 + 结算自检 | `node --experimental-strip-types tmp/probe-gate.mjs` |
| 真实数据直跑 RoleView/JudgeView | `node --experimental-strip-types tmp/probe-views.mjs` |
| 原始会话 | `appData/data/groupchats/gc-1794248543615-wa0mam.json`（#7/#17/#29 结算、#16 brief、#26 ruling、#18/#19 申报、#22/#23 directed） |
| 主进程调用日志 | `logs/ai-handler/ai-handler_20261110.log`（未逐条复算：工程师修复后未产生新的真实模型轮次） |
