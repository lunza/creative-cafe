# [2026-10-23] Qwen-Image 2.1 与 SDXL 双引擎出图兼容（v1.3.0）

## 做了什么

设置里 `sdWebui.modelType` 选 `qwen-image-2.1` 时，「角色卡素材管理」与「对话模式图片生成」
两个功能整体切换为自然语言范式（提示词 + UI 同步），选 `sdxl` 时行为与改造前逐字一致。

## 关键设计（下次改动必须遵守）

1. **引擎判定只有一处**：`src/renderer/components/Character/CharacterDialogueChat/imageEngine.ts`
   - `isQwenImageEngine(modelType)` / `normalizeImageEngine` / `describeImageEngine`
   - 禁止在组件里再写 `config.modelType !== 'sdxl'` 这类就地判断 —— 改造前正是这样导致
     两个功能对「当前引擎」理解不一致。
2. **自然语言提示词只有一处**：`qwenPromptBuilder.ts`
   - 刻意不 import `buildAssetPromptTemplate` / `buildExpressionGenerationPrompt`。
   - 若未来要改 Qwen 描述风格，只改这个文件。
3. **标签逻辑整段隔离**：`useImageGeneration.ts` 里 `if (engineAtStart === 'sdxl') { ... }`
   包裹了「表情标签替换 / LLM 上下文 tag / AI 标签优化 / interaction 权重提升」。
   Qwen 走 else 分支，不调用 `generateTraitPrompts`、不调用 `optimizeTraitsForContext`。
4. **引擎在生成开始时锁定一次**（`engineAtStart`）：避免生成中途用户改设置导致半张图走两套范式。

## 关键数据流

- 角色卡素材管理：`AssetGenerateModal` → `useQwen = isQwenImageEngine(sdConfig.modelType)` →
  单张/批量分别按引擎构建提示词。
- 对话出图：`useImageGeneration` → qwen 分支 → IPC `ai:rewriteSceneAsNaturalLanguage`
  → `buildQwenAssetPrompt('general', {...extraDescription})`。
- `buildQwenConversationScene` 三级优先级：LLM 改写结果 > 用户补充描述 > 原始对话尾部 400 字。

## 踩坑

- **【最重要】改「功能」≠改「子弹窗」**（[2026-10-23] 用户实地反馈后才发现）
  - 用户说「进入角色卡素材管理页面，发现页面完全没有变化」。
  - 根因：素材管理是**两层组件** —
    `CharacterEditModal` → `AssetManagerModal`（**主页面**，各 Tab 列表）
    → `AssetGenerateModal`（点「AI 生成」才弹出的**子弹窗**）。
    第一轮只改了子弹窗，主页面 `AssetManagerModal` 对引擎的引用数是 **0**，
    横幅、生成入口文案全是标签语义。用户进主页面自然「完全没变化」。
  - 教训：任何「切换范式/风格/模式」的需求，必须**从入口页面开始逐个核对该页面所有可见文案**，
    不能只改最终执行动作的那个组件。当时我还只跑了单测（单测通过并不代表页面会变）。
  - 修复：主页面顶部加引擎横幅（引擎名 + 范式标签 + 能力说明），
    并把三个素材 Tab + 表情 Tab 的生成按钮文案都按引擎切换。
- **沙箱内跑 vitest：有可行解，别再放弃**（[2026-10-23] 二次验证后更正）
  - 症状：`npx vitest run` 报 `failed to load config` + `spawn EPERM`。
  - 根因有两层：① vite 默认 `configLoader: 'bundle'` 用 esbuild/rolldown 起子进程；
    ② 通过后 vitest 默认 forks pool 还要 `fork` 子进程。
  - 解法（实测可跑，31 条断言通过）：
    ```
    npx vitest run --configLoader native --config <临时配置>
    ```
    临时配置与 `vitest.config.ts` 等价，但要改两点：
    - 用 `import.meta.dirname` 替代 CJS 的 `__dirname`（native 加载是 ESM，`__dirname` 未定义）；
    - 设 `pool: 'threads'`、`maxWorkers: 1`、`minWorkers: 1`、`fileParallelism: false`
      （Vitest 4 已把 `poolOptions` 提升为顶层字段，写 `poolOptions` 会告警）。
  - **这套临时配置用完要删**，不要提交进仓库（本次已清理）。
  - 注意 `--configLoader` 是 **vitest/vite8** 的选项；项目自带的 vite 5 CLI **没有**该选项，
    所以 `npx vite --configLoader native` 会报 Unknown option。
- **dev server 在沙箱里只能到「HTTP 200 返回 index.html」为止**：
  vite 依赖预构建（esbuild）、`vite-plugin-electron`（spawn Electron）、
  Chrome 无头（mojo 通道 `拒绝访问`）全部受子进程限制。渲染层 HTML 能取到，
  但模块 transform 与真实界面渲染拿不到。不要再花时间尝试 Chrome 各参数组合
  （`--single-process` / `--no-sandbox` / `--disable-crashpad` 都试过，无效）。
- **`edit` 在该项目文件上常报 old_string not found**：源码里有 CRLF 与正则转义（`\s` 存为
  `\\s`）。可靠做法是 `read` 全文后 `write` 整体替换，或切成极小的唯一片段替换。
- **自己制造的顺序错误**：把 `let finalTraits = enabledTraitTexts.map(...)` 写在
  `enabledTraitTexts` 声明之前 → TS2448/TS2454。同理 `AssetGenerateModal` 里
  `isQwenImageEngine(sdConfig.modelType)` 必须放在 `useState(DEFAULT_SD_CONFIG)` 之后。
  改完必须重跑 grep 目标文件的 tsc 输出。
- **误删注释的教训**：用 `edit` 只改一行时把相邻注释一起吃掉过一次（`// 5. 构建 LLM 请求`），
  导致文件静默变化。每次 edit 后核对上下文。

## 既有失败测试（与本次无关，但要知道）

全量跑 `1896 → 1906` 条，**16 条失败始终来自这 6 个文件**，均与本次改动零引用：

| 文件 | 根因 |
|---|---|
| `CharacterDialogueChat/__tests__/e2e-performance.test.ts` | **测试与实现脱节**：实现已改走 `vectorStoreService.getVecstoreStoreForSource()`，测试 mock 仍只给顶层 `search` → `backend` undefined → 异常被 try/catch 吞掉返回 `[]` |
| `__tests__/ChatVectorizationService.test.ts` | 同上（同类 mock 缺口） |
| `__tests__/PromptBuilder.chapterBoundary.test.ts` | 待查 |
| `__tests__/skills.test.ts` | 待查 |
| `__tests__/tagRagService.test.ts` | 待查 |
| `agent/management/__tests__/agentModeService.test.ts` | 待查 |

修 `e2e-performance` / `ChatVectorizationService` 的做法：给 mock 补
`getVecstoreStoreForSource`，返回带 `initialized`/`initialize`/`search` 的假 backend。

## 验证证据

- `npx tsc --noEmit`：509 → 509，零新增（基线 509 全为既有问题）。
- **vitest 真实运行 36 条断言全通过**：
  - `qwenPromptBuilder.test.ts` 21 条；
  - `conversationPrompts.engine.test.ts` 10 条（含 AC-8 回归：SDXL 提示词**逐字等于**
    `buildAssetPromptTemplate('general')` 且含 `{traits}`）；
  - `assetManagerEngineUi.test.ts` 5 条（主页面文案随引擎切换，两套文案两两不等）。
- 全量回归：`1890 passed / 16 failed`，失败文件与本次改动零引用。
- **重构**：为让核心分支可测，把对话出图的「按引擎构建正/负提示词」抽为纯函数
  `buildConversationPrompts`（从 `useImageGeneration.ts` 导出），行为不变。

## [2026-10-23 续] Qwen 2.1 原生参考图（图片参考 / 图片编辑）集成

### 起因

用户指出：Qwen 2.1 / Flux 3 这类自然语言模型与 SDXL「纯抽卡式」不同，
**具有原生的图片参考和图片编辑能力**，要求集成进系统，并「与 SDXL 引擎下的代码做严格区分不要互相污染」。

### 推翻了项目里的错误结论

原 `sdGenerationService.ts:1126` 注释：

> 「收敛为两模型后：2.1 无条件走 txt2img（**其引擎不支持 img2img**）」

**这个结论不准确。** 本机 Forge 源码 `G:\AI\sd-webui-forge-neo` 实证：

1. `backend/diffusion_engine/qwen21.py`
   - `_get_references()`：`ref_latents`（多参考图）+ `ini_latent`（单初图）组成参考列表；
   - `get_learned_conditioning()`：`if opts.qwen21_do_reference and _references` →
     `get_learned_conditioning_with_image()`，把参考图经 VL 编码进文本条件；
   - `encode_first_stage()`：`dynamic_args.is_referencing` 为真 → append 到 `ref_latents`，
     否则存 `ini_latent`。
2. `modules/shared_options.py:264`
   `"qwen21_do_reference": OptionInfo(True, "[Qwen 2.1] Enable Reference")`
   `.info("enable Edit ; disable img2img")`
   → 默认开启，且 **Edit 与 img2img 在引擎侧互斥**。
3. `extensions-builtin/sd_forge_image_stitch/scripts/image_stitch.py`
   - `title()` = `"ImageStitch Integrated"`，`show()` = `AlwaysVisible`（故可走 API `alwayson_scripts`）；
   - `ui()` 返回 `[enable, references, max_dim]`，**没有 `api_info()`**
     → API 参数顺序就是这三项：`[true, [base64...], 1024]`；
   - `process()` 条件：`enable && references && dynamic_args.can_reference()`（qwen21 为真）；
   - `extract_images()`：`isinstance(gallery[0], str)` → `api.decode_base64_to_image`
     → **接受 base64 字符串数组，且不含 `data:` 前缀**。

### 实现（引擎隔离的具体手段）

| 隔离维度 | SDXL | Qwen 参考图 |
|---|---|---|
| 服务方法 | `generateExpression`（img2img+ADetailer）/ `generateTxt2Img` | **新增** `generateQwenWithReferences` |
| 参数类型 | `SDImg2ImgParams` / `SDTxt2ImgParams` | **新增** `SDQwenReferenceParams`（不复用字段） |
| IPC 通道 | `sd:generateExpression` / `sd:generateTxt2Img` | **新增** `sd:generateQwenWithReferences` |
| 参考图注入 | `init_images` + `denoising_strength` | `alwayson_scripts["ImageStitch Integrated"]` |
| 提示词 | `applyTraitsAndLora` 注入 `{traits}`/LoRA | **刻意不调用**该方法 |
| 建模块 | — | `src/main/services/qwen21ReferenceBuilder.ts` |

`shouldUseQwenReference()` 是隔离的总闸：引擎不是 `qwen-image-2.1` 直接返回 false，
SDXL 在函数层面就不可能走到参考图逻辑。

**SDXL 分支零改动实测**：`sed -n '1140,1200p' | grep -c "references\|alwayson_scripts\|generateQwen"` → `0`。

### 发现并修复的真实缺陷

去重键原为 `${base64.length}:${base64.slice(0, 64)}`。
**PNG 的 base64 头部固定为 `iVBORw0KGgoAAAANSUhEUg...`**，
两张不同图片若尺寸相同（如都是 1024×1024），前 64 字符与长度都相同 →
第二张被静默丢弃 → 用户看到「明明选了两张参考图却只有一张生效」。

该缺陷**是写单测时才暴露的**（4 条用例同时失败）。已改为多点采样指纹：
`len + 头40 + 1/4处40 + 1/2处40 + 3/4处40 + 尾40`。
采样而非全量哈希：全量昵希要遍历数 MB 字符串，而参考图在生成热路径上。

### UI（`AssetGenerateModal.tsx`，仅在 Qwen 引擎渲染）

- 总开关（关闭后提示「角色外观可能与角色卡不一致」）；
- 三个来源（用户全选了）：① 角色卡图片（默认开）② 已上传立绘（默认关）③ 手动追加（上限 3 张，缩略图+删除）；
- 角色卡图片按需懒加载（`file.readAsBase64`），SDXL 路径永不触发该副作用；
- 面板文案明写差异：「把参考图编码进提示词条件来锁定角色外观，**而不是像 SDXL 那样重绘原图**」。

### 验证证据

- `npx tsc --noEmit`：509 → **509**（零新增）。
- 新增 `src/main/services/__tests__/qwen21ReferenceBuilder.test.ts`：**24 条全通过**。
- 相关 4 个测试文件：**66 条全通过**。
- 全量：**1925 passed / 16 failed**，失败文件与既有基线完全一致（6 个文件，与本次零引用）。

### 未完成 / 待验证

- **真实 GPU 下的视觉一致性效果未验证**：身份是否被锁定、多图权重感受、
  与 SDXL img2img 的差异体验 —— 沙箱无 GPU 也无法起 Electron。
  需用户按 `CHANGELOG.md` v1.4.0 末尾「人工验收清单」7 步执行。
- 未提交（工作区），版本已升到 **1.4.0**。

## [2026-10-23 续2] 表情生成照抄全身坐姿照 + 模糊（用户实测 bug）

### 现象

用户生成 Lynne 的「钦佩」表情，**未改任何默认提示词**，结果：
- 不是角色头像/面部特写，而是角色卡的**全身坐姿照**；
- 图片模糊、外观扭曲。

### 复现（用临时 vitest 用例打印真实提示词）

修复前的实际正面提示词：

```
一张带有角色互动的场景插画，画面中只有这一位角色。画面中的角色名叫Lynne。
角色的外貌特征包括：兽人形态、anthro、female、golden hair、tall、athletic以及绿色的眼睛。
角色的带着仰慕的神情，眼神发亮。构图完整，人物清晰可见，画面有明确的场景氛围。
背景与人物协调，不出现其它无关角色。
```

景别关键词检查：特写/近景/半身/面部/头像/胸像/全身 → **全部「无」**。

### 根因链

1. `QwenAssetSceneMode` 只有 `illustration` / `general` / `three-view`，**没有 expression**。
   表情生成被迫借用 `general`（AssetGenerateModal 里 `buildQwenAssetPrompt('general', …)`）。
2. `general` 的 framing = 「构图完整，人物清晰可见，画面有明确的场景氛围」→ **零景别约束**。
3. 参考图是坐姿全身照 → Qwen 无任何「画特写」指令 → 顺着参考图构图出全身。
4. 全身塞进 1024×1024，面部占比极小 → 五官没有足够潜空间 → 表现为「模糊 + 扭曲」。

**对比 SDXL**：SDXL 侧景别由标签表达 ——
`AssetGenerateModal.getCameraDefaultForMode('single-expression')` 返回 `'portrait, looking_at_viewer'`，
经 `{camera}` 占位符注入。Qwen 下该下拉被隐藏（标签控件对自然语言无意义），
**但替代它的自然语言景别描述从未补上**。

> 这就是「换范式」最典型的坑：旧范式用**标签**表达过的维度（景别/视角/数量/画质/姿势），
> 在新范式里必须逐项找到对应的**自然语言表达**，否则该维度会静默消失。
> 单测当时只断言「无标签残留」「不等于 SDXL 模板」，完全没断言「有景别」，
> 所以测试全绿但出图是错的。

### 修复

| # | 问题 | 修复 |
|---|---|---|
| 1 | 表情无景别 | 新增 `expression` 场景：intent「表情特写图」；framing **重复强调**面部特写 + **显式否定**「不要出现角色的全身」「不要出现坐姿或站姿的完整身体」「不要照搬原图的构图」。单张/批量两条路径同步切换 |
| 2 | `general` 无景别 | framing 改为「半身景别，人物的上半身与面部清晰可见，面部表情是画面的重点」 |
| 3 | 标签泄漏（`anthro`/`female`/`golden hair`/`tall`/`athletic`） | 词典补齐 60+ 条（物种/体型/发型/服装/姿势）；补漏 `golden_hair`（用户角色卡实际用这个，原先只收了 `blonde_hair`） |
| 4 | 同义重复（`furry`+`anthro` → 「兽人形态、拟人化的兽人」） | 新增 `SYNONYM_GROUPS` 组内去重 |
| 5 | 语病「角色的带着仰慕的神情」 | 去掉 `角色的` 前缀，神态短语直接作谓语 |
| 6 | SDXL 的 `CLIP_stop_at_last_layers` 泄漏进 Qwen 请求 | `generateQwenWithReferences` 不再展开整块 `HARDWARE_OVERRIDE_SETTINGS`，剔除该键（Qwen 用 Qwen3-VL-8B，无 CLIP 层概念） |

### 验证

- `tsc --noEmit`：509 → 509（零新增）。
- `qwenPromptBuilder.test.ts` 扩到 **37 条**；新增 `expressionFramingRegression.test.ts`；
  相关 4 文件 **76 条全通过**。
- 全量 **1936 passed / 16 failed**，失败文件回到基线 6 个（零新增）。
- SDXL 分支代码零改动。

### 仍未验证（重要）

**真实出图效果没验证**（沙箱无 GPU、起不了 Electron）。提示词层面已确认正确，
但「Qwen 是否真的更重视否定句而非参考图构图」只能实跑才知道。
若用户复验仍出全身，下一手手段按优先级：
1. 加强 framing 权重（重复/前置「特写」）；
2. **把参考图先裁剪成面部特写再送入**（工程手段，不依赖模型听话）；
3. 表情场景改用 img2img（ini_latent）+ 较低 denoising，但与「参考图模式」冲突，需权衡。

## [2026-10-23 续3] 出图「糊成一团 + 绿色斑块」——采样参数污染（我上一版结论错了）

### 现象（用户截图）

v1.4.1 修完提示词后重跑「钦佩」表情，图依然烂：
- 脸部糊成白雾，只有一个眼睛轮廓可辨，鼻/嘴/下巴融成一团；
- 右侧一块**边界清晰的纯绿色不规则色块**（不属于任何正常画面元素）；
- 整体像被涂抹，雾气弥漫；
- 截图显示「携带角色特征（启用 **0/0**）」，即本次未携带任何外貌特征。

### 我的错误（必须记住）

v1.4.1 我把问题归因成「景别缺失导致出全身」，修了措辞。**这解释不了色块和结构崩坏** ——
那是采样层面的失败。我在错误的抽象层反复调文案，浪费了一轮。

> 判据：**出现边界清晰的纯色块、整体白雾涂抹、结构溶解 → 先怀疑采样器/CFG/VAE/附加模块，
> 不要继续改提示词。** 提示词只能改变「画什么」，改不了「画不画得出来」。

### 真正根因：采样参数直接套用 SDXL 设置

`generateQwenWithReferences` 原实现：

```ts
steps: options.steps ?? 25
cfg_scale: options.cfgScale ?? 2.5
sampler_name: options.sampler ?? DEFAULT_SAMPLER
scheduler: options.scheduler ?? DEFAULT_SCHEDULER
```

这些 `options.*` 全来自设置页 **SDXL 配置区**（`buildSdOptions()` 读 `sdConfig`）。
**我声称「引擎已严格隔离」，但隔离边界在采样参数上是破的。**
CFG 恰好也是 2.5 所以蒙对了，sampler/scheduler/steps 全跟着 SDXL 走。

### 为什么必然崩坏

Qwen-Image 2.1 是 **flow-matching** 架构。`backend/diffusion_engine/qwen21.py`：

```python
def set_shift(self, shift: float, width: int, height: int):
    seq_len = width * height / (16 * 16)
    shift = 0.5 + (0.9 - 0.5) * (seq_len - 256) / (8192 - 256)
    self.forge_objects.unet.model.predictor.set_parameters(shift=shift)
```

按分辨率动态重算 shift。SDXL 侧常用的 `Euler a`（祖先采样，每步注入随机噪声）或
`DPM++ 2M Karras` 用在 flow-matching 轨迹上会破坏采样路径 →
典型症状就是**糊散 + 色彩溢出成块**。

### 权威取值（Forge 源码，不是经验值）

`modules_forge/presets.py`：

```python
PresetArch.qwen21: "Euler",     # SAMPLERS
PresetArch.qwen21: "Simple",    # SCHEDULERS
PresetArch.qwen21: 32,          # STEPS
PresetArch.qwen21: 2.5,         # CFG
```

对比其他架构可看出 Qwen 的特殊性：
`sd`/`xl` → `Euler a` + `Automatic`；`flux`/`klein` → `Euler` + `Beta` + CFG 1.0；
`qwen`(1.x) → `LCM` + `Normal` + CFG 1.0；`qwen21` → `Euler` + `Simple` + CFG 2.5。

### 修复

- `qwen21ReferenceBuilder.ts` 新增单一真源：
  `QWEN21_SAMPLER='Euler'` / `QWEN21_SCHEDULER='Simple'` / `QWEN21_STEPS=32` / `QWEN21_CFG_SCALE=2.5`
  + `getQwen21SamplingParams()`（每次返回新对象，防调用方改坏）。
- `generateQwenWithReferences` 请求体**只从该真源取采样参数**，不再读任何 `options.sampler/scheduler/steps/cfgScale`。
- 日志修正：原 `生成图片请求 [qwen-reference]` 打印 `options.*`（SDXL 值），与实际生效值不符会误导排查；
  改为请求体构建后单独打印实际生效的 `sampler/scheduler/steps/cfg/size`。

### 另一个重要发现：参考图的作用机制

`qwen21.py` 的 `get_learned_conditioning_with_image()`：

```python
for image in images:
    v, r = self.encode_vision(image)   # v=RGB(送 VL), r=VAE latent
    images_vl.append(v)
    ref_latents.append(r)
dynamic_args.ref_latents = ref_latents.copy()
return self.text_processing_engine_qwen(prompt, images=images_vl)   # ← 参考图进入文本条件
```

参考图做**两件事**：① VAE 编成 `ref_latents`；② RGB 送 **Qwen3-VL 视觉编码器**并入**文本条件**。

⇒ 参考图≈**极强的提示**，不是**严格约束**。文本与参考图冲突时会照着参考图涂抹。
这是「参考图导致画面崩坏」的关键着眼点，也是后续优化方向（裁剪参考图 / 减少张数 / 调提示词冲突）。

### 验证

- `tsc --noEmit`：509 → 509（零新增）。
- `qwen21ReferenceBuilder.test.ts` 29 条（+5 条采样契约：锁定四值、禁止 `Euler a`/`DPM++`/`Karras`、
  禁止 `scheduler=Automatic`、防单一真源被改坏）。
- 相关 5 文件 **82 条全通过**；全量 **1941 passed / 16 failed**，失败文件仍为基线 6 个。

### 仍未验证（关键）

**出图质量本身没验证。** 参数已对齐官方预设，但必须实跑。
用户已选择「先关闭参考图测一次」做二分：
- 关闭后正常 → 是参考图机制问题 → 下一步做参考图裁剪成面部特写 / 减少张数；
- 关闭后仍崩 → 模型/VAE/附加模块问题 → 查模型加载日志。

## [2026-10-23 续4] 立绘裸体开关 + 采样修复获得实证

### 好消息：v1.4.2 采样参数隔离被证实有效

用户实跑全身立绘，**已能正常出图**：构图完整、风格统一、无糊团、无绿色色块。
这证实了 `Euler / Simple / 32 / 2.5`（Forge 官方 qwen21 预设）是正确的方向。
→ 「采样参数污染」这个根因判断是对的，前两版在提示词上打转确实是找错了层。

### 剩余三个问题，性质完全不同（不能一起修）

| 问题 | 性质 | 能否靠提示词修 |
|---|---|---|
| 嘴巴两侧不协调 | Qwen 对兽人「吻部(muzzle)」先验弱 | 改善空间有限 |
| 乳头像融化 | **分辨率物理限制**：1024 宽时仅 3~5px | **不能**，需局部重绘 |
| 下体没有生成 | 立绘从未声明身体状态 | **能**，已修 |

**SDXL 为什么没前两个问题**：SDXL 挂了 **ADetailer**（自动检测面部/手部区域放大重绘）。
**Qwen 路径没有任何局部重绘**，这是架构性差距，要补需要「参考图 + 局部 inpaint」，属独立功能。

### 修复：立绘裸体开关

**根因**：`illustration` 场景从未声明身体状态。三视图 nude 变体通过 `bodyState` 声明
「角色未穿任何衣物，全身裸露」—— 立绘没有这个概念。

**措辞要点（关键经验）**：只写「没穿衣服」不够，模型仍会回避生殖部位细节或自行补衣物。
必须做到三件事：
1. 显式声明**解剖结构完整、清晰呈现**（点名胸部与下体）；
2. 显式**禁止遮挡**（头发/手部/阴影）；
3. 显式**禁止添加衣物**。

落成单一真源 `NUDE_BODY_STATE`，立绘与三视图 nude 变体共用，避免两处漂移。

**另一个必要动作**：裸体时**必须过滤上装/下装/内衣特征**。
否则提示词同时出现「穿着连衣裙」与「全身裸露」，模型会在遮挡与暴露间摇摆 ——
这很可能本身就是「下体没生成」的部分表现。

**生效范围严格限定**：`nude` 只对 `illustration` 生效，`expression`/`general` 传了也被忽略（有测试守护）。
SDXL 路径零改动（其裸露由 `NUDE_FIXED_TAGS` 标签表达）。

### 新发现：特征 0/0（独立 bug，未解决）

截图显示「携带角色特征（启用 **0/0**）」，用户确认**角色卡里确实有大量特征**。

`0/0` 意味着 `effectiveTraits` 本身是空数组（不是「有特征但全被禁用」，
因为后者会显示 `0/12` 之类）。`effectiveTraits = editedTraits ?? characterTraits`，
所以是 store 里的 `characterTraits` 为空。

读代码看 store 的 `loadTraits` 是正确的；可疑点是 `AssetGenerateModal` 的守卫：

```ts
if (traitStoreCardId !== characterCardId) {
  await loadStoreTraits(characterCardId);
}
```

若 store 曾被置成同一 cardId 但 traits 为空（例如加载被打断、或 store 被部分重置），
这个守卫就会**跳过加载**，永远拿到空数组。

**待用户回传证据才能定性**：
① 素材管理 → 特征 Tab 显示的数量（判断磁盘有没有数据）
② Console 是否有 `[characterTraitStore] loadTraits` 警告
③ 生成日志里的 prompt 是否含任何外貌词

> 这一项若坐实，影响远超本次三处细节 —— **大量外观约束根本没进提示词**。

## [2026-10-23 续5] 裸体开关把兽人毛皮洗成人类皮肤（v1.4.3 回归）

### 现象

用户开启裸体开关后重新生成立绘：「身上的毛没了」。
- 头部：仍是兽人（兽耳、黑色鼻头）—— 强结构保住了；
- 身体：光滑人类皮肤 —— 弱纹理被覆盖了。

### 根因：这是我自己引入的回归

v1.4.3 的裸体声明：

> 胸部与下体都以角色设定图的**解剖结构完整**、清晰地呈现

「解剖结构」在 Qwen 语义里**强烈指向人类身体**。叠加「全身裸露」，
模型收到的是「画一个人体」的强指令。而当时特征数组为空（0/0），
**提示词里没有任何词说明「这是兽人」** —— 唯一物种线索只有参考图，被压过去了。

> 教训：**自然语言里涉及身体的强指令必须同时声明物种**，否则默认按人类处理。
> 「裸露」「解剖结构」「人体比例」这类中性词在 Qwen 里都偏人类先验。

### 修复

1. 移除人类解剖导向措辞：「解剖结构完整」→「清晰完整地呈现」。
2. 新增 `inferSpeciesCoat()`：识别 `furry`/`anthro`/`kemono`/兽人/兽耳/尾巴/中文「兽」，
   产出「兽人毛皮覆盖全身，身体是兽类躯干而不是人类皮肤…」。
3. **无物种信息兜底（关键）**：即使推断为空也要追加
   「身体的皮肤或毛皮外观必须与头部保持同一物种，**不要生成人类皮肤**」。
   特征为空的当前状态下，这条兜底是唯一的物种保护。
4. **刻意不从发色推断毛色**：首版用 `golden_hair` 生成「金色的兽人毛皮」，
   而用户卡是金色头发 + 红棕色毛皮，推断把颜色带错了。毛色是独立信息，无法安全推导。
   连带删除因此变成死代码的 `describeHairColorWord`。
5. 修句子粘连：`bodyState` 缺句末标点 → 「…与头部保持一致**全身景别**，…」。已补句号。

### 验证

- `tsc --noEmit`：509 → 509（零新增）。
- 新增 `nudeSpeciesRegression.test.ts` **12 条**：含「特征为空也必须声明同一物种」
  「不得存在无物种措辞的裸露句」「不发色推断毛色」「不粘连」。
- `qwenPromptBuilder.test.ts` 43 条；全量 **1959 passed / 16 failed**，失败文件仍为基线 6 个。

### 仍未验证

提示词层面已正确，**出图效果需用户实跑**。若仍是人皮，下一手：
① 把物种声明**前置到提示词开头**（当前 bodyState 在外貌之后，权重靠后）；
② 直接做参考图 + 局部 inpaint（工程手段，不依赖模型听话）。

### 「特征 0/0」的优先级已提升

它是本 bug 的放大器：正常情况特征里有 `furry`/`anthro`，提示词会写「兽人形态」，
与裸体声明并存即可；现在特征为空，只能靠兜底措辞硬撑。
**这个独立 bug 必须定性**，否则所有「外观相关」的修复都缺一半输入。

## [2026-10-23 续6] 切换角色后仍生成上一个角色（参考图串号）

### 现象

用户先生成 Lynne 立绘 → 关闭弹窗 → 打开另一个角色（Miif dog）生成立绘 → **出图仍是 Lynne**。
注意：这次**毛皮是有的**（v1.4.4 的物种保真生效了），但画的是错的人。

### 根因：两处状态残留，都在参考图链路上

1. **头像 data URI 跨角色残留**
   - 弹窗关闭的重置 useEffect 里**漏了** `avatarDataUri`（我加 Qwen 功能时没同步加进去）；
   - 懒加载 effect 的缓存守卫写成 `if (avatarDataUri) return` —— 读过一次就永不重读。
   - 结果：换角色后仍持有上一个角色的角色卡图片，被当作新角色的参考图送出。
2. **已上传立绘缓存无归属校验**
   - `imageCache.illustration` 是**按 assetType 分组的扁平 Record**，不带角色信息；
   - store 没切到新角色时，遍历它会把这个角色的立绘全送出去。

> 关键认知：Qwen 的参考图经 Qwen3-VL 编码成**文本条件**，是极强的身份约束。
> 一张串号图片就能盖掉写得很正确的提示词 —— 这正是「提示词是 Miif dog、画出来是 Lynne」。

### 修复

1. 关闭弹窗时归零全部参考图状态（`avatarDataUri` / `avatarSourceRef` / `manualReferences` /
   三个开关 / `illustrationNude`）。
2. 头像缓存改以**来源角色**为键：新增 `avatarSourceRef`，路径变化即丢旧图重读。
3. 抽出纯函数模块 `qwenReferenceSelection.ts`：
   - `selectQwenReferences()` 强制校验头像与立绘缓存的**归属角色**，不符一律丢弃；
   - `shouldReloadAvatar()` 替代旧守卫；
   - `buildQwenReferences` 委托它，并打印最终参考图来源。

### 为什么抽纯函数（重要工程约束）

**本仓库没有 React 测试库**（无 `@testing-library` / `jsdom`），组件内状态与副作用无法单测。
要覆盖「角色串号」这类状态回归，唯一可行路径是把判定逻辑抽成纯函数再断言。
以后遇到类似的 UI 状态 bug，都按这个模式做。

### 验证

- `tsc --noEmit` 509 → 509（零新增）。
- 新增 `qwenReferenceSelection.test.ts` **14 条**，核心两条：
  「切到 Miif dog 但头像是 Lynne 的 → 必须丢弃」「立绘缓存属于其他角色 → 跳过」。
- 全量 **1973 passed / 16 failed**，失败文件为基线 6 个。
- 期间遇到一次全量多出 `chatHistoryRagUtils` 失败，单跑 14/14 通过、复跑回到基线 →
  判定为**基线时序抖动**，不是回归（记进 MEMORY 的踩坑，避免下次误判）。

### 仍未验证

参考图归属逻辑已由单测覆盖，但**真实出图是否画对角色需用户实跑**。
已加诊断日志 `[AssetGenerateModal] Qwen 参考图: avatar(角色卡图片)` 与 `检测到角色切换`，
若仍错角色，凭这两行即可判断是归属判断失效还是引擎侧问题。

### 特征 0/0 又出现（第二张截图 Miif dog 也是 0/0）

两个角色都显示 0/0，这加强了「该角色卡在本应用 traits.json 里就是空的」这一可能 ——
角色卡自带的 tag 与本应用的「角色特征」是**两套数据**，不会自动导入。
已加日志打印加载后的真实条数，等用户回传即可定性。

## 未完成 / 待验证（最新）

- **特征 0/0 未定性** —— 已加日志，等用户回传 `特征条数`。
- **参考图角色归属修复未实跑验证** —— 单测覆盖 14 条，出图需用户验证。
- **乳头/嘴部细节**未处理，需 Qwen 侧局部重绘（独立功能）。
- 未提交（工作区），版本 **1.4.5**。git index 写不了，提交需用户在真实终端执行。
- **Electron 主进程与浏览器界面完全未验证**（沙箱禁 spawn）。
- 主进程 `generateExpression` 是否在 qwen 下正确跳过 img2img 参数，只做代码阅读确认，未实跑。
- 未提交（工作区），版本已升到 **1.4.2**。git index 写不了
  （`Unable to create .git/index.lock: Permission denied`），提交需用户在真实终端执行。

## 被否决的方案

- **在旧 `buildNLExpressionPrompt` 上改造**：它本质是「英文标签模板 + 一句 emotion」，
  换成中文也只是标签换皮，会被 spec AC-10 判为不合格。直接删掉、另建模块。
- **让 Qwen 复用 `buildAssetPromptTemplate` 的占位符替换**：同理，会在描述里留下
  `{traits}` 的标签式拼装痕迹（`a, b, c` 逗号串），不是自然语言。
- **用模块钩子 + 自写 esbuild shim 骗过 vite 加载 config**：vite 内部仍会 spawn，不可靠。
  正确解是 `--configLoader native` + threads pool（见上方「踩坑」）。
- **给 Chrome 加各种参数跑无头浏览器**：mojo 跨进程通道被操作系统级拦截，
  `--single-process`/`--no-sandbox`/`--disable-crashpad` 均无效，放弃。
