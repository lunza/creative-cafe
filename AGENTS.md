# AGENTS.md

项目级 AI 代理指导文件。此文件中的规则在所有会话中持续生效。

> **[2026-10-28] 本次精简**：与项目无关的通用纪律（运行时验证、子代理、废弃代码自检、
> 改动留痕、提交纪律、开发服务器生效闭环、需求评估确认）已全部提升至全局
> `~/.dsh/AGENTS.md` §〇~§十，**此处不再重复**，避免两份漂移。
> 本文件只保留**本项目专属**的、全局规则里没有的事实。旧版备份见 `AGENTS.md.bak-20261028-093150`。

## 【必读】项目交接记忆

**任何新会话开始处理本项目前，先读 `.dsh/HANDOVER.md`。**

该文件记录了当前真实状态（版本 / 未提交改动 / 最近在做什么）、未完成 backlog、
必须继承的高危踩坑清单（中文正则、SSE 断连、死代码判定等）、以及接手推荐动作。
本文件是**规则**，HANDOVER 是**现状与上下文**；两者冲突时以本文件的规则为准。

> 背景（2026-10-23）：本项目的开发原在 Trae 中完成，但 Trae 的对话库
> （`%APPDATA%\Trae CN\ModularData\ai-agent\database.db`）整体加密无法读取，
> 故 HANDOVER.md 由项目自身沉淀（git / CHANGELOG / LEARNINGS / 规格文档）重建。
> **一切以代码、git、文档为唯一事实源，不要凭"对话记忆"推断。**

## 一、运行时验证：以单元测试直接调用接口为准（原 /TRAE-debugger 已按 §七 停用）

> **⚠️ [2026-12-04] 证据形式以 §七 为准**：测试场景禁止截图、禁止启动项目做视觉交互；
> 运行时证据改为「单元测试直接调用接口 + 自构造数据」。本节仅保留「不得凭静态审查下结论」的要求。

- 全局 §一 已要求「必须有运行时证据」。**本项目的执行手段是编写单元测试直接调用被测接口**，
  用自构造数据取得真实返回值或日志，禁止凭静态审查下"已修复/已完成"结论。
- 证据标准：能引用具体日志行 / 单元测试输出；拿不出即视为未验证。
- **删除/重构旧代码后同样必须补单元测试**，确认无引用报错、原行为回归不变，
  而不是只凭 `tsc` 通过就宣告完成。
- 已踩过的坑：曾出现"代码改对了但运行时不生效或根因判断错误"（通配符失效、状态更新标签丢失），
  真实日志与单元测试是唯一可靠判据。

### 一之二、UI/交互验证：由 Agent 自己驱动，禁止让用户代点（[2026-11-09] 用户明确要求）

> **⚠️ [2026-12-04] 本节已被 §七 覆盖**：测试场景禁止截图与启动应用做视觉交互，也禁止操控电脑；
> 本节只保留「不得以需要用户手动操作为由交付未验证结论」的原则，具体验证手段一律以 §七 为准。

> **原则（§七 生效后仅保留后半句）**：不得以"需要用户手动操作"为由交付未验证结论；
> 验证方式不再允许界面点击或截图，改为**单元测试直接调用接口 + 自构造数据**。

**落地方式（按优先级，任选其一即可，必须真正跑通）：**

> **⚠️ 自 §七 起：第 1 条（CDP 驱动 + 截图）停用；第 2、3 条的「可调用接口」思路可保留，
> 但只能在单元测试内直接调用，不得启动应用。**

1. **CDP 驱动真实 Electron 渲染进程**（本项目首选，已有成熟通路）
   - 启动：`electron.exe . --no-sandbox --remote-debugging-port=9333`，并显式设
     `VITE_DEV_SERVER_URL=http://localhost:5174` 与 `NODE_ENV=development`（否则主进程走生产分支加载 `file://`）；
   - 驱动：`Runtime.evaluate` 注入脚本，用 `document.querySelector` + `dispatchEvent(new MouseEvent('click',{bubbles:true}))`
     点击真实按钮，用 `getBoundingClientRect()` 判断可见/可点，`getAttribute('disabled')`/`aria-disabled` 判断禁用；
   - 观察：`Runtime.consoleAPICalled` 抓渲染层报错、`Page.captureScreenshot` 取**真实截图**、
     `Network.*` 抓请求状态；再对照 `appData/logs/` 下主进程日志；
   - 判定：无 `console.error`、目标元素存在且**未禁用**、点击后状态按预期变化、截图符合预期。

2. **应用自带 LAN API**（`127.0.0.1:8787`，`src/main/services/lanApiServer/`）
   - 适合跨进程调用业务能力；返回 JSON 可直接当回参断言。

3. **为验证补一个受控入口**（仅当 1/2 都不覆盖时）
   - 可在 `src/main` 增加**仅开发模式生效**的本地验证接口（如 `dev:verify:click`），或在测试里用
     `createChatModeRuntime` 这类装配函数直接驱动真实代码路径；
   - **必须**：默认关闭、不随打包发布、不留副作用；验证完成后在文档里说明入口位置与开关。

**明确禁止：**
- 把"请你去点一下看看"作为交付结论——这是未验证，不是完成；
- 只截图不判读、只看 DOM 不点、只点不读日志；
- ~~用单元测试冒充 UI 验证~~——**该条自 §七 起不再适用**：§七 要求测试只用单元测试直接调用接口，
  纯视觉行为若无法单测，标注「未验证」即可，不得改用截图或启动应用。

**单位约定**：以后汇报 UI 修复时，必须附「单元测试文件 + 断言要点 + 测试输出」，
缺任一项即标注「未验证」。

## 二、开发服务器：本项目的具体重启流程

- 全局 §八 已要求「改完必须自己保证生效」。**本项目是 Electron + Vite**，操作细节：

### 二之一、进程纪律：先清理，再启动，用完就关（[2026-11-09] 用户明确要求）

> **原则：同一时刻只允许存在一套 dev 运行环境。**
> 用户反馈：「你总是开一个进程不关就开另一个进程」——这会导致多实例抢端口、
> CDP 连到旧实例、截图卡死、日志互相覆盖，最终把「验证」变成污染源。

必须遵守：

1. **启动前先清理**：`Get-Process electron | Stop-Process`；
   并确认 `5174`（Vite）、`9333`（CDP）没有被占用，被占用就找出并结束占用者；
2. **不要重复启动**：需要重启时走「先杀后启」，不要 `Start-Process` 叠加；
3. **验证结束必须收尾**：任务完成后停掉自己启动的 Electron 与 Vite
   （`Stop-Process`），并确认端口已释放；
4. **只杀自己启动的进程**：按端口/命令行（`vite|electron` + 本项目路径）判定，
   **严禁**用 `Get-Process node | Stop-Process -Force` 一刀切——宿主与其他项目也在跑 node；
5. **起 Vite 用脱离式脚本**（`Start-Process cmd` 跑 .bat，含 `set ELECTRON_RUN_AS_NODE=`），
   因为 `ops_bash` 后台任务会在 vite 退出时被回收；
6. **收尾检查**：`electron` 进程数、5174/9333 端口状态都要在报告里给出。

一条可复用的标准序列：

```powershell
# 1) 清理
Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force
Get-NetTCPConnection -LocalPort 5174,9333 -ErrorAction SilentlyContinue | Select-Object LocalPort,OwningProcess
# 2) 起 Vite（脱离式，清 ELECTRON_RUN_AS_NODE）
# 3) 等 5174 监听后再起 Electron（带 --remote-debugging-port=9333）
# 4) 验证
# 5) 收尾：Stop-Process electron，确认 5174/9333 已释放
```

- 流程：查找 Vite/node 进程（`Get-CimInstance Win32_Process`）→ `Stop-Process` 终止 →
  `npm run dev` 后台重启；仅在自动重启无效时才请用户介入。
- ⚠️ **从 Agent shell 启动必须先清 `ELECTRON_RUN_AS_NODE`**：DSH 的 shell 环境带
  `ELECTRON_RUN_AS_NODE=1`，`npm run dev` 会让 Electron 退化成纯 Node，主进程启动即崩
  （`TypeError: Cannot read properties of undefined (reading 'isPackaged')`）。
  正确做法：`Remove-Item Env:ELECTRON_RUN_AS_NODE` 后用
  `Start-Process cmd /c "npm run dev > 日志 2>&1"` 独立窗口启动
  （`ops_bash` 后台任务会在 vite 退出时被回收）。
  验证：5174 端口监听 + electron 进程数 ≥1 + 日志出现 `[setting-handler] 设置加载成功`。

## 三、废弃代码自检：本项目的扫描口径

- 全局 §五 已要求做废弃代码自检。**本项目的具体口径**：
- 流程：引用扫描 → 迁移仍被活跃引用的部分（如纯函数）→ 删除死代码 → `tsc --noEmit` 验证无残留引用。
- **引用扫描必须覆盖全部文件类型**：`.ts/.tsx` 之外还要查 `.bat/.sh/.ps1/.json/.mjs/.yml` 等脚本与配置。
  曾误判 `.runtime/`（便携 Node 运行时，实际被 `start.bat:18`/`start.sh:23` 引用）为"零引用"死目录，
  靠全类型复核才拦下。
- **引用判定必须用「入口可达性 BFS」，不能用「文件名主干出现次数」或单层「被谁 import」**：
  ① 含匹配会把 `WorldBookListPage` 里的 `WorldBookList` 子串误算作引用（漏删真实死代码）；
  ② 只被**已死桶文件**引用的子模块会被误判为活跃（`core/context.ts` 仅被死的 `core/index.ts` 引用）。
  入口 = `main/index.ts`/`preload.ts`/`renderer/main.tsx`，测试入口 = 全部 `*.test.ts`。
  详见 [LRN-20261020-023](file:///g:/AI/creative-cafe/.learnings/LEARNINGS.md)。
- **可达性扫描必须先解析 tsconfig/vite 路径别名**（`@/*`、`@main/*`、`@renderer/*`、`@shared/*`），
  否则经 `@shared/*` 被活跃引用的模块会被误报为无引用；**字符串注册类动态引用**
  （`registerAdapter`/worker 入口/tool registry）须单独核查。
- **删除后必须重跑一次扫描**：删除会使依赖它的模块沦为「连带孤立」
  （如删 RerankerWorkerService 后 modelFileValidator 唯一消费者消失），一轮扫描查不干净。
- 典型死代码形态：未被任何组件 import 的"备用实现"（如 `*.new.ts`、休眠管线目录）、
  被新版本取代但遗留的旧模块、零消费方的 `index.ts` barrel 桶（含其下只被该桶引用的子模块）。
- 原因：曾出现休眠管线（hooks.new.ts + pipeline/ 50 文件）与活跃路径并存、通配符/引擎 sp 多逻辑混乱，
  导致修复反复失效；也曾险些误删被启动脚本引用的运行时目录。

## 四、版本号：本项目的四类版本与真源

全局 §七 只要求"提交前评估版本号并同步变更记录"。**本项目的具体规定**：

- **评估并（若需要）更新应用版本号**：真源只有一处 —— `package.json` 的 `version`。
  改了代码却不动版本号，等同"这次变更没有发布"。
- **改动即升级**：按语义化版本递增 —— 纯样式/重构/清理等无行为变更按 **patch**，
  新增功能按 **minor**，破坏性变更（模块整体下线、配置/数据结构不兼容）按 **major**。
- **必须同步 `CHANGELOG.md`**：新条目一律带版本号，格式 `` ## [vX.Y.Z] - YYYY-MM-DD - 标题 ``，
  标题后跟本次变更要点（参照已有 `[v1.1.0]` / `[v1.0.8]` 条目）。
- **禁止在代码里硬编码应用版本号**（如曾经的 `AppSetting.version`）：UI 展示统一走 `app:getVersion` IPC；
  `package.json` 的 `build.portable.artifactName`（`${version}`）与 LAN API 的 `app.getVersion()` 会自动跟随 `package.json`。
- **严禁混用四类「版本」**：
  ① **应用版本** = `package.json` `version`；
  ② **数据结构版本** = `src/main/services/storage.types.ts` `CURRENT_VERSION`；
  ③ **业务/模板版本** = 记忆表格模板 `version`、聊天快照 `chatVersion.*`、章节 `chapter.versions[]`；
  ④ 第三方依赖版本。改应用版本时不要动其余三者。
- 原因：曾长期存在 UI 显示 `1.0.0`、打包 `1.0.1`、CHANGELOG 最高 `v1.0.8` 的三方漂移
  （见 `CHANGELOG.md` `[v1.1.0]` 条目），根源就是「应用版本」没有单一真源、且提交时无人更新。

## 五、提交身份与署名：本项目专属

全局 §七 只要求"项目未规定身份时默认不带 AI 署名"。**本项目有硬性规定**：

- **本仓库的唯一开发者是用户本人**（GitHub 账号 `lunza`，提交邮箱 `a1299021@163.com`）。
  所有 commit 的 **author 与 committer 都必须是该身份**，不得出现任何 AI / Agent / 工具的署名。
- **禁止 AI 署名 trailer**：提交正文不得包含 `Co-Authored-By: Claude …`、`Co-Authored-By: <任何 AI 工具>`，
  也不得包含 `Generated with … by …`、"AI agent"、"solo-agent" 等字样。
- **禁止在 tag message、GitHub Release 说明、PR 描述中写入 AI 身份或生成器署名**；Release 作者必须是 `lunza`。
- **必须显式覆盖 IDE 注入的提交者身份**：IDE 环境存在 `GIT_COMMITTER_NAME=trae-solo-agent`、
  `GIT_COMMITTER_EMAIL=solo-agent@trae.ai`，直接 `git commit` 会把 committer 写成 AI。每次提交前先执行：
  ```powershell
  $env:GIT_AUTHOR_NAME='a1299021@163.com';   $env:GIT_AUTHOR_EMAIL='a1299021@163.com'
  $env:GIT_COMMITTER_NAME='a1299021@163.com'; $env:GIT_COMMITTER_EMAIL='a1299021@163.com'
  ```
- **提交后必须核验身份与正文**：`git log -1 --format='%an <%ae> | %cn <%ce>'` 应全为 `a1299021@163.com`；
  `git log -1 --format=%B` 不得命中 `Co-Authored-By` / `Claude` / `trae` / `solo-agent`。
- **已推送的提交若发现 AI 署名，必须修正历史**：`git reset --soft HEAD~N` → 分次重新提交
  （去掉 trailer、覆盖身份）→ `git push --force-with-lease origin main`；改写后用 tree 哈希比对确认内容零改动。
- **提交信息风格**：沿用 `feat:` / `fix:` / `chore:` / `docs:` / `refactor:` 前缀 + 中文描述的既有风格。
- 原因：曾在两个提交中因 IDE 注入环境变量而带上 `trae-solo-agent` 提交者与 `Co-Authored-By: Claude` 署名，
  用户明确要求「这个项目的开发者只能是我」，故将身份纪律固化为硬性规则。

## 六、文本处理踩坑（本项目专属）

- **中文正则与 SSE 断连是历史高发区**，改动相关代码前先看 `.dsh/HANDOVER.md` 的踩坑清单。
- 本项目 `edit` 常报 old_string not found **且会误删相邻行**（源码含 CRLF 与 `\s` 转义）；
  可靠做法：read 全文后 `write` 整体替换，或切极小唯一片段，且**改完立刻 read 复核**。

## 七、测试约束：禁止截图与视觉交互，只允许自构造数据的单元测试（[2026-12-04] 用户明确要求）

> **本节是测试手段的最高优先级规则，优先于 §一、§一之二以及任何历史验证习惯。**
> 与本节冲突的表述一律失效：历史章节中允许截图、启动应用、CDP / 浏览器 / 视觉交互验证的内容，
> 自本节生效起不再作为可行手段。

**强制约束（四条，全部为硬性要求，无例外）：**

1. **禁止使用截图**：任何测试场景都不得截图，包括但不限于 `Page.captureScreenshot`、系统截图、
   录屏、对截图做 OCR 判读，以及把截图作为「已修复 / 已完成 / 已验证」的证据。
2. **禁止启动项目做视觉交互测试，禁止操控电脑**：不得通过 `npm run dev`、`electron .`、打开浏览器，
   或使用 Playwright / Cypress / browser-use / computer-use 等工具去点击、观察、操作界面来验证功能。
3. **禁止读取项目中的用户自定义数据**：不得读取角色卡、世界书、聊天记录、用户设置，以及含用户内容的日志
   （无论位于项目目录还是用户数据目录）。测试需要样本时，**全部由测试者自行构造**，
   不得引用真实用户数据，也不得把真实数据复制进测试夹具。
4. **功能测试只能用单元测试直接调用接口**：必须编写单元测试（本项目使用 `vitest`），直接调用被测的
   服务、IPC handler 或纯函数完成断言；测试所需的全部输入（角色卡、世界书、会话、消息、状态定义等）
   一律由测试代码自行构造提供。

**执行口径：**

- 允许作为验证证据的只有：`vitest run` 的单元测试结果、`tsc --noEmit` 类型检查、纯函数直接调用的断言输出；
- 若某个行为无法写成单元测试（例如纯视觉布局、动画效果），**如实标注「按 §七 无法验证，未验证」并交用户判断**，
  不得改用截图、启动应用或操控电脑来「补证据」；
- 违反本节取得的任何「证据」一律无效：必须删除截图 / 录屏等产物，改用单元测试重跑；
  确实无法单测的，按上一条标注未验证。

**判定示例：**

- ✅ 允许：在 `vitest` 中自行构造事件数据，直接调用 `NarrativeMemoryStore` 的方法并断言返回值；
- ✅ 允许：直接调用 `buildSetupPrompt()`，断言提示词包含角色卡 / 世界书 / 状态约束；
- ❌ 禁止：启动 Electron 后用 CDP 点击按钮，或截图确认界面是否生效；
- ❌ 禁止：读取真实角色卡 PNG、真实世界书或聊天记录作为测试输入。

> **⚠️ [2026-12-16] 用户最新指令（优先级最高，覆盖本节前述内容）**：
> 「测试文件和 debug 文件都不留」——仓库内**不保留任何单元测试文件与调试文件**。
> 已删除全部 `__tests__` / `*.test.*` / `*.spec.*` / vitest 与 jest 配置 / `src/main/debug/` /
> 调试验证脚本与备份产物。后续验证只能使用 `tsc --noEmit`、构建检查、静态审查与受控接口调用，
> **不得再向仓库新增测试文件或 debug 文件**（临时脚本放系统临时目录并在用完后删除）。

---

*此文件由 self-improvement 技能维护。学习条目记录在 `.learnings/LEARNINGS.md` 中。*
