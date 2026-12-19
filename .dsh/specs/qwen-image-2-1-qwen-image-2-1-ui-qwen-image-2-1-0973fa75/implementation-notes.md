# 实现与验证记录（v1.3.0）

> 对应 spec：`spec.md`（AC-1 ~ AC-10 / TR-1.1 / TR-5.1 / TR-5.2 / TR-6.1 / TR-7.1）
> 日期：2026-10-23　交付版本：`package.json` 1.2.3 → **1.3.0**

## 1. 改动清单

| 文件 | 类型 | 说明 |
|---|---|---|
| `renderer/.../CharacterDialogueChat/imageEngine.ts` | 新增 | 引擎判定单一真源（`isQwenImageEngine` / `normalizeImageEngine` / `describeImageEngine`） |
| `renderer/.../CharacterDialogueChat/qwenPromptBuilder.ts` | 新增 | 自然语言提示词构建，不 import 任何标签构建器 |
| `renderer/.../__tests__/qwenPromptBuilder.test.ts` | 新增 | 21 条断言 |
| `main/services/characterTraitAIService.ts` | 新增方法 | `rewriteSceneAsNaturalLanguage`（对话 → 中文画面描述） |
| `main/ipc/handlers/characterTraitAIHandlers.ts` | 注册 | `ai:rewriteSceneAsNaturalLanguage` |
| `main/preload.ts` / `renderer/types/electron.d.ts` / `renderer/services/characterChatService.ts` | 接线 | IPC 类型与调用封装；`TraitPromptPhase` 新增 `scene-rewriting` |
| `renderer/.../AssetGenerateModal.tsx` | 修改 | 单张与批量按引擎分叉；UI 切换（画面描述框、补充描述、隐藏视角/去噪/ADetailer） |
| `renderer/.../useImageGeneration.ts` | 修改 | 标签逻辑整段用 `engineAtStart === 'sdxl'` 包裹；新增 qwen 分支与 `imageEngine` 导出 |
| `renderer/.../ChatMessageBubble.tsx` / `.css` | 修改 | 快照面板按引擎切换为「本次画面描述」；进度条传 `engine` |
| `renderer/.../ImageStageProgress.tsx` | 修改 | 双阶段表：标签三阶段 / 自然语言两阶段 |
| `renderer/.../CharacterDialogueChat.types.ts` | 修改 | `ImageHistoryItem.engine` 快照字段 |
| `renderer/.../expressionPrompts.ts` | 删除代码 | 删除 `buildNLExpressionPrompt`，保留 `EMOTION_NL_PROMPT_MAP` + 新增 `resolveEmotionNlPhrase` |
| `renderer/components/Settings/SDWebuiSettings.tsx` | 修改 | 引擎选择下方影响范围说明（NFR-4） |

## 2. 验收条目对照

> **⚠️ 修正记录（2026-10-23，用户实地反馈后）**：下表 AC-6「UI 同步切换」最初只覆盖了
> `AssetGenerateModal`（点「AI 生成」才弹出的子弹窗），**遗漏了素材管理主页面
> `AssetManagerModal`**——它对引擎引用数为 0，导致用户进入素材管理页时「完全没有变化」。
> 已补：主页面引擎横幅 + 四个 Tab 的生成入口文案随引擎切换，并新增
> `assetManagerEngineUi.test.ts` 5 条断言守护。

| 条目 | 实现位置 | 状态 |
|---|---|---|
| AC-1 引擎选择持久化 | 复用既有 `setting.sdWebui.modelType`（v1.2.2 已持久化），仅新增说明 Alert | 代码确认；重启持久化待用户验证 |
| AC-2 设置 UI 能看出引擎语义 | `SDWebuiSettings.tsx` 下拉选项文案 + 新增 Alert（标签控制 / 自然语言控制） | ✅ 静态 |
| AC-3 两功能读同一引擎真源 | `imageEngine.ts`，两处均调用 `isQwenImageEngine` | ✅ 静态 |
| AC-4 素材管理提示词切换 | `AssetGenerateModal` 单张 + 批量分支 | ✅ 断言 + 静态 |
| AC-5 对话出图提示词切换 | `useImageGeneration` qwen 分支 | ✅ 静态；未实跑出图 |
| AC-6 UI 同步切换 | ① 子弹窗：视角下拉隐藏、去噪/ADetailer 隐藏、画面描述面板、进度条两阶段；② **主页面（2026-10-23 补充）**：`AssetManagerModal` 顶部引擎横幅（引擎名 + 标签控制/自然语言控制 + 能力说明）+ 四个 Tab 生成按钮文案切换 | 静态 + 断言；GUI 待用户验证 |
| AC-7 无旧引擎残留控件 | 同上 | 静态 |
| AC-8 SDXL 行为不变 | 标签逻辑逐字保留，仅被 `if (engineAtStart === 'sdxl')` 包裹；`buildNLExpressionPrompt` 在原 SDXL 路径中**未被调用**（它只服务于旧的非 sdxl 分支） | ✅ 静态；建议用户回归 |
| AC-9 两功能一致性 | 共用 `imageEngine.ts` + `qwenPromptBuilder.ts` | ✅ 静态 |
| AC-10 非标签换皮（rubric ≥4） | 自然语言路径丢弃 `1girl`/`high_quality` 等非视觉 tag、无权重语法、否定用中文句子、视角用散文 | ✅ 断言覆盖 |
| TR-1.1 基线有书面证据 | 见下方 §3 | ✅ |
| TR-5.1 情绪差异 | 断言 `joy` 含「笑容灿烂」、`sadness` 含「神情悲伤」，两者不相等 | ✅ |
| TR-5.2 画面类型差异 | 断言立绘/一般/三视图三者描述互不相同，三视图含「从侧面观看」 | ✅ |
| TR-6.1 否定提示词 | `buildQwenNegativePrompt` 输出中文否定句 + 结构约束 | ✅ |
| TR-7.1 对话情境 | `buildQwenConversationScene` 三级优先级 + 400 字截断 | ✅ |

## 3. 基线证据（TR-1.1）

改造前的引擎判断散布如下（`git show HEAD:<file>` 核对）：

- `AssetGenerateModal.tsx`：导入并使用 `buildNLExpressionPrompt`；**所有画面类型（立绘/表情/一般/三视图）在任何引擎下都走 `buildAssetPromptTemplate` 标签模板** —— 即 Qwen 下素材管理实际拿到的仍是 tag 串，这是本次要修的缺口。
- 对话模式 `useImageGeneration.ts`：固定 `buildAssetPromptTemplate('general')` + `generateTraitPrompts` + `optimizeTraitsForContext`，与引擎无关 —— 同样一直是标签路径。
- 其余引擎判断形式为 `config.modelType !== 'sdxl' ? nlPromptTemplate : positivePromptTemplate`（`PersonaImageGenerateModal.tsx:145`），属就地字符串比较，无统一真源。

结论：改造前**不存在**真正的自然语言路径；`buildNLExpressionPrompt` 只是「英文标签模板 + 一句 emotion」。

## 4. 自动化验证（vitest 真实运行）

```
$ npx tsc --noEmit | grep -c "error TS"
509          # 改造前基线同为 509，零新增

$ npx vitest run --configLoader native --config vitest.tmp-sandbox.config.ts \
    .../__tests__/qwenPromptBuilder.test.ts .../__tests__/conversationPrompts.engine.test.ts
 ✓ qwenPromptBuilder.test.ts (21 tests)
 ✓ conversationPrompts.engine.test.ts (10 tests)
 Test Files  2 passed (2)
      Tests  31 passed (31)

$ # 全量回归
 Tests  16 failed | 1890 passed (1906)
```

**沙箱内跑通 vitest 的方法**（沙箱禁止 spawn/fork，默认配置会 `EPERM`）：

1. `--configLoader native`：跳过 vite 用 esbuild 打包配置文件的步骤；
2. 临时配置用 `import.meta.dirname` 替代 CJS `__dirname`（native 加载是 ESM）；
3. `pool: 'threads'` + `maxWorkers: 1` + `fileParallelism: false`：用 worker_threads 替代
   forks pool，避免 `fork` 子进程。

临时配置与启动器验证后已删除，未提交进仓库。

**全量回归中的 16 条失败**全部来自 6 个与本次改动**零引用**的文件，最典型的是
`e2e-performance.test.ts`：实现已改为经 `vectorStoreService.getVecstoreStoreForSource()`
搜索，测试 mock 仍只提供顶层 `search`，导致 `backend` 为 undefined、异常被 try/catch 吞掉
返回 `[]`。属**测试与实现脱节**，与本次改动无关。

## 5. 未验证项（需真实桌面环境）

沙箱禁止 spawn/fork，因此无法验证：
- `vite-plugin-electron` 启动 Electron 主进程；
- 无头 Chrome 渲染界面（mojo 跨进程通道被系统拒绝）。

渲染层 dev server 本身可拉起（`HTTP 200` 返回 index.html），但 vite 的依赖预构建
同样依赖子进程而不可用。

请在真实环境按 `CHANGELOG.md` v1.3.0 条目末尾的 5 步「人工验收清单」执行，
其中第 3 步需在开发者工具控制台确认日志：

```
[executeImageGeneration] 引擎=qwen-image-2.1，走自然语言提示词路径（跳过标签生成/标签优化）
[executeImageGeneration] 引擎=qwen-image-2.1，提示词范式=自然语言，长度=xxx
```
