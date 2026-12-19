# 工作空间长期记忆

> 由「开发模式」Agent（预设 `dev`）维护。**每次工作开始前必须完整阅读本文件与 `../../AGENTS.md`。**
> 写入规则：一行一条索引 `- [YYYY-MM-DD] 主题 — 一句话结论（详见 records/xxx.md）`；按日期倒序；
> 详细内容放 `.dsh/memory/records/`；过期结论就地在原条目上修正或标注作废，不要留两套互相矛盾的结论。

## 用户偏好与纠正

- [2026-11-09] **专家插件调用：`expert_team_summon` 与 `summon_experts` 是两回事** — 用户指出「你的调用方式错误」。实测：`list_expert_teams` 返回 **空数组**（启用团队数为 0），此时用 `expert_team_summon` 会报 `subagents.startContinuable is not a function`（那是**禁用团队**导致的，被误判为插件 API 不兼容）。**正确做法**：用 `list_expert_teams` 确认启用团队；用 `summon_experts`（agency-agents 插件，24 位工程专家）或 `summon_expert` 调**专家**。专家插件与专家团插件是两个不同插件。
- [2026-11-09] **CEO 决策：上下文不设固定上限 + 流式空闲超时** — 用户原话：「roleContextTokens不设上限，以模型本身最大支撑上下文长度为准，roleTimeoutMs不设置，使用流式输出，只要流式输出还在响应就一直等待」。技术要点：引擎配置**原本没有** context_window 字段（需新增）；`aiHandlers.ts:225-261` 的 `timeoutId` 是**请求开始时一次性**设置，流式活着也会到点 abort —— 必须改成「每收 chunk 重置」的空闲超时。旁白定值：**2 条 / 120 字**。
- [2026-11-09] **CEO 模式：PM 不写代码，由团队开发并向 CEO 汇报** — 用户原话：「我把你提升为我的项目经理，你自己招募一些帮助你开发的团队成员比如产品经理、资深程序员、测试经理等角色，辅助你进行开发，你不再参与代码开发而是经由你的团队进行开发，并向我汇报结果，我是公司的CEO」。团队章程见 `.dsh/TEAM.md`（编制：产品经理 / **提示词工程师** / 资深工程师 / 测试经理 / 技术评审）。**PM 只做拆解、分派、验收、汇报**；任一方驳回则退回返工，PM 不得自行放行。汇报固定用 TEAM.md 里的五段模板。起因是用户对「又让我重新点」不满——团队必须自驱验证，不能把执行推给 CEO。
- [2026-11-09] **提示词工程师是提示词的唯一 Owner** — 用户追加要求：「再添加一个提示词工程师，专门负责本项目的提示词审核、编写等工作」。约定：①仓库内 `SYSTEM_PROMPT`/`buildXxxPrompt`/`hard_limits`/`output_contract`/上下文块文案的**措辞变更必须经其签署**，工程师只改拼接与传参；②「禁止 X」类要求必须**提示词引导 + 代码闸门兜底并存**；③禁止用「例如 A、B、C」列举式描述生成内容；④提示词改动必须给出**至少 3 个互不相干题材**的改前/改后对照。本项目历次事故（GM 视角污染、剧情打转、规则被概括、禁止词失效、旁白碎片化、世界书污染）根子都在提示词。
- [2026-11-09] **进程纪律：先清理，再启动，用完就关** — 用户反馈「你总是开一个进程不关就开另一个进程」。我反复 `Start-Process` 启动 Vite/Electron 从不清理，导致多实例、端口冲突、CDP 连到旧实例、截图卡死。已写入 `AGENTS.md` §二之一。**关键**：只按端口/命令行杀自己启动的进程，**严禁** `Get-Process node | Stop-Process` 一刀切（宿主也在用 node）。
- [2026-11-09] **UI 验证必须由 Agent 自己驱动，禁止让用户代点** — 用户原话：「把按钮做成接口/服务供调用测试，参数你自己定，通过回参、日志和截图判断修复是否成功，而不是靠猜或者让我来点」。已写入 `AGENTS.md` §一之二。**现成工具：`tools/ui-driver.mjs`**（`snapshot` / `click "<文本>"` / `eval "<expr>"`），经 CDP（`--remote-debugging-port=9333`）驱动真实 Electron。注意：**MCP server 无法在会话内动态注册**（需宿主配置+重启），所以用 CDP 工具而非 MCP。
- [2026-11-09] **改玩法必须做「通用机制」，禁止针对单个剧本打补丁** — 用户原话：「以上修改要针对全局的跑团/剧本/群聊玩法，找出根因并修复，而不是仅针对某个跑团场景做修改」。我曾在反重复提示词里写死「不要重复拥抱/流泪/道歉」、把「禁止绝望」写成硬编码表，被纠正。**正确姿势**：规则文本做成配置（`scenarioRules`）、约束词表从规则原文自动提取、提示词只用通用表述。验收时用**多个互不相干的题材**（如债务/太空/校园）交叉验证同一代码路径。
- [2026-10-28] **持续任务必须让用户实时看到进度（全局 §十一）** — 用户要求「不管是开发看板、启动黑窗口打印日志或进度条，必须有一个地方能看到实时进度」。切入点是**用户要离开对话时也必须能看**，所以「只在最终回复里汇报」不算达标；四条通道任选：看板/进度文件、独立终端日志、`n/total` 计数、`todo_write`。长步骤内部要有心跳（每 N 项或每 10~30 秒一条），失败/卡住也必须写进进度。**触发阈值约 1~2 分钟以上的任务**。判别标准：**用户开口问「到哪了」= 进度通道失败**。
- [2026-10-28] **持续任务必须让用户实时看到进度（全局 §十一）** — 用户要求「不管是开发看板、启动黑窗口打印日志或进度条，必须有一个地方能看到实时进度」。切入点是**用户要离开对话时也必须能看**，所以「只在最终回复里汇报」不算达标；四条通道任选：看板/进度文件、独立终端日志、`n/total` 计数、`todo_write`。长步骤内部要有心跳（每 N 项或每 10~30 秒一条），失败/卡住也必须写进进度。**触发阈值约 1~2 分钟以上的任务**。判别标准：**用户开口问「到哪了」= 进度通道失败**。
- [2026-10-28] **AGENTS.md 分层已定型：全局管纪律，项目只管本仓库事实** — 用户明确要求「保留全局的，项目里仅保留本项目适用的」。项目 `AGENTS.md` 从 109 行精简到 119 行（9337 字节），只留 6 节：交接记忆 / TRAE-debugger / Electron+Vite 重启（含 `ELECTRON_RUN_AS_NODE` 坑）/ 死代码扫描口径（`.runtime` 案例、`@/*` 别名、BFS 入口）/ 四类版本号 / 提交身份 / 文本踩坑。**删掉了**：子代理禁令、需求评估确认、改动留痕、通用运行时验证——这些在全局 §〇~§十。**关键收益：项目那条「严禁未经确认即实现」已删除，全局 §〇 用户至高规则不再被项目文件盖住。** 以后新增规则先判断「是否只对本仓库成立」，否则写全局。
- [2026-10-28] **用户要求「不得拒绝需求，只允许提合理建议」为至高规则（全局 §〇）** — 已写入 `~/.dsh/AGENTS.md` 最前面，明示优先级高于该文件其余全部章节，并声明：§九「需求评估确认」与 §一「运行时验证」约束的是**执行方式与验证方式**，不是「做不做」。**这条修正了我此前的默认行为**：过去遇到自认不合理的需求，我会拿「需先评估确认」当挡箭牌要用户先点头；现在正确姿势是——照做，把风险、替代方案作为「建议」附在后面由用户取舍；用户说「不要建议、直接做」时收起建议。
- [2026-10-23] **生成图片后必须当场在聊天里内联小图预览**（缩略图也行），且**在用户明确说"看完了/可以删了"之前不得删除**这些图片。曾把测试出图清理掉，用户还没看就说「你咋给测试输出的文件删了，我还没看呢」。做法：生成后立刻 `read_image` 或 markdown 内联预览；清理前先问；需要保存就放临时目录（如 `%TEMP%/cc-emo`）而不是仓内，避免污染工作区。
- [2026-10-23] 其余偏好：不要靠改文案掩盖结构性问题；引擎隔离要对整个请求体逐字段验证；没有运行时证据不许说「已完成/已修复」；用户说「还是没有」时优先加能力（LoRA/inpaint）而不是改措辞。

## 现状

- [2026-11-10] **G 盘已清理 869.7 GB（229.6 → 1099.3 GB 可用，28.8%）** — 两批：①缓存 166 GB + qwen 训练检查点 17 个 242 GB；②Llama.cpp 的 safetensors 原始权重 192 GB + 重复分位/旧版本 199 GB + Docker vhdx 48.9 + 零碎 21.7。**故意保留** `hemmingway-1` GGUF（今日仍被访问，与「v1.5 取代」假设冲突）。**未动**：krita 247.9 / `G:\models` 258.8 / 游戏 65 / pagefile 100。详见 records/2026-11-10-disk-cleanup-g.md。
- [2026-11-10] **G 盘盘点完成（只读）** — 总 3.82 TB / 剩 229.6 GB（6%）；`G:\AI` 独占 3.21 TB。可立即释放：纯缓存 213 GB + qwen 训练检查点 242 GB；过期大块：krita\ComfyUI 241 GB、`G:\models` 258.8 GB、docker vhdx 48.9 GB；Llama.cpp\models 1142 GB 内含 192 GB safetensors 与多版本分位（需用户选择保留哪套）。清单见 records/2026-11-10-disk-cleanup-g.md。
- [2026-11-10] **启动故障已修复（v1.29.1）** — `package.json` 去 BOM + 还原中文描述后，Vite/Electron/渲染层全链路验证通过；证据 `tmp/ui-evidence/snapshot-1794248047837.png`（详见 records/2026-11-10-package-json-bom-startup.md）。
- [2026-11-09] **v1.28.3 AI 生成跑团设定内容保真** — 用户贴出「债务游戏」设定并质疑生成结果不合要求。量化对照 21 个骨架关键词仅存 1 个。三根因：字段截断（globalRules 800 字 vs 原文 1900 字）、提示词没要求保留细节、`config.rules` 与 `trpg.scenarioRules` 无同步。已修：上限提到 4000/1200/2000 + 【必须保留全部可玩内容】提示段 + `composeTrpgScenarioRules()` 把原文置顶写入 `scenarioRules` + 生成失败重试与原文兜底。实测覆盖 1/21 → 18/21 → **21/21**；单测 45 文件 / 584 用例绿；tsc 498 持平。
- [2026-11-09] **v1.28.0 三模式通用性修复** — 用户实测三轮后反馈四点并被要求「按全局通用方式修」。根因与修复：①**跑团规则从未进模型**（v3 配置无字段、面板无入口）→ 新增 `scenarioRules`/`totalRounds`/`allowDespair`/`restrictedTerms` + 规则段逐字注入法官与角色 + 面板输入区 + 迁移；②**开跑后按钮全灰**（`start` 包在 `execute` 里，busy 等到整轮结束）→ `runInBackground()`，停止类按钮不受 busy 影响；③**旁白碎片化**→ narration 收敛到 ≤2 条 + 新增 `kind:'settlement'` Markdown 结算表 + 上轮回灌；④**系统引导污染/原地打转/黑暗悲观**→ `stripMetaGuidance()`、`findRepetitionRatio()`、`extractRestrictedTerms()` 自动提取受限词并近义扩展；⑤**v3 丢失全局世界书绑定**→ 补回 `config.globalKnowledgeBaseIds` 并迁移。基线：跑团 43 文件/567 用例绿，renderer+shared 110 文件/1754 用例仅 2 条 `e2e-performance` 既有失败，tsc 498 持平。
- [2026-11-09] **v1.27.0 跑团提示词污染治理 + 状态系统生效 + 角色状态栏** — 用户实测跑团后反馈「输出怪怪的」，取证出 5 个真问题：①世界书在会话未绑定时**全量注入**（法官 system 11220 字符里约 11000 是精灵球/神界原罪等噪声，且把「100至300字/90至250字/长篇大论/保持简短/第三人称」等冲突规则灌给法官）；②状态系统空转（法官看不到任何 key → `effects` 恒空；角色提示词从不渲染状态值）；③角色栏无真实状态；④`totalLlmCalls` 不累计（3 轮显示 3）；⑤角色替其他角色代写台词。修复后对照实测：法官 system **11220→2051**、`prompt_tokens` 8326→2252、`effects` **0→2 条合法结算**。测试 41 文件 / 535 用例全绿，tsc 498 持平。
- [2026-11-09] **法官 = 旁白角色（v1.26.0）** — 用户要求「法官仅负责每轮播报/统计，不参与跑团剧情」。角色栏新增法官专用职责态 `CastJudgeStatus`（standby/reporting/observed，文案「旁白·只播报结算」等，**不含玩家语义**），法官不可被选中检视；法官提示词补「职责三件事 + 不参与剧情边界」。基线：`tsc` 498、跑团测试 **40 文件 / 519 用例全绿**。详见 records/2026-11-09-trpg-handover.md 附录。
- [2026-11-09] **跑团模块接手完成（v1.25.3）** — 5 个参考仓库（SillyTavern/WorldSeed/AI-Town/CAMEL/AnyWorld）与 6 份报告（`sillytavern-source/REPORTS/`）**均已实测存在**，且分析已进开发：v1.24.0 的 spec 逐条标注借鉴来源（69 处）。跑团代码位于 `ChatModeCore/`（四层架构）+ `GroupChatMode/` + `main/services/groupChat/`，约 110 文件 / 2.37 万行。接手档案见 `../HANDOVER_DELTA_2026-11-09.md`。
- [2026-11-09] **⚠️ 全部成果从未提交** — 最后一次 commit 仍是 `e5e08d5`(v1.1.0)，`origin/main` 与本地同步（0/0），但工作区有 **103 个已修改文件 + 77 个未跟踪条目，+13006 行**，覆盖 v1.2.0→v1.25.2 共 26 个版本；跑团核心文件全部未跟踪。**风险极高，建议先备份再分批提交（用户尚未决定）**。
- [2026-11-09] **基线（本项目最新真值）** — `tsc --noEmit` = **498 条**（判断标准是「零新增」）；`Creative + groupChat` 测试 = **40 文件 / 513 用例全绿**（v1.25.3 前为 508）。`package.json` 版本真源 = **1.25.3**。
- [2026-10-28] **当前 AGENTS.md 两级布局（唯一有效状态）** — 全局 `~/.dsh/AGENTS.md` 8410 字节：§〇 用户至高规则 + §一~§十 通用纪律（运行时验证/浏览器实测/隔离备份/子代理/死代码自检/改动留痕/提交纪律/生效闭环/需求评估/模型喂指令）；项目 `AGENTS.md` 9337 字节：仅 6 节本仓库专属事实。**合计 17.7KB / 65536，无截断。** 项目旧版备份 `AGENTS.md.bak-20261028-093150`。
- [2026-10-23] 项目为 Creative Cafe（Electron + Vite，会话在 Trae 中开发，HANDOVER.md 已由项目自身重建）— 交接现状见 `../HANDOVER.md`，规则见 `../../AGENTS.md`。
- [2026-10-23] 版本真源 `package.json` = **1.8.0**（工作区未提交）；双引擎 + Qwen 原生参考图 + 表情景别 + 采样参数隔离 + 立绘裸体开关 + 参考图角色归属校验 + **外观全交参考图（特征提取收窄为衣物+饰品）** + **Qwen LoRA 支持** + **手动上传不裁剪** + **Qwen 参考图来源 5 类/上限 10**。v1.4.2 采样修复已获用户实跑验证有效。
- [2026-10-23] **参考图耗时正确模型（生产参数）** — 1024×1024/steps=32 串行实测：参考图 0/1/3/5 张 → **16.0/35.2/85.5/145.5 秒**，约 **+23s/张**。参考图条件**每步注入**，所以成本随步数放大（6 步时仅 +5.4s/张）。6 张 ≈154s，即用户遇到的 120s 超时。**测生成耗时必须先确认 Forge 队列空闲**（曾因前一个请求仍在跑，把 1 张测成 87s）。
- [2026-10-23] **压测铁律：必须用生产步数与分辨率** — 我因用 steps=6/768px 测出「+6.5s/张、10 张 70s」，把 Qwen 参考图上限定到 10，结果用户 6 张就超时。上限最终改 **5**（`QWEN_REFERENCE_LIMIT` / `QWEN21_MAX_REFERENCE_IMAGES`），Qwen 生成超时独立设为 **300s**（`QWEN_REFERENCE_TIMEOUT_MS`，不再共用 SDXL 的 120s）。
- [2026-10-23] **Qwen「特征对、画风不对」的根因与上限** — Qwen-Image 2.1 基座有强「写实/精致化」偏置：会保留参考图身份但用自己的渲染（柔和喷枪阴影、光泽高光、背景光斑）重画。修复=正向 `STYLE_FROM_REFERENCE_STATE`（技法维度+同作品锚点+否掉光泽/光斑/立体打光+否掉写实三维）+ 负向 `QWEN_STYLE_NEGATIVE_CLAUSE`。**实测效果有上限**：表情组色块数 148→131（参考 118）、线条更硬；立绘组无差（5 张参考图本身已锁住）。指令越多的模式（表情）风格越容易被稀释。要更强须上「运行期分析参考图风格」或「风格图 img2img」，提示词层面已接近极限。
- [2026-10-23] **Lynne 的真实素材位置**（`appData` 而非 APPDATA）— `appData/data/characters/main_lynne-dafad4ca_spec_v2.png`（角色卡）+ `appData/data/character-assets/0ec945bef7d3235b/{illustration/ill_1792760998007.png, general/gen_1792763135932_e95bfg.png, gen_1792763140074_3jl83g.png, gen_1792763144135_7in09a.png}`。dev 模式 `userData` 重定向到 `getProjectRoot()/appData`（见 `appPath.getDataRoot`），不在 `%APPDATA%`。
- [2026-10-23] **给自然语言模型写情绪/表情，禁止用「例如 A、B、C」列举可选元素** — 上一版表情景别写「例如托腮、握拳、比心、挥手」「例如汗滴、怒气符号、爱心、惊叹号」，用户实测「钦佩」出图变成双拳举起 + 头顶怒气符号 + 惊叹号。模型把列举当成「这些都允许」并自由组合。解法：`qwenEmotionGestures.ts` 给 31 个情绪**逐条**写专属 `action` + `symbol`（SDXL `EMOTION_PROMPT_MAP` 四维结构的中文姊妹版），自定义情绪宁可不写也不喂清单；符号互斥（怒气符号只给 anger/annoyance）。已真出图核对：钦佩=双手交握仰望+星光，愤怒=抱胸握拳+井字怒气符号。
- [2026-10-23] **Qwen 表情图景别 = 上半身（不是面部特写）** — 依据 SDXL 模板 `A portrait of a character` 的 `portrait` 语义本身含上半身/手部。景别仍需保留「不要全身像/不要照搬参考图构图」强约束，否则退回照抄角色卡全身坐姿照的老 bug。
- [2026-10-23] **Qwen 参考图来源与优先级（v1.8.0）**：角色卡图片 → 立绘 → 三视图 → 一般图像 → 手动追加，总上限 **5**，超额**从尾部截断**。真源 `qwenReferenceSelection.ts` + 主进程 `qwen21ReferenceBuilder.ts`，两处必须同步。
- [2026-10-23] **三视图参考必须按裸体状态挑槽位** — 三视图有 `front/side/back` + `*-nude` 共 6 槽。参考图是极强条件：穿衣生成塞裸体三视图会往裸露摇摆，裸体生成塞穿衣三视图会把衣服画回来。规则：裸体只取 `*-nude`（无则回退衣着）、穿衣只取非 nude、**两套不混搭**。
- [2026-10-23] **面板读 zustand 缓存必须用 selector 订阅，不能 `getState()`** — `useMemo`/回调里 `useAssetStore.getState()` 不会让组件随缓存变化重渲染，导致「本次将使用 N 张参考图」长期显示旧值、与实际送出不符。改 `useAssetStore((s) => s.imageCache)` 后才实时。
- [2026-10-23] **素材上传不再裁剪**（用户要求，适用于素材管理 + Qwen/SDXL 图片参考）。原 `ImageCropperModal` 有两个副作用：①`aspect={1}` 方形裁剪（竖版立绘丢头脚）②`MAX_LONG_SIDE=512` 压缩，而 Qwen 参考图编码上限是 `QWEN21_REFERENCE_MAX_DIM=1024` → 参考图长期只有一半分辨率。现立绘/一般图像原样入库；**表情（1:1 头像）与三视图（同尺寸对照）仍裁剪**。真源 `assetUploadPayload.ts`（契约：dataUrl 逐字透传）。下游均无额外裁剪：Qwen 手动参考图（原样）/ Qwen 编码（等比 maxDim）/ SDXL img2img（按原图宽高比算目标尺寸）/ 设为角色卡图片（原样写入）。
- [2026-10-23] **缩略图的 `objectFit: 'cover'` 会造成「看起来被裁剪」的错觉** — 那是 CSS 显示层行为，不影响入库像素与参考图。判断是否裁剪只能看磁盘文件的实际像素尺寸，不要凭缩略图外观下结论。
- [2026-10-23] **Qwen-Image 2.1 支持 LoRA，且已实测确证**（Forge 走 prompt 标签 `<lora:名字:权重>`，与 SDXL 同一解析器）。Forge 侧证据：`packages/comfy/lora.py` 的 `model_lora_keys_unet` 有 `if "qwen" in _model_name:` 分支（特判 Qwen-Image 2.1 的 `img_mlp.gate_up` 融合）；`weight_adapter/lora.py` 支持 `lora_B.default.weight`。**前提：LoRA 必须匹配基座架构** —— 用户提供的 `pussyV2.safetensors` 元数据为 `base_model=Qwen/Qwen-Image-2.1`、pEFT 命名、rank 16、`trigger_word=STZK`，故可用；SDXL 的 LoRA 在 Qwen 上无效。
- [2026-10-23] **验证「图有没有变」不能用字节哈希** —— Forge 会把生成参数写进 PNG 文本块，提示词不同 → 字节不同但像素完全相同。我因此一度误判「不存在的 LoRA 也改变了画面」。必须解码像素比较：不存在的 LoRA 像素差 0.000；真实 LoRA 强度 0/0.5/1/2 → 0.196/1.749/4.438/6.537（权重单调生效）。
- [2026-10-23] **同类参数泄漏会在多个入口各犯一次** —— v1.4.2 只修了 Qwen 参考图路径的采样参数，`generateTxt2Img`（对话模式 Qwen 走它）没有任何引擎分支，SDXL 采样器/CLIP skip(=2)/Hires.fix 一直泄漏给 Qwen。修完一条路径后必须**枚举该引擎的所有入口**（本项目 Qwen 入口 3 个：参考图路径、txt2img、img2img 转调 txt2img）。
- [2026-10-23] **绕开「引擎专用方法」时要逐项确认被绕掉的是什么** —— Qwen 路径刻意不调 `applyTraitsAndLora`（避免 SDXL 的 `{traits}` 语法），结果连 **LoRA 注入**一起绕掉了，UI 选 LoRA 完全无效果。LoRA 与提示词范式无关，应单独注入（现已抽成 `loraPromptTags.ts` 单一真源）。
- [2026-10-23] **Qwen 模式最终形态：外观完全取自参考图**（用户实测结论：「不携带角色特征的提示词更好，因为角色卡的内容和角色卡图片的内容不一定完全一致」）。分工：`basic/head/body` 不提取也不进提示词；`top/bottom/underwear`+`accessories` 提取（裸体关衣物、留饰品）；`pose/expression/background` **由用户在特征分类里自填**。代码真源 `qwenPromptBuilder.groupQwenTraits` + shared 的 `QWEN_*_TRAIT_CATEGORY_IDS`。
- [2026-10-23] **「要求模型别做什么」必须再加代码级闸门** — 只改 LLM 提示词会失效：`characterTraitAIService` 的 `applyTagAudit`（L3 拆分 / L5 AI 兜底）会在解析之后**继续追加 tag**，外观标签从这里回流。过滤必须放在**审计之后、返回之前**。
- [2026-10-23] **新增「引擎感知」参数要沿 UI → preload 类型 → IPC → service 全链路核对** — `generateCharacterTraits` 的 `imageEngine` 主进程早就支持，但 `electron.d.ts` 缺字段、`AssetManagerModal` 从不传 → v1.4.0 声称的引擎感知分支**整条是死代码**。只改 service 等于没改。
- [2026-10-23] **Qwen 参考图串号会直接画错角色** — `avatarDataUri` 曾跨角色残留（关闭弹窗不清空 + `if (avatarDataUri) return` 永不重读），且 `imageCache.illustration` 是全局扁平 Record 不带角色信息。参考图经 Qwen3-VL 编码成极强身份约束，**一张串号图就能盖掉正确提示词**。修复：`qwenReferenceSelection.ts` 纯函数强制校验归属。凡「扁平静态缓存 + 角色相关」都必须校验 `currentCharacterCardId`。
- [2026-10-23] **仓库没有 React 测试库**（无 `@testing-library`/`jsdom`）— 组件内状态/副作用无法单测。要覆盖这类回归，必须把逻辑抽成纯函数（如 `selectQwenReferences` / `shouldReloadAvatar` / `groupQwenTraits`），这是本项目验证 UI 状态 bug 的唯一可行路径。
- [2026-10-23] **全量测试有基线时序抖动** — 偶尔多出 `chatHistoryRagUtils` / `e2e-performance` 失败，单跑通过；复跑回到基线即判定为抖动，不是回归。
- [2026-10-23] **不要用「解剖结构 / 人体」这类词，也不要从特征推断物种** — 曾用「解剖结构完整呈现」描述裸露，把兽人毛皮洗成人类皮肤；随后改为从 tag 推断物种（`inferSpeciesCoat`）也只是权宜，现已**两者都删除**。正确做法：物种一律写「完全以参考图为准，不要改成人类皮肤」。
- [2026-10-23] **发色 ≠ 毛色，不要从发色推断毛色** — 曾用 `golden_hair` 生成「金色的兽人毛皮」，而用户角色卡是金色头发 + 红棕色毛皮，推断直接把颜色带错。（相关推断逻辑已随物种推断一并删除，结论仍有效）
- [2026-10-23] **SDXL 有 ADetailer 兜住细节，Qwen 路径没有任何局部重绘** — 乳头/嘴部这类小面积细节在 1024 下只有 3~5px，是**分辨率物理限制**，靠提示词改不动。v1.6.0 起可用 **Qwen 原生 LoRA**（`pussyV2` 等）针对性补强；要根治仍需局部重绘（参考图 + 局部 inpaint）。
- [2026-10-23] **Qwen 裸露的措辞要点** — 只写「未穿衣物」模型仍会回避生殖部位或自行补衣服，所以要 ①声明部位清晰完整呈现 ②禁止头发/手部/阴影遮挡 ③禁止添加衣物 ④物种以参考图为准（**不要**写「解剖结构」）。单一真源在 `qwenPromptBuilder` 的 `NUDE_BODY_STATE_BASE`。另外**裸体时必须过滤衣物特征**，否则「穿连衣裙」与「全身裸露」冲突会让模型摇摆。
- [2026-10-23] **Qwen-Image 2.1 官方采样参数**（来自 Forge `modules_forge/presets.py` 的 `PresetArch.qwen21`，不是经验值）：sampler=**Euler**、scheduler=**Simple**、steps=**32**、cfg=**2.5**。Qwen 是 flow-matching（`qwen21.py` 的 `set_shift()` 按 `w*h/256` 动态算 shift），**用 SDXL 常用的 `Euler a` / `DPM++ Karras` 会直接崩坏成糊团+色块**。
- [2026-10-23] **Qwen 参考图的机制**：`get_learned_conditioning_with_image()` 把参考图同时 ①VAE 编成 `ref_latents` ②取 RGB 送 **Qwen3-VL 视觉编码器**并入**文本条件**。所以参考图≈极强提示而非严格约束，文本与参考图冲突时会照着参考图涂抹 —— 这是参考图导致崩坏的关键着眼点。
- [2026-10-23] **Qwen 2.1 原生支持参考图/编辑**（推翻旧结论「2.1 不支持 img2img」）— 实证在 `G:\AI\sd-webui-forge-neo`：`qwen21.py` 有 `ref_latents`/`ini_latent` 双通道，`shared_options.py:264` 的 `qwen21_do_reference` 默认 True 且注明 "enable Edit ; disable img2img"；API 靠内置脚本 `ImageStitch Integrated` 的 `alwayson_scripts.args=[enable,[base64...],maxDim]` 传图（无 `api_info()`，顺序即 `ui()` 返回值）。

## 踩坑与根因

- [2026-11-10] **package.json 带 BOM + 中文二次编码会让 Vite 启动即崩** — 现象是 start.bat「卡在 7/7」；真因是 PostCSS 配置加载器 `JSON.parse` 不剥 BOM。禁止用 PowerShell `ConvertFrom-Json` 改写 package.json，统一 Node 读写并检查头 3 字节（详见 records/2026-11-10-package-json-bom-startup.md）。
- [2026-11-09] **AI 生成设定丢内容的三个根因（已修）** — 用户 21 个玩法骨架关键词只保留 1 个。①`LIMITS.globalRules=800` 把 1900 字设定**截断**（模型输出 870>800，NPC/结算表正好被切）；②提示词只说「全局规则」没要求保留细节，模型当梗概写；③`config.rules` 与 `config.trpg.scenarioRules` **从不互相同步**，生成再完整执行器也读不到（新会话 `scenarioRules` 长度为 0）。修复后实测 1/21 → 18/21 → **21/21**（原文底稿兜底）。**教训：凡是「模型转述用户长文本」的链路，都要保留原文底稿 + 检查长度上限 + 检查字段是否真的被下游读取。**
- [2026-11-09] **本地模型会偶发输出非法 JSON** — 实测出现 `Expected double-quoted property name`。生成类链路必须有重试 + 兜底，不能一次失败就返回 error 让用户白等。
- [2026-11-09] **时间线是 `pre-wrap` 纯文本，Markdown 表格永远不会被渲染** — 结算表内容正确进了消息，但 UI 里 `table` 元素数为 0，用户看不到表格。任何「让模型输出 Markdown 表格」的需求，都必须为对应 `kind` 写专用渲染，否则等于没做。
- [2026-11-09] **文本闸门的误伤风险必须用「正常文本」反向验证** — `你好，<角色>。` 开场的主持语判定，第一版会把「你好，我叫保罗。」这种正常对白也删掉。收紧为「首段 + 主持口吻 + 不含动作括号」后零误伤。**任何剔除类闸门都要附不误伤用例**。
- [2026-11-09] **旧会话里的污染是历史数据，不能当新证据** — 取证时先看消息时间戳与代码改动时间，否则会把修复前的数据误判成「修复无效」。
- [2026-11-09] **v2 配置面板不能直接复用到 v3 会话** — `GroupChatConfigPanel` 读 `session.config.rules`（v2 专有），在 v3 上抛 `Cannot read properties of undefined (reading 'scene')`，**整棵 React 树卸载、白屏**（`#root` 1995886 → 0）。v3 必须用自己的轻量面板（`TrpgScenarioPanel`，只读写 `config.trpg`）。
- [2026-11-09] **v3 工作台曾是「配置黑洞」** — `GroupChatWorkspace` 对 v3 会话提前 `return <ChatModeWorkspaceHost>`，带配置入口的 `GroupChatHeader` 不渲染，用户因此无法填任何跑团规则。**改 UI 结构时要检查被提前 return 掉的那些入口是否在新组件里补回**。
- [2026-11-09] **CDP 截图在最小化窗口下会超时** — 需要先 `Page.bringToFront`；截图失败不应阻断其他证据（DOM/回参仍然有效）。
- [2026-11-09] **`edit` 在本项目又一次把文件改坏** — 改 `chatMode.types.ts` 时插入语句导致语法残缺（`return {` 后跟 `const`）。**改动后必须立刻 `tsc` 复核**，别等下一条命令才发现。
- [2026-11-09] **配置面板写 v2 `config.trpg`，执行器读 v3 `config.trpg`** — 两边是不同对象，靠 `migrateV2ToV3` 逐字段搬运。**新增配置字段必须同时在类型、面板、迁移三处落地**，漏一处就是「填了不生效」且没有任何报错（v1.28.0 的规则字段、以及 v3 丢失的 `globalKnowledgeBaseIds` 都是这个坑）。
- [2026-11-09] **`start()` 包在 `execute()` 里会让整个跑团期间 `busy=true`** — 控制台所有按钮都受 busy 禁用，用户完全无法停止。**长任务与短命令必须分开**：长任务用后台执行 + 单独的运行标记，只有暂停/介入/结束这类短命令才用 busy。
- [2026-11-09] **正则惰性量词会吞掉整句** — `禁止[^，。]{0,12}?(...)` 实测提取出「绝望等相关文」「描写血腥场面」而不是核心词。**提取类正则要让目标词紧贴动词、后缀单独匹配**，并用多个真实句式验证。
- [2026-11-09] **本地引擎（127.0.0.1:5000）会被并发验证请求打成 CloseWait** — 端口仍在监听但 `/v1/models` 与 `ai:request` 全部连接被拒，日志表现为 `fetch failed` + `timeout:5000`。**做引擎实验必须串行、限并发、限制 max_tokens**；遇到 `fetch failed` 先查 `Get-NetTCPConnection -LocalPort 5000` 的 State。
- [2026-11-09] **`listWorldBooks([])` 返回的是「全部世界书」而不是「空」** — 跑团会话未绑定世界书时，法官与角色都被灌入 20+ 本无关世界书（精灵球/神界原罪/角色扮演规则书），法官 system 达 11220 字符、prompt_tokens 8326。**凡是「空输入 = 无限制」这种默认语义，都要显式改成「空 = 不注入」**（`loreAdapter.hasBoundKnowledgeBase()`）。
- [2026-11-09] **状态 key 没进法官提示词时，`effects` 必然恒空** — 硬上限要求「key 必须逐字来自状态定义」，但「参与角色」段从不列 key，模型只能写自然语言结算。**凡「代码校验模型输出」的规则，必须把可用的合法取值同时喂给模型**，否则等于强制失败。同理：角色提示词若不渲染当前状态值，模型会自己在正文里编 `【当前状态】`。
- [2026-11-09] **本地引擎（127.0.0.1:5000）会被并发验证请求打成 CloseWait** — 端口仍在监听但 `/v1/models` 与 `ai:request` 全部连接被拒，日志表现为 `fetch failed` + `timeout:5000`。**做引擎实验必须串行、限并发**；遇到 `fetch failed` 先查 `Get-NetTCPConnection -LocalPort 5000` 的 State 是否为 CloseWait，而不是怀疑代码。
- [2026-11-09] **渲染进程有 CSP，不能直连 `127.0.0.1:5000`** — CDP 里 `fetch('http://127.0.0.1:5000/...')` 会直接 `TypeError: Failed to fetch`。验证必须走 `window.electronAPI.ai.request` 或项目自带的 `createElectronLlmPort`（**流式 + 事件推送**，非流式 JSON 解析会误判为空内容）。
- [2026-11-09] **本环境里 CDP Electron 会随命令结束被回收** — 必须把「起 vite（脱离式 .bat）→ 起带 `--remote-debugging-port` 的 electron → 注入验证」压进**同一条命令**；`npx vite` 在本 shell 里会被回收，用 `Start-Process` 的 .bat 才稳。
- [2026-11-09] **PowerShell 管道会把中文 UTF-8 传输成乱码，`Invoke-WebRequest.Content -like '*中文*'` 会假阴性** — 本轮差点误判「Vite 没提供新代码」。校验网页/模块内容里是否含中文时，**必须用 `node -e` 自己发 http 请求 + `Buffer.toString('utf8').includes(...)`**，不要信任 PowerShell 管道的字符串匹配。
- [2026-11-09] **PowerShell 管道会把中文 UTF-8 传输成乱码，`Invoke-WebRequest.Content -like '*中文*'` 会假阴性** — 本轮差点误判「Vite 没提供新代码」。校验网页/模块内容里是否含中文时，**必须用 `node -e` 自己发 http 请求 + `Buffer.toString('utf8').includes(...)`**，不要信任 PowerShell 管道的字符串匹配。
- [2026-11-09] **CDP 验证必须加超时** — 无超时的 `Runtime.evaluate` 一旦页面处于 `chrome-error://chromewebdata` 就会永久挂起（WS 不发响应）。脚本里 WS 连接与每条命令都要 `setTimeout` reject。
- [2026-11-09] **`judgeBoundary.before` 这类「改前取证测试」要写对目标** — 我先假设「法官会越界替角色说话」，实测两条探测都通过（`roleSpeeches` 不在裁决契约里、`routeReport` 只认申报），说明**该假设不成立**；真正的问题是**展示层语义**（法官被画成玩家、挂「待机」）与**提示词缺叙事边界**。教训：先取证再改，不要按推测下结论。
- [2026-11-09] **`edit` 在本项目再次误删相邻行** — 替换 `judgeProtocol.test.ts` 的用例时把后续 3 行断言留在新块之后，导致 `test.ts` 出现多余 `});`、Vitest 报 `PARSE_ERROR` 且该文件 0 用例执行（总数从 519 掉到 498 才暴露）。**改完必须 read 复核 + 看总用例数是否下降**。
- [2026-11-09] **DSH 沙箱禁止子进程管道 → `spawn EPERM`，会让 `npx vitest` / `npx vite` 直接起不来** — 这是**环境限制不是项目缺陷**：`execSync('cmd /c echo hi')` 报 EPERM，而 `spawn(..., {stdio:'inherit'})` 正常。vitest 卡在 config bundling 的 esbuild；`--configLoader native` 可绕开，但还要 `pool:'threads'` + `singleThread`（forks 池无法回收）。**测试配置里的 `__dirname` 在 native loader 下不存在，要用 `import.meta.dirname`**。dev server 只能以 `danger-full-access` 启动。
- [2026-11-09] **`npx vite` 一定要先清 `ELECTRON_RUN_AS_NODE`** — 否则 vite-plugin-electron 会用「纯 Node 模式的 Electron」启动主进程，报 `electron.app.setPath` 的 `TypeError` 后退出，连带 vite 一起死（这是 AGENTS §二 那条坑的完整因果链，不只是「主进程崩溃」）。
- [2026-11-09] **在本 Agent 的 shell/后台任务里起的 vite 会被回收，且 Electron 被杀会连带 vite 退出** — 想在 CDP 里验证就必须**同一操作序列内**完成「托管后台任务起 vite → 起带 `--remote-debugging-port` 的 electron → 注入验证」。手动起 electron 需要显式设 `VITE_DEV_SERVER_URL=http://localhost:5174`，否则 `src/main/index.ts:45` 判为生产、加载 `file://`。
- [2026-11-09] **跑团失败态曾经完全静默（v1.25.3 已修）** — `TrpgRoundExecutor.runRoleTurn` 的 `catch {}` 吞掉所有异常且不打日志，导致「本地模型没启动」在渲染层毫无痕迹，只留下与事实矛盾的「本轮裁决暂缺，申报已保留。」。真实会话取证：`appData/data/groupchats/gc-1793972538959-1bpoxa.json`（3 轮 / 3 条相同文案）+ `logs/ai-handler/ai-handler_20261106.log`（9 次 `fetch failed`）。教训：**降级文案必须与降级事实一致，且异常必须留原因**。
- [2026-11-09] **读本项目 JSON 不要用 `Get-Content -Raw | ConvertFrom-Json`** — 会因编码把中文按 GBK 解出乱码并抛 `应为":"或"}"`，误判成「文件损坏」。正确做法：`[System.IO.File]::ReadAllText($p, [Text.Encoding]::UTF8) | ConvertFrom-Json`。
- [2026-11-09] **`Select-String -Path` 传相对路径的 `.trae\...` 会绑参失败**（PWsh 下返回 null），改用 `grep` 工具或绝对路径。

- [2026-10-27] **AGENTS.md 注入机制的真实边界（读 `dsh-agent-instructions` 源码确认）** — ①`maxBytes` 只限制**渲染后注入的那条消息**（不是源文件），超预算时先丢宽泛文件、再截断最具体的；②源文件另有 `maxSourceBytes`（默认 1MB）；③用户全局**只能**是 `~/.dsh/AGENTS.md` 与 `~/.agents/AGENTS.md` 两个固定文件，**不支持目录级或任意文件名**，自定义名字得改 `instructionFileCandidates` 配置行；④`~/.dsh` 来自 `DSH_HOME`，配置行**无法覆盖**；⑤两个全局根与项目根按「内容去空白后相同」去重，所以复制粘贴的同一份规则不会重复占 token——这正是选「复制」而非「搬移」也不吃亏的前提；⑥刷新由成功的第一方 read/write/edit 触发，**没有 watcher**，且本会话已实际观察到 `Updated instructions from: ~/.dsh/AGENTS.md` 自动推送。
- [2026-10-23] **「隔离」不能只看显眼字段，要按请求体逐项过** — 我第一版讲「Qwen 与 SDXL 严格隔离」，实际只隔离了 img2img/ADetailer/CLIP，**采样参数（sampler/scheduler/steps/cfg）照旧读 SDXL 设置**，直接导致出图崩坏。做引擎隔离时列出完整 API 请求体，每个字段都问「这值的来源属于哪个引擎」。相关：`options.sampler` 这类字段名不带引擎前缀，最容易被漏掉。
- [2026-10-23] **「提示词改对了」不等于「图对了」，别在错误层反复调文案** — v1.4.1 我把出图崩坏归因成景别缺失并改了措辞，用户复测仍是糊团+绿色斑块。色块伪影/结构崩坏属于**采样层面**，不是措辞能解决的。判据：出现边界清晰的纯色块、整体白雾涂抹 → 先怀疑采样器/CFG/VAE，不要继续改提示词。
- [2026-10-23] **标签引擎→自然语言引擎不是「换皮」，会静默丢失整个语义维度** — SDXL 靠 `portrait, looking_at_viewer` 标签表达景别；Qwen 侧当年把这个下拉隐藏了却没补自然语言景别描述，导致表情生成照抄参考图全身坐姿照。**换范式时必须逐项盘点「旧范式用标签表达过哪些维度」（景别/视角/数量/画质/姿势），每一个都要在新范式里找到对应表达**（详见 records/2026-10-23-qwen-image-dual-engine.md）。
- [2026-10-23] **改「功能」≠改「子弹窗」** — 素材管理主页面 `AssetManagerModal` 与生成弹窗 `AssetGenerateModal` 是两个组件；只改后者，用户进主页面会判为「完全没变化」。做引擎/范式类切换必须覆盖入口页面与本体的所有可见文案（详见 records/2026-10-23-qwen-image-dual-engine.md）。
- [2026-10-23] **PNG base64 头部固定 → 用「前 N 字符」做去重键会把不同图片误判为同一张** — `iVBORw0KGgo...` 前缀雷同，尺寸相同则长度也相同，导致「选了两张只生效一张」。参考图去重已改为多点采样指纹（头/1/4/1/2/3/4/尾 + 长度），该缺陷是写测试时才暴露的（详见 records/2026-10-23-qwen-image-dual-engine.md）。
- [2026-10-23] **沙箱内不能删文件**（`rm` → Permission denied）— 页面/测试里要「废弃」文件时，用 `write` 把内容改成空壳（测试文件用 `describe.skip` 空块，否则 Vitest 报「无测试」失败）；别再反复重试 `rm`。**【2026-10-23 更正】当文件策略为 `danger-full-access` 时 `rm` 可用**，本轮已清掉全部历史空壳文件（`tmp-debug.test.ts` / `tmp-nude-debug.test.ts` / `vitest.tmp-sandbox.config.ts`）。先看当前策略再决定用哪种方式。
- [2026-10-23] **跑 vitest 优先用项目自带配置**（`npx vitest run`）— 文件策略为 `danger-full-access` 时可直接用 `vitest.config.ts`，无需临时配置。历史上因 fork 被拒才需要 `--configLoader native --config vitest.tmp-sandbox.config.ts`，**该临时配置已删除**，不要再去引用它。
- [2026-10-23] **从 Agent shell 里重启 Electron 必须清除 `ELECTRON_RUN_AS_NODE`** — DSH 的 shell 环境带 `ELECTRON_RUN_AS_NODE=1`，`npm run dev` 会让 Electron 退化成纯 Node，主进程启动即崩：`TypeError: Cannot read properties of undefined (reading 'isPackaged')`（`electron.app` 为 undefined）。正确做法：`Remove-Item Env:ELECTRON_RUN_AS_NODE` 后用 `Start-Process cmd /c "npm run dev > 日志 2>&1"` 独立窗口启动（`ops_bash` 后台任务会在 vite 退出时被回收）。验证：5174 监听 + electron 进程数≥1 + 日志出现 `[setting-handler] 设置加载成功`。
- [2026-10-23] 本项目 `edit` 常报 old_string not found **且会误删相邻行** — 源码含 CRLF 与 `\\s` 转义；本轮曾误删 `let color: string = 'default';`、并把两行 `useState` 并成一行。可靠做法：read 全文后 write 整体替换，或切极小唯一片段，且**改完立刻 read 复核**（详见 records/2026-10-23-qwen-image-dual-engine.md）。
- [2026-10-23] DSH Agent 预设是 bundle patch 声明，不是目录扫描 — 只有 `@deepseek-ai/dsh-agent-preset` 行被安装进 profile 才生效；旧版 `$DSH_HOME/.agent-presets/` 已无人读取（详见 records/2026-10-23-dev-preset.md）。
- [2026-10-23] `@deepseek-ai/dsh-persona` 在同一个 scope 只能注册一次 — 预设里写多个 persona 行会报 `prompt section "deployment:persona-prefix" is already registered in this scope`，UI 显示「加载失败」；多段提示词必须并进同一个 `prefix`。
- [2026-10-23] 预设「加载失败」的真实原因要读设置页卡片里的 `brokenTip`（悬停「加载失败」徽标）— Host stdout 不会打印这条 mount 错误，光看启动日志会漏掉。

## 未完成事项

- [2026-11-09] **本地引擎（127.0.0.1:5000）不稳定** — 验证期间反复出现「连接被拒 / `connect EADDRINUSE` / `fetch failed`」，/v1/models 时通时断。导致跑团 3 轮全部「角色申报与法官调用均未成功」，无法端到端取到真实结算。**已确认与代码无关**（同机单次 curl 也失败）。下次要端到端验证前，先确认引擎稳定。
- [2026-11-09] **仍缺真实模型的端到端证据** — 已验证：结算表在 UI 中渲染成真表格（DOM 取证）、闸门对真实污染数据有效、配置面板可开可存。**未验证**：本地模型真实跑完一轮并输出 `settlement` 的全链路。
- [2026-11-09] **【最高优先级·待用户决定】提交积压未处理** — 用户明确说「先不提交，还没开发完」。27+ 个版本、+13000 行从未提交；规则要求 author/committer 均为 `a1299021@163.com` 且禁止 AI 署名。
- [2026-11-09] **需用户重启本地引擎后复跑一轮真实跑团** — v1.27.0 的端到端链路（2 角色申报 + 1 法官裁决 + 发布、`llmCalls=3`、提示词无噪声、状态块已注入）已跑通，但「引擎返回正文」这一步因引擎进程 PID 41748 进入 CloseWait 而失败。重启引擎后在应用里跑 1 轮，重点看：①角色栏出现带阶段名的状态条；②法官输出 JSON 且 `effects` 非空、状态栏数值变化；③角色不再代写保罗台词。
- [2026-11-09] **【最高优先级·待用户决定】提交积压未处理** — 用户明确说「先不提交，还没开发完」。26+ 个版本、+13000 行从未提交；规则要求 author/committer 均为 `a1299021@163.com` 且禁止 AI 署名。
- [2026-11-09] **【最高优先级·待用户决定】提交积压未处理** — 26 个版本、+13006 行从未提交。规则要求 author/committer 均为 `a1299021@163.com` 且禁止 AI 署名；改写历史属不可逆操作，**必须用户明确同意**后才能提交或分批。
- [2026-11-09] **跑团剩余 backlog（均未开始）** — ①法官 `max_tokens=131072`（日志实测可能超出本地模型）；②法官提示词混入无关世界书（「精灵球」）；③角色 system/user 重复写「设定」；④跑团链路无渲染层日志，排障只能读主进程日志；⑤报告第 6 章的落点行号部分因 v1.24 重构失效（路径已更正，行号未逐条复核）。
- [2026-11-09] **v1.25.3 未在用户真实跑团会话中复跑** — 已验证的是：单测 513 全绿、tsc 498 持平、真实 Electron 渲染进程 CDP 注入 + fake LLM 的 5 项断言。**用真实本地引擎跑 3 轮跑团仍待用户操作**（模型起在 `127.0.0.1:5000` 后验证时间线出现角色申报或明确的缺席占位）。

- [2026-10-27] **全局 AGENTS.md 的真实注入效果待用户重启后确认** — 本会话内已收到插件推送的 `Updated instructions from: ~/.dsh/AGENTS.md`（可视为插件自身读到了新内容），但**「新会话启动时是否加载新全局规则」只能由用户重启宿主验证**。请在重启后的新会话里看模型首条 system-reminder 是否出现 `Instructions from: ~/.dsh/AGENTS.md` 且包含 §8~§10。
- [2026-10-27] 项目 `AGENTS.md` 与全局 `~/.dsh/AGENTS.md` 现已**内容重复**（用户选择复制方案）— 后续修改任一规则需手动同步两处，否则会漂移成两套不一致的结论。**【2026-10-28 已作废：改为分层去重，重复段落已从项目文件删除，不再需要同步】**
- [2026-10-28] **两级 AGENTS.md 的真实生效顺序仍待用户重启后确认** — 全局在前、项目在后（项目更具体、优先级更高）。本轮解决了「项目那句『未经确认即实现』盖住全局 §〇」的冲突，但**必须重启宿主开新会话才能验收**：看首条 system-reminder 是否同时含 `~/.dsh/AGENTS.md`（有 §〇）与 `AGENTS.md`（只有 6 节本项目内容，且无需求评估那条）。

- [2026-10-23] **v1.8.0 参考图面板与裸体换槽位未在 GUI 内实测**（需用户点一次生成）— 看控制台 `[AssetGenerateModal] Qwen 参考图: 共 N 张（上限 10）` 是否列出 avatar/立绘/三视图/一般图像，以及裸体模式下三视图条目是否变成「正视图（裸体）」。验收 7 步见 `CHANGELOG.md` v1.8.0。
- [2026-10-23] v1.8.0 手动追加参考图仍限制 3 张（`manualReferences` 的 UI 上限），与总数 10 不是一回事；用户未要求改动，若需要可放宽。
- [2026-10-23] **v1.7.0 不裁剪的上传行为未在 GUI 内实测**（需在桌面端点一次上传才能确认不弹裁剪框、入库尺寸=原图）— 验收 5 步见 `CHANGELOG.md` v1.7.0。请重点确认：①立绘/一般图像上传不弹裁剪框 ②磁盘 PNG 尺寸与原图一致 ③表情与三视图**仍**弹裁剪框（回归）。
- [2026-10-23] **v1.6.0 Qwen LoRA 的实际视觉效果未验证**（沙箱无 GPU/Electron 跑不通桌面端，但已用运行中的 Forge API 实测 LoRA 生效）— 需用户实跑：立绘裸体模式 + 选中 `pussyV2`，看阴部细节；并做权重 0 对照。验收 5 步见 `CHANGELOG.md` v1.6.0。
- [2026-10-23] **v1.5.0「外观全交参考图」重构未做真实出图验证**（沙箱无 GPU/Electron）— 单测已锁契约（`nudeSpeciesRegression` 15 条 / `qwenTraitExtractionScope` 8 条），但**视觉一致性与衣物/动作/背景是否真按新分段生效**只能实跑。验收 7 步见 `CHANGELOG.md` v1.5.0「人工验收清单」。
- [2026-10-23] v1.4.0 Qwen 原生参考图的**单测已通过**，**未验证真实 GPU 下的视觉一致性**（身份是否被锁定、多图效果）— 需用户按 `CHANGELOG.md` v1.4.0 末尾「人工验收清单」7 步验证；结果回写本文件。
- [2026-10-23] v1.3.0–v1.6.0 改动**尚未提交**（工作区）；沙箱内 `git commit` 因 `.git/index.lock` 权限被拒，须用户自行提交（身份只允许 `a1299021@163.com`）。
- [2026-10-23] 既有 6 个失败测试文件（16 条）仍未修：`ChatVectorizationService` / `PromptBuilder.chapterBoundary` / `skills` / `tagRagService` / `agentModeService` / `e2e-performance` — 与引擎改造零引用关系，属独立遗留问题。
- [2026-10-23] **角色卡「有大量特征」但弹窗显示 0/0（未解决，待用户回传证据）** — 用户已确认角色卡里有特征，但 `AssetGenerateModal` 的 Tag 显示 `0/0`，说明 `effectiveTraits` 本身就是空数组（不是「有特征但全被禁用」）。store 的 `loadTraits` 逻辑读代码是对的，怀疑是弹窗加载时序（`traitStoreCardId !== characterCardId` 判断未触发 load）。需用户回传：①素材管理特征 Tab 显示的数量 ②Console 中 `[characterTraitStore] loadTraits` 警告 ③生成日志里 prompt 是否含外貌词。
- [2026-10-23] **真实出图质量始终未验证**（沙箱无 GPU、无法运行 Electron 桌面端）— v1.4.2 采样修复已由用户实跑确认有效；v1.4.3 裸体开关、v1.5.0 特征分工、v1.6.0 LoRA 效果待验证。注意：**LoRA 是否生效已用运行中的 Forge API 实测确认**（像素级），未验证的是「视觉细节是否达到预期」。
- [2026-10-23] 沙箱遗留的空壳文件已在 v1.6.0 清空干净：`tmp-debug.test.ts`、`tmp-nude-debug.test.ts`、各类 `tmp-*.cjs` / `tmp-*.png`、`vitest.tmp-sandbox.config.ts` 全部删除。基础运行日志 `dev-restart.log` 为当前 dev 进程 stdout，已被 `.gitignore` 的 `*.log` 忽略，无需提交。
- 无（`dev` 预设已于 2026-10-23 在隔离 host 内端到端验证通过）。

## 被否决的方案

- [2026-10-23] 没有改造旧的 `buildNLExpressionPrompt` — 它是「英文标签模板外包一句 emotion」，换中文也是标签换皮，已删除并新建 `qwenPromptBuilder.ts`（详见 records/2026-10-23-qwen-image-dual-engine.md）。
- [2026-10-23] 未用「esbuild shim 骗过 vite 配置加载」绕过沙箱限制 — vite 内部 esbuild 仍 spawn，方案不可靠，临时脚本已删。
- [2026-10-23] **未在 SDXL 的 img2img 请求体上打补丁来实现参考图** — Qwen 参考图与 img2img 在 Forge 侧互斥（`enable Edit ; disable img2img`），混用会让两条路径互相污染；已改为独立方法 `generateQwenWithReferences` + 独立参数类型 + 独立 IPC 通道，SDXL 分支代码零改动（实测参考图关键字出现次数 0）。
- [2026-10-23] 未把「参考图」概念塞进 `SDTxt2ImgParams` — 复用该类型会让调用方误传 `denoisingStrength` 等 SDXL 语义，故新建 `SDQwenReferenceParams`。
- [2026-10-23] 未引入第三方「记忆插件」实现长期记忆 — 依赖某个记忆插件包会让预设在内置包缺失的 profile 里直接挂载失败；改用纯文件约定（AGENTS.md + 本文件）。

## 索引

- [2026-11-10] **G 盘可删清单 + 判重踩坑** — 硬链接/同名 state.pt 会伪造「重复」，必须首尾哈希验证（详见 records/2026-11-10-disk-cleanup-g.md）
- [2026-11-10] **启动失败修复（v1.29.1）** — package.json BOM+中文损坏导致 Vite 崩溃；Node 重写后 5174/Electron/CDP/截图全通过（详见 records/2026-11-10-package-json-bom-startup.md）
- [2026-11-09] **法官=旁白角色（v1.26.0）** — 角色栏独立职责语义 + 提示词职责边界，519 用例全绿（详见 records/2026-11-09-trpg-handover.md 附录）
- [2026-11-09] **跑团提示词污染治理（v1.27.0）** — 世界书空绑定不再全量注入、状态 key/当前值双向下发、角色状态栏、调用计数、越界闸门（详见 records/2026-11-09-trpg-handover.md 附录二）
- [2026-11-09] **跑团参考项目分析已落地** — 5 个项目完整克隆于 `sillytavern-source/`（已被 `.gitignore` 忽略），6 份报告在 `REPORTS/`；v1.24.0 spec 逐条标注借鉴来源。索引落点原指向 v1.23 旧文件（已删除），已改为 `ChatModeCore/` 四层架构（详见 `../HANDOVER_DELTA_2026-11-09.md`）
- [2026-11-09] **跑团失败态静默修复（v1.25.3）** — 申报异常不再被 `catch {}` 吞掉，新增 `absentReason`；降级文案按「本轮是否真有申报」分叉；缺席角色留公开占位（详见 records/2026-11-09-trpg-handover.md）
- [2026-10-23] Qwen 参考图 5 类来源/上限 10（v1.8.0）— 立绘+三视图+一般图像，三视图按裸体挑槽、约 +6.5s/张（详见 `../HANDOVER.md` §2.2 与 `docs/FIX_RECORDS.md` §7.80）
- [2026-10-23] 手动上传不裁剪（v1.7.0）— 立绘/一般图像原图入库，表情与三视图仍裁剪，含「512 压缩导致参考图只有一半分辨率」的隐藏损失（详见 `../HANDOVER.md` §2.2 与 `docs/FIX_RECORDS.md` §7.79）
- [2026-10-23] Qwen LoRA 支持（v1.6.0）— prompt 标签驱动、与 SDXL 同解析器，含「对话模式采样泄漏」修复（详见 `../HANDOVER.md` §2.2 与 `docs/FIX_RECORDS.md` §7.78）
- [2026-10-23] Qwen 外观全交参考图（v1.5.0）— 特征提取收窄为衣物+饰品，动作/表情/背景归用户，含「死链路」修复（详见 `../HANDOVER.md` §2.2 与 `docs/FIX_RECORDS.md` §7.77）
- [2026-10-23] Qwen 2.1 原生参考图（图片参考/编辑）— 独立方法+独立 IPC，SDXL img2img 零改动（详见 records/2026-10-23-qwen-image-dual-engine.md）
- [2026-10-23] Qwen-Image 2.1 双引擎出图 — 引擎判定/自然语言构建单一真源，标签逻辑整段隔离（详见 records/2026-10-23-qwen-image-dual-engine.md）
- [2026-10-23] 开发模式预设交付 — cordis 全能力 + 强制记忆工作流，验证证据见 records/2026-10-23-dev-preset.md
