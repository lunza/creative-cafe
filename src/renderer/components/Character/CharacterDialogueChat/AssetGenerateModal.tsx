// Spec: add-asset-and-trait-management / Task 10
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Spin, Input, message } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../../Common/AppModal';
import {
  EMOTION_PRESETS,
  buildAssetPromptTemplate,
  buildExpressionGenerationPrompt,
} from './PromptBuilder';
// [2026-10-23] Qwen-Image 2.1 自然语言路径（Spec: qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75）
// 与上面的标签构建器互斥：引擎判定走 imageEngine.ts（两功能共用的单一真源），
// 提示词构建走 qwenPromptBuilder.ts（独立文件，不复用任何标签拼装规则）。
import { isNaturalLanguageEngine, isQwenImageEngine, describeImageEngine, normalizeImageEngine } from './imageEngine';
import {
  buildQwenAssetPrompt,
  buildQwenNegativePrompt,
  applyQwenStyleGuard,
  QWEN_THREE_VIEW_NEGATIVE,
  // [2026-10-23] 表情图负向结构约束（不要手部 / 不要全身），与正向 framing 配套
  QWEN_EXPRESSION_NEGATIVE,
  type QwenAssetSceneMode,
} from './qwenPromptBuilder';
// [2026-10-24] 角色「个性 / 气质」提取：把角色卡性格压缩成提示词末尾的一句短句。
// 由 qwenExpressionDemeanor（只服务表情、关键词按 Lynne 写死）泛化为通用提取，
// 并在所有图片类型（表情 / 立绘 / 三视图 / 一般图像）中注入。
import { extractPersonaCues } from './qwenPersonaCues';
// [2026-10-23] 参考图选择（纯函数，含角色归属校验，防止「生成成别的角色」）
import { selectQwenReferences } from './qwenReferenceSelection';
import { useExpressionStore } from '../../../stores/expressionStore';
import { useAssetStore } from '../../../stores/assetStore';
import { useSettingStore } from '../../../stores/settingStore';
import { useCharacterLoraStore } from '../../../stores/characterLoraStore';
import { useCharacterTraitStore } from '../../../stores/characterTraitStore';
import { SYSTEM_TRAIT_CATEGORIES, UNCATEGORIZED_CATEGORY, type CategorizedTrait, type TraitCategory } from '@shared/types';
// 【Phase 3 / L2 - conversation-mode-optimization-report】特征去重改用共享工具
import { dedupeTraitsByText } from '@shared/utils/traitDedup';
// 【Phase 3 / L3 - conversation-mode-optimization-report】SD 配置加载改用共享工具
import { loadSdWebuiConfig } from '@shared/utils/sdConfigLoader';
// 【Phase 3 / L8 - conversation-mode-optimization-report】SD 请求排队（同时最多 1 个）
import { enqueueSdRequest } from '@shared/utils/sdRequestQueue';
import type { SDWebuiConfig } from '../../../types/setting';
// [2026-10-30] 角色一致性选项类型（Spec: implement-sdxl-character-consistency-pipeline / Task 5）
import type { SdxlConsistencyOptions } from '@main/services/sdGenerationService';
import LoraSelectModal from './LoraSelectModal';
import SizeSelector from './SizeSelector';
import CameraAngleSelector from './CameraAngleSelector';
import { buildSdOptionsFromConfig } from './buildSdOptions';

/**
 * AI 素材生成弹窗（Spec: add-asset-and-trait-management / Task 10）
 *
 * 职责：
 * - 扩展自 ExpressionGenerateModal，支持四种素材类型生成：
 *   - batch-expression：批量生成 31 个预置情绪表情（沿用原 ExpressionGenerateModal 逻辑）
 *   - single-expression：生成单个情绪表情（沿用原逻辑）
 *   - illustration：生成角色立绘（full body, standing）
 *   - general：生成一般场景图像（Spec: fix-asset-trait-and-scene-defects / Task 6+7）
 *   - three-view：生成三视图（front / side / back，由 targetSlot 指定）
 * - 所有生成都自动携带角色特征（characterTraits），通过 `window.electronAPI.characterTrait.list`
 *   读取后透传到 options.characterTraits（generateExpression 与 generateTxt2Img 均读取）
 * - 生成成功后根据 mode 调用对应 store 保存：
 *   - 表情模式 → expressionStore.saveExpression
 *   - 立绘 / 一般图像 / 三视图 → assetStore.saveAsset
 *
 * 数据流：
 *   打开弹窗 → 加载 SD 设置 / 读取 characterTraits / 检测 SD 状态
 *   → 根据 mode 构建提示词模板（含 {traits} 占位符）
 *   → 用户点击「开始生成」
 *   → 按 mode 分流 IPC：
 *     - single-expression → sd.generateExpression（img2img，提取角色卡基底图变换表情）
 *     - illustration / general / three-view → sd.generateTxt2Img（纯文生图，提示词 + 角色 LoRA）
 *   → 单次模式：等待 Promise resolve，展示结果预览
 *   → 完成后调用 onGenerated?.() 通知父组件刷新
 *
 * [2026-10-24] batch-expression 已改为**渲染层逐张复用 single-expression 管线**
 * （compose 融合 + Qwen 参考图 / img2img），每张完成即写入 store 并在缩略图网格即时展示；
 * 不再监听主进程 `sd:generationProgress` / `sd:generationComplete`（该通道已删除）。
 *
 * 【重点标记 - 素材生成走 txt2img（prompt + LoRA），不走 img2img】
 * illustration / general / three-view 直接调用 sd.generateTxt2Img，完全由提示词 +
 * 角色 LoRA 驱动，不使用角色卡基底图片作为图像参考（与立绘生成行为一致）。
 * 仅 single-expression 复用 sd.generateExpression（img2img）——表情生成需在已有
 * 角色图基础上变换表情，img2img 才能保持人物一致性。两条路径均由
 * sdGenerationService 内部调用 applyTraitsAndLora 处理 {traits} 占位符 + LoRA 注入。
 *
 * 【重点标记 - 特征携带机制】
 * 组件打开时通过 `window.electronAPI.characterTrait.list(characterCardId)` 读取角色特征，
 * 存入 state。buildSdOptions 时透传到 options.characterTraits，由 sdGenerationService 内部
 * 替换提示词模板中的 {traits} 占位符（与 ExpressionGenerateModal 一致）。
 *
 * UI 风格：暗色主题 + inline styles + 项目 CSS 变量，参照 ExpressionGenerateModal。
 *
 * 【重点标记 - characterCardId vs characterCardPath】
 * 在 ExpressionGenerateModal 中 characterCardId 即角色卡 PNG 文件路径（同时用作 store key
 * 和 SD 提取基底图的源文件路径）。本组件按 Task 10 要求将两者作为独立 prop 声明以语义化区分：
 * - characterCardId：用于 expressionStore / assetStore / characterTrait.list 的 key
 * - characterCardPath：用于 sd.generateExpression 的 characterCardPath 参数
 * 实际调用方（Task 11）传入时两者通常是同一字符串。
 */

// ==================== 类型与常量（已迁至 ./assetGenerate/assetGenerateModel） ====================

import QwenReferencePanel from './assetGenerate/QwenReferencePanel';
import HeaderBar from './assetGenerate/HeaderBar';
import { SdUnavailableAlert, AdetailerWarning, IllustrationNudePanel } from './assetGenerate/AssetAlerts';
import PromptGenPanel from './assetGenerate/PromptGenPanel';
import TraitsPanel from './assetGenerate/TraitsPanel';
import BatchModePanel from './assetGenerate/BatchModePanel';
import ParamsColumn from './assetGenerate/ParamsColumn';
import StatusColumn from './assetGenerate/StatusColumn';
import { useAssetTraitEditing } from './assetGenerate/useAssetTraitEditing';
import {
  DEFAULT_SD_CONFIG,
  getConsistencyPresetDefaultForMode,
  THREE_VIEW_SLOT_LABELS,
  MODE_TITLE_MAP,
  type AssetGenerateModalProps,
  type SdStatus,
  type BatchStage,
  type SingleStage,
  type BatchProgress,
  type BatchSummary,
  type BatchItem,
} from './assetGenerate/assetGenerateModel';
import { toPngDataUrl } from '@shared/utils/imageUtils';

export type { AssetGenerateModalProps };

// ==================== 组件实现 ====================

const AssetGenerateModal: React.FC<AssetGenerateModalProps> = ({
  open,
  characterCardId,
  characterCardPath,
  characterName,
  // [2026-10-24] 角色性格 / 描述：用于 Qwen 全模式（表情/立绘/三视图/一般图像）的「个性注入」（见 personaClause）
  characterPersonality,
  characterDescription,
  mode,
  targetEmotionKey,
  targetEmotionLabel,
  targetSlot,
  onClose,
  onGenerated,
}) => {
  // ====== Store 订阅 ======
  const saveExpression = useExpressionStore(s => s.saveExpression);
  const loadExpressions = useExpressionStore(s => s.loadExpressions);
  // 订阅 manifest 以获取自定义情绪及其 AI 生成提示词（Spec: enhance-custom-emotion-system）
  const manifest = useExpressionStore(s => s.manifest);
  const saveAsset = useAssetStore(s => s.saveAsset);

  // ====== [2026-10-23] 当前生成引擎（Qwen-Image 2.1 自然语言 / SDXL 标签） ======
  // 判定语句位于下方 sdConfig 声明之后（依赖 sdConfig.modelType），此处保留设计说明索引。

  /**
   * [2026-10-23] 用户在自然语言模式下的「画面补充描述」。
   * 与标签模式下的正面提示词框职责相同，但内容语义是**自由描述**而非 tag 串：
   * 追加在自动生成的描述之后，保留用户的自然语言表达（不做标签化、不加权重）。
   */
  const [qwenExtraDescription, setQwenExtraDescription] = useState<string>('');
  // 【Spec: add-model-capability-detection-and-image-recognition / Task 7】
  // 从 settingStore 读取当前激活引擎的 capabilities.supportsVision，
  // 仅当为 true 时展示「AI 图片识别」按钮
  const setting = useSettingStore(s => s.setting);
  const activeEngine = setting?.aiEngines?.find(
    (e) => e.id === setting?.activeEngineId,
  );
  const supportsVision = activeEngine?.capabilities?.supportsVision === true;

  // 【重点标记 - 按角色独立存储 LoRA（2026-07-29 bug 修复）】
  // LoRA 配置不再从全局 setting.sdWebui.selectedLoras 读取，而是按角色卡独立存储，
  // 避免 A 角色选择的 LoRA 污染 B 角色的生成。
  const characterLoras = useCharacterLoraStore(s => s.loras);
  const loadCharacterLoras = useCharacterLoraStore(s => s.loadLoras);
  const saveCharacterLoras = useCharacterLoraStore(s => s.saveLoras);

  // 【重点标记 - 角色特征缓存 Bug 修复（2026-07-29）】
  // 原实现通过 window.electronAPI.characterTrait.list() 直接 IPC 读取（从磁盘），
  // 导致用户在特征 Tab 中 addTrait/removeTrait/updateTrait 后（仅更新 store 未持久化），
  // 生成弹窗读取到的仍是磁盘旧数据。现改为订阅 characterTraitStore，
  // 与 AssetManagerModal 特征 Tab 共享同一 store state，实时同步未保存的修改。
  // init useEffect 中仅当 store 的 currentCharacterCardId 与当前角色不一致时才 loadTraits，
  // 避免覆盖 AssetManagerModal 中已加载（可能含未保存修改）的 traits。
  const {
    traits: characterTraits,
    // 【Bug 修复 - Spec: fix-asset-trait-and-scene-defects §5.7】原订阅 customCategories（旧字段，
    // Task 4 后 store 不再写入新值），导致 renderTraitsPanel 的 allCategories 派生不包含新建的自定义分类。
    // 修复：改订阅 globalCategories（Task 4 引入的全局分类字典 state）。
    globalCategories: traitGlobalCategories,
    currentCharacterCardId: traitStoreCardId,
    // 【Spec: optimize-trait-translation-and-temp-scheme / Task 5+6】组合方案 CRUD 订阅：
    // - combinations / activeCombinationId：驱动「组合方案」下拉显示与当前激活态
    // - saveCombination：handleSaveTempScheme 调用，传入 editedTraits 快照
    // - overwriteCombination：重名时覆盖已有方案
    // - applyCombination / deleteCombination：下拉切换与「删方案」按钮调用
    combinations,
    activeCombinationId,
    saveCombination,
    overwriteCombination,
    applyCombination,
    deleteCombination,
    loadTraits: loadStoreTraits,
    setTraits: setStoreTraits,
    appearanceDescription,
  } = useCharacterTraitStore();
  // [2026-10-23] 上一行 appearanceDescription：角色外观描述（自然语言原文），
  // Qwen 自然语言路径优先使用它，标签仅作补充（Spec: qwen-image-2-1-… / AC-10）
  // TODO(perf): 整体订阅，待拆分为 selector（10 字段，>5 暂缓）

  // 提示词生成面板分类字典：系统分类 + 自定义分类 + 未分类（与特征 Tab 口径一致）
  const allTraitCategories = useMemo<TraitCategory[]>(
    () =>
      [...SYSTEM_TRAIT_CATEGORIES, ...traitGlobalCategories, UNCATEGORIZED_CATEGORY].sort(
        (a, b) => a.order - b.order,
      ),
    [traitGlobalCategories],
  );

  /**
   * [2026-10-24] 角色的「个性 / 气质」短语（来自角色性格 + 描述，≤90 字）。
   *
   * 原为表情专用的「神态基调」（demeanorClause），用户要求「切换角色卡也要自动生效」后泛化：
   * 提取逻辑不再依赖单个角色的关键词，注入范围扩展到 Qwen 的全部图片类型
   * （single-expression / batch-expression / illustration / three-view / general）。
   * 由 `buildQwenAssetPrompt` 作为**最后一句**追加（近因效应，尾部指令权重最高）；
   * 角色卡没填性格时为空串，构建器会整段省略。
   */
  const personaClause = useMemo(
    () => extractPersonaCues(characterPersonality, characterDescription),
    [characterPersonality, characterDescription],
  );

  const enabledTraitTextsRef = useRef<Array<{ text: string; weight?: number }>>([]);

  const {
    editedTraits,
    setEditedTraits,
    effectiveTraits,
    editingTraitId,
    editingText,
    setEditingText,
    addingCategoryId,
    addingText,
    setAddingText,
    promptGenInput,
    setPromptGenInput,
    promptGenResult,
    promptGenLoading,
    promptGenRagDebug,
    promptGenRagVisible,
    setPromptGenRagVisible,
    appliedPromptTraitIds,
    resetTraitEditing,
    handleResetTraits,
    handleGenerateTraitPrompts,
    handleApplyGeneratedTraits,
    handleDiscardGeneratedTraits,
    handleStartEditTrait,
    handleConfirmEditTrait,
    handleCancelEditTrait,
    handleToggleTraitEnabledLocal,
    handleDeleteTrait,
    handleUpdateTraitWeight,
    handleStartAddTrait,
    handleConfirmAddTrait,
    handleCancelAddTrait,
    handleSaveTempScheme,
    handleApplyCombination,
    handleDeleteCombination,
  } = useAssetTraitEditing({
    open,
    characterCardId,
    characterTraits,
    traitStoreCardId,
    enabledTraitTextsRef,
    combinations,
    activeCombinationId,
    saveCombination,
    overwriteCombination,
    applyCombination,
    deleteCombination,
  });

  // 【Spec: add-trait-category-grouping / Task 6】characterTraits 现已是结构化 CharacterTraitItem[]，
  // 下游 SD 生成仅拼接 enabled=true 项的 text。此处派生 enabled 特征文本数组供
  // buildSdOptions / buildExpressionGenerationPrompt / qwenPromptBuilder 共用。
  // 【临时编辑支持】改用 effectiveTraits 派生，使临时修改的 text / enabled 生效于本次生成。
  // 【裸体三视图支持】当 targetSlot 为 *-nude 时，自动过滤上装/下装/内衣分类特征，
  //   确保裸体版不携带衣物 tag（species / body / head 等基础特征保留；配饰如眼镜/首饰保留）。
  // 【重点标记 - 衣物分类拆分】原 clothing 分类已拆分为 top/bottom/accessories/underwear，
  //   裸体过滤仅覆盖 top/bottom/underwear（保留 accessories，配饰在裸体图中保留）。
  const isNudeSlot = mode === 'three-view' && !!targetSlot?.endsWith('-nude');
  /**
   * [2026-10-23] 立绘裸体开关。
   *
   * 用户实测反馈：生成角色立绘时「下体没有生成」，但期望的是裸露的角色设定图。
   * 根因：立绘场景（illustration）**从未声明身体状态**，而三视图 nude 变体会通过
   * `bodyState` 显式声明「全身裸露」—— 两者差别就在这一句，模型默认会补上衣物或回避细节。
   *
   * 设计：做成**显式开关**（默认关），与三视图的 `-nude` 槽位语义等价，不擅自替用户决定裸露。
   * 仅在立绘模式（illustration）渲染与生效，其它模式忽略。
   */
  const [illustrationNude, setIllustrationNude] = useState<boolean>(false);
  const isIllustrationNude = mode === 'illustration' && illustrationNude;
  // 裸体三视图过滤的衣物分类集合（上装/下装/内衣）；配饰（眼镜/首饰等）保留
  const NUDE_FILTER_CATEGORY_IDS = new Set(['top', 'bottom', 'underwear']);
  // 【Spec: optimize-expression-preset-prompts / Task 7】
  // 表情模式（single-expression / batch-expression）下过滤 expression 分类特征，
  // 避免与 {emotion} 占位符注入的 EMOTION_PROMPT_MAP 表情 tag 重复/冲突。
  // illustration / general / three-view 模式不受影响，expression 分类特征正常携带。
  // 注：enabledTraitTexts 为 buildSdOptions / buildEmotionPrompt / single-expression
  // 提示词构建器共用派生值，在此处统一过滤可确保所有下游消费者一致地不携带 expression 分类 tag。
  const isExpressionMode = mode === 'single-expression' || mode === 'batch-expression';
  // 【Spec: add-sdxl-prompt-weight-support / Task 3.1】enabledTraitTexts 升级为
  // Array<{ text: string; weight?: number }>，透传 weight 到下游 SD 生成管线
  // （sdGenerationService.applyTraitsAndLora 会按 weight 格式化为 (text:weight) 语法）。
  // [2026-10-23] 立绘裸体开关同样过滤衣物特征：否则提示词会同时出现「穿着连衣裙」与「全身裸露」，
  // 两者互相矛盾会让模型在遮挡/暴露之间摇摆（用户实测「下体没有生成」可能正是这种冲突的表现）。
  const shouldFilterClothing = isNudeSlot || isIllustrationNude;
  const enabledTraitTexts: Array<{ text: string; weight?: number }> = useMemo(
    () =>
      // ⚠️ 【重点标记 - SD 生成前去重】2026-08-07 用户反馈：
      // 若特征列表存在重复 tag（如两个 dog_girl），未去重直接拼接会导致 SD 对该 tag
      // 多次加权，影响生成质量。对 text 做大小写不敏感去重（保留首次出现的项，
      // 维持原有顺序），与 handleApplyGeneratedTraits 的去重 key 策略一致。
      // 同时让 baseTraits（传给 generateTraitPrompts 的 LLM 上下文）也去重，
      // 避免 LLM 因看到重复上下文而生成重复 tag。
      // 【Spec: add-sdxl-prompt-weight-support / Task 3.1】去重 key 仍为 text
      // （不带权重语法），权重不影响去重；保留首次出现项的 weight。
      // 【Phase 3 / L2 - conversation-mode-optimization-report】去重改用 shared/utils/traitDedup
      dedupeTraitsByText(
        effectiveTraits
          .filter(
            (t) =>
              t.enabled &&
              (!shouldFilterClothing || !NUDE_FILTER_CATEGORY_IDS.has(t.categoryId)) &&
              !(isExpressionMode && t.categoryId === 'expression'),
          )
          .map((t) => ({ text: t.text, weight: t.weight }))
      ),
    [effectiveTraits, shouldFilterClothing, isExpressionMode],
  );

  // 供提示词生成回调读取最新 enabledTraitTexts（通过 ref 打破声明顺序循环）
  enabledTraitTextsRef.current = enabledTraitTexts;

  /**
   * [2026-10-23] Qwen 路径专用的特征输入（**带 categoryId，且不做分类预过滤**）。
   *
   * 为什么与 `enabledTraitTexts` 分开：
   *  - `enabledTraitTexts` 是给 **SDXL** 用的：那里的语义是「把所有启用的 tag 拼进提示词」，
   *    所以要在组件层过滤衣物（裸体）与表情（避免与情绪 tag 重复）。
   *  - Qwen 的语义不同：外观类（basic/head/body）**完全不进提示词**，
   *    衣物/饰品/动作/表情/背景**各自成段**。这需要分类信息才能做，
   *    而且规则应当集中在 `qwenPromptBuilder.groupQwenTraits`（单一真源），
   *    不该在组件里再散落一份过滤逻辑。
   *
   * 因此这里只做「取启用项 + 去重 + 透传 categoryId」，分类归属完全交给 builder。
   */
  const qwenTraitInputs: Array<{ text: string; weight?: number; categoryId?: string }> = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ text: string; weight?: number; categoryId?: string }> = [];
    for (const t of effectiveTraits) {
      if (!t.enabled || !t.text) continue;
      const key = t.text.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({ text: t.text, weight: t.weight, categoryId: t.categoryId });
    }
    return out;
  }, [effectiveTraits]);

  // ====== 基础状态 ======
  /** SD WebUI 配置（来自 setting.load()） */
  const [sdConfig, setSdConfig] = useState<SDWebuiConfig>(DEFAULT_SD_CONFIG);

  // ====== [2026-10-23] 当前生成引擎（Qwen-Image 2.1 自然语言 / SDXL 标签） ======
  // Spec: qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75（AC-4 / AC-9）
  // 来源为设置页的 sdWebui.modelType（持久化配置），判定函数与对话模式共用 imageEngine.ts。
  // useQwen === true 时整个弹窗切换为自然语言形态：不渲染视角镜头标签下拉、不拼标签、
  // 提示词框展示为「画面描述」；useQwen === false 时保持原有标签控制形态不变（AC-7）。
  // [2026-11-13] MiniMax-H3 接入（Spec: integrate-minimax-h3-and-anima-image-models Task 4.3）：
  // 范式标志从 isQwenImageEngine 扩为 isNaturalLanguageEngine（Qwen ∪ MiniMax）——MiniMax 与 Qwen
  // 共享自然语言提示词路线与参考图通道（generateQwenWithReferences 在主进程按 modelType 分流）。
  // Qwen 专属逻辑（Text Encoder/VAE 挂载提示、首次生成编码器延迟等）改用下方 isQwenEngine 判断，
  // 不得套用到 MiniMax（ComfyUI 后端、无负面词、尺寸 32 对齐由主进程处理，渲染层不重复实现）。
  const useQwen = isNaturalLanguageEngine(sdConfig.modelType);
  /** [2026-11-13] 仅 Qwen-Image 2.1 生效的专属逻辑判断（区别于上方范式标志 useQwen） */
  const isQwenEngine = isQwenImageEngine(sdConfig.modelType);
  const engineLabel = describeImageEngine(sdConfig.modelType);

  // ====== [2026-10-23] Qwen-Image 2.1 原生参考图状态（Spec: qwen-image-2-1-… 续） ======
  // Qwen 与 SDXL 的根本差异：SDXL 靠 img2img「重绘」角色卡图；Qwen 有**原生参考图通道**，
  // 由引擎把参考图编码进文本条件来锁定角色身份，不需要降噪强度、不需要 ADetailer。
  // 以下状态**仅在 useQwen 为真时被读写**，SDXL 路径完全不接触，避免两条路径互相污染。
  /** 是否启用参考图（用户可关闭，退化为纯自然语言出图） */
  const [referenceEnabled, setReferenceEnabled] = useState(true);
  /** 是否把角色卡图片（头像）作为参考图 1 */
  const [useAvatarAsReference, setUseAvatarAsReference] = useState(true);
  /** 是否把已上传的立绘素材作为额外参考图 */
  const [useUploadedAssetsAsReference, setUseUploadedAssetsAsReference] = useState(false);
  /**
   * [2026-10-23] 是否把已上传的**三视图**作为参考图。
   * 用户要求：Qwen 参考图不应只有立绘，还应包含一般图像与三视图。
   * 默认开启（这是用户明确想要的来源），可在面板里关掉以节省耗时。
   */
  const [useThreeViewAsReference, setUseThreeViewAsReference] = useState(true);
  /**
   * [2026-10-23] 是否把已上传的**一般图像**作为参考图。默认开启，理由同上。
   */
  const [useGeneralAsReference, setUseGeneralAsReference] = useState(true);
  /**
   * [2026-10-23] 订阅素材缓存（而不是只在回调里 `getState()`）。
   *
   * 原实现用 `useAssetStore.getState()` 在 useMemo/回调里读缓存，组件**不会**在缓存变化时
   * 重渲染 —— 若素材是弹窗打开后才加载完的，「本次将使用 N 张参考图」会一直显示旧值，
   * 与实际送出的参考图不一致。改用 selector 订阅后计数实时准确。
   */
  const assetImageCache = useAssetStore((s) => s.imageCache);
  const assetCacheOwnerCardId = useAssetStore((s) => s.currentCharacterCardId);
  /** 用户手动追加的参考图（data URI 列表） */
  const [manualReferences, setManualReferences] = useState<string[]>([]);
  /** 角色卡图片的 data URI（懒加载，仅在 Qwen 下需要） */
  const [avatarDataUri, setAvatarDataUri] = useState<string>('');
  /**
   * [2026-10-23] 记录当前 avatarDataUri 属于**哪一个角色卡**。
   *
   * 修复「角色串号」bug：原实现的缓存守卫是 `if (avatarDataUri) return`，
   * 只要已经加载过一次就永不重读 —— 换角色后仍拿上一个角色的头像当参考图，
   * Qwen 会直接把新角色画成旧角色。
   * 现在改用「来源路径」作为缓存键：路径变了就丢弃旧图并重新读取。
   */
  const avatarSourceRef = useRef<string>('');

  /**
   * [2026-10-30] 角色一致性状态（Spec: implement-sdxl-character-consistency-pipeline / Task 5）。
   *
   * 声明位置必须在下方头像懒加载 effect 之前：该 effect 的依赖数组在渲染时立即求值，
   * 若状态声明在 effect 之后会触发 TS2448（used before declaration）。
   * 默认值：[2026-10-31] 开关固定关闭（实测开启后劣化，改为手动开启）；
   * 权重在弹窗初始化 effect 中按 sdConfig.consistencyWeight 覆盖；
   * 预设由独立 effect 按 mode 预置（getConsistencyPresetDefaultForMode）。
   */
  /** SDXL 条件通道能力（checkStatus 回传），用于降级提示与是否下发 presetId */
  const [sdConditioning, setSdConditioning] = useState<{
    sdxlIpAdapterModels: string[];
    sdxlControlNetModels: string[];
    missingSdxlModels: string[];
    fallbackReason?: string;
  } | null>(null);
  /** 角色一致性开关 / 预设 / IPA 权重 / 参考图来源 */
  // [2026-10-31] 默认关闭：实测开启后画风 / 颜色 / 人物相似度反而下降，
  // 只有用户在本弹窗主动打开时才注入 IP-Adapter / ControlNet。
  const [consistencyEnabled, setConsistencyEnabled] = useState<boolean>(false);
  const [consistencyPresetId, setConsistencyPresetId] = useState<string>('reference-fullbody');
  const [consistencyWeight, setConsistencyWeight] = useState<number>(0.7);
  const [consistencyRefSource, setConsistencyRefSource] = useState<'avatar' | 'last-generated' | 'manual'>('avatar');
  /** 手动上传的参考图（data URI） */
  const [consistencyManualRef, setConsistencyManualRef] = useState<string>('');

  /**
   * [2026-10-23] 懒加载角色卡图片为 data URI（仅 Qwen 引擎且启用头像参考时才读）。
   * SDXL 路径永不触发此副作用。
   *
   * [2026-10-30] 扩展：SDXL 角色一致性开启且参考图来源为「角色卡图片」时同样需要头像
   * （Spec: implement-sdxl-character-consistency-pipeline / Task 5）。
   */
  useEffect(() => {
    const needQwenAvatar = useQwen && referenceEnabled && useAvatarAsReference;
    const needSdxlAvatar = !useQwen && consistencyEnabled && consistencyRefSource === 'avatar';
    if (!needQwenAvatar && !needSdxlAvatar) return;
    // 读取用路径（characterCardPath 优先，通常与 characterCardId 相同）；
    // [2026-10-23] 但**归属记账一律用 characterCardId**，
    // 因为 `selectQwenReferences` 用 characterCardId 做归属比对。
    // 若两者不同（语义上允许），用 path 记账会让归属校验永远失败 → 头像被一直丢弃。
    const path = characterCardPath || characterCardId;
    const ownerCardId = characterCardId;
    if (!path || !ownerCardId) return;

    // 角色切换：旧头像属于别的角色，必须丢弃（否则会串号）
    if (avatarSourceRef.current && avatarSourceRef.current !== ownerCardId) {
      avatarSourceRef.current = '';
      setAvatarDataUri('');
    }
    // 同一角色且已加载 → 复用缓存
    if (avatarSourceRef.current === ownerCardId && avatarDataUri) return;

    let cancelled = false;
    window.electronAPI.file.readAsBase64(path)
      .then((res) => {
        if (cancelled) return;
        if (res?.success && res.data) {
          avatarSourceRef.current = ownerCardId;
          setAvatarDataUri(res.data);
        } else {
          console.warn('[AssetGenerateModal] 读取角色卡图片失败，参考图将不含头像:', res?.error);
        }
      })
      .catch((e) => {
        if (!cancelled) console.warn('[AssetGenerateModal] 读取角色卡图片异常:', e);
      });
    return () => { cancelled = true; };
  }, [
    useQwen, referenceEnabled, useAvatarAsReference, avatarDataUri, characterCardPath, characterCardId,
    // [2026-10-30] SDXL 角色一致性来源为头像时同样触发加载（Spec: Task 5）
    consistencyEnabled, consistencyRefSource,
  ]);

  /**
   * [2026-10-23] 本次生成是否会真的携带参考图。
   *
   * 用途：决定提示词要不要描述外观。
   *  - 有参考图 → 外观**完全不写进提示词**，只声明「以参考图为准」（用户实测效果更好，
   *    因为角色卡文字与角色卡图片不一定一致，写进去反而互相打架）；
   *  - 无参考图 → 必须退回特征里的外观描述，否则等于随机画一个人。
   *
   * 用纯函数 `selectQwenReferences` 计算而不是自己拼条件，保证「预览判断」与
   * 「真正送出的参考图」用的是同一套归属校验逻辑（含角色串号防护）。
   */
  const qwenReferencePreview = useMemo(() => {
    if (!useQwen) return [];
    return selectQwenReferences({
      referenceEnabled,
      useAvatarAsReference,
      useUploadedAssetsAsReference,
      useThreeViewAsReference,
      useGeneralAsReference,
      // [2026-10-23] 裸体状态传给纯函数：三视图按此挑「穿衣 / 裸体」槽位
      nude: shouldFilterClothing,
      manualReferences,
      avatarDataUri,
      avatarOwnerCardId: avatarSourceRef.current,
      currentCardId: characterCardId,
      assetCacheOwnerCardId,
      illustrationCache: (assetImageCache?.illustration || {}) as Record<string, string>,
      threeViewCache: (assetImageCache?.['three-view'] || {}) as Record<string, string>,
      generalCache: (assetImageCache?.general || {}) as Record<string, string>,
    });
  }, [
    useQwen, referenceEnabled, useAvatarAsReference, useUploadedAssetsAsReference,
    useThreeViewAsReference, useGeneralAsReference, shouldFilterClothing,
    manualReferences, avatarDataUri, characterCardId,
    assetCacheOwnerCardId, assetImageCache,
  ]);

  /** 外观是否由参考图决定（见上方说明） */
  const identityFromReference = useQwen && qwenReferencePreview.length > 0;

  /** SD WebUI 连接状态 */
  const [sdStatus, setSdStatus] = useState<SdStatus>('unknown');
  /** SD WebUI 不可用时的错误信息 */
  const [sdError, setSdError] = useState<string | null>(null);
  /** ADetailer 扩展可用性（checkStatus 返回） */
  const [adetailerAvailable, setAdetailerAvailable] = useState<boolean | null>(
    null,
  );
  /** 初始化加载中（读取设置 / 读取特征 / 检测 SD） */
  const [initializing, setInitializing] = useState<boolean>(false);

  /** 特征读取错误信息（null 表示无错误）— 仅记录 init 阶段的加载错误 */
  const [traitsError, setTraitsError] = useState<string | null>(null);
  // 【Spec: add-model-capability-detection-and-image-recognition / Task 7】
  // AI 图片识别进行中标记，控制按钮 loading 状态
  const [imageRecognizing, setImageRecognizing] = useState<boolean>(false);

  // ====== 批量模式状态（batch-expression） ======
  const [batchStage, setBatchStage] = useState<BatchStage>('idle');
  const [batchProgress, setBatchProgress] = useState<BatchProgress | null>(
    null,
  );
  const [batchSummary, setBatchSummary] = useState<BatchSummary | null>(null);
  /** [2026-10-24] 逐张条目：生成过程中即时展示已完成的表情图 */
  const [batchItems, setBatchItems] = useState<BatchItem[]>([]);
  /** [2026-10-24] 渲染层取消标志（当前表情完成后停止，不再依赖主进程取消） */
  const batchCancelRef = useRef(false);
  /** 实时统计（在 progress 事件中累计） */
  const statsRef = useRef<{ success: number; failed: number; skipped: number }>(
    {
      success: 0,
      failed: 0,
      skipped: 0,
    },
  );
  const [stats, setStats] = useState<{
    success: number;
    failed: number;
    skipped: number;
  }>({ success: 0, failed: 0, skipped: 0 });

  // ====== 单次生成状态（single-expression / illustration / general / three-view） ======
  const [singleStage, setSingleStage] = useState<SingleStage>('idle');
  /**
   * 生成图片历史（base64，含 data URI 前缀，可直接用于 <img src>）。
   * 每次生成成功追加一张，支持上一张/下一张浏览。关闭弹窗时清空。
   */
  const [generatedImages, setGeneratedImages] = useState<string[]>([]);
  /** 当前预览的图片在 generatedImages 中的索引（-1 = 无图片） */
  const [currentImageIndex, setCurrentImageIndex] = useState<number>(-1);
  /** 当前预览的图片（派生值，兼容旧代码中所有引用 generatedImage 的位置） */
  const generatedImage = generatedImages[currentImageIndex] ?? null;
  /** 单次生成的错误信息 */
  const [singleError, setSingleError] = useState<string | null>(null);
  /**
   * [2026-10-24] 每张生成图**实际发给出图引擎的最终提示词**（与 generatedImages 一一对齐）。
   * 用户要求：「在生成图片完毕后的下方展示最终发给 qwen-image 的提示词，我要检查」。
   * Qwen 路径下这是四步管线第 ③ 步（AI 融合）的产物，不是用户编辑框里的原始画面描述。
   */
  const [sentPrompts, setSentPrompts] = useState<string[]>([]);
  /** 当前预览图对应的最终提示词（派生值，随上一张 / 下一张联动） */
  const currentSentPrompt = sentPrompts[currentImageIndex] ?? '';
  /**
   * [2026-10-24] 每张生成图**实际使用的 seed**（与 generatedImages 一一对齐）。
   * 用户实测「seed 值对角色素材图片的生成影响甚远」，固定 seed 可稳定画风。
   * 请求 seed=-1（随机）时由 Forge 抽值，实际值经响应 `info.seed` 回传；
   * 解析失败 / 该路径未回传时为 undefined（不伪造，UI 明确提示）。
   */
  const [sentSeeds, setSentSeeds] = useState<Array<number | undefined>>([]);
  /** 当前预览图对应的 seed（派生值，随上一张 / 下一张联动） */
  const currentSentSeed = sentSeeds[currentImageIndex];
  /**
   * [2026-10-24] 本次生成将发送的 seed：-1 = 随机（沿用 Forge 语义）。
   * 初始值在弹窗打开时从 `{userData}/data/character-assets/<hash>/generation-settings.json`
   * 读取（按角色卡隔离），用户可在参数栏手动指定 / 恢复随机。
   */
  const [seed, setSeed] = useState<number>(-1);
  /** 保存固定 seed 的请求进行中（防重复点击） */
  const [savingSeed, setSavingSeed] = useState<boolean>(false);
  // [2026-10-25] 反馈驱动重生成：弹窗开关 / 用户反馈文本 / AI 修正进行中
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  /**
   * [2026-10-25] AI 基于用户反馈修正出的提示词。一次性使用：
   * 下一次 handleSingleGenerate 优先用它（并跳过第 ③ 步融合，否则融合会按角色资料重写整段、
   * 把刚修正的细节抹掉），读取后立即清空，不影响之后的普通生成。
   */
  const feedbackPromptRef = useRef<string | null>(null);
  /** 可编辑的正面提示词（用户可修改后再生） */
  const [positivePrompt, setPositivePrompt] = useState<string>('');
  /** 可编辑的负面提示词（用户可修改后再生） */
  const [negativePrompt, setNegativePrompt] = useState<string>('');
  /** LoRA 选择弹窗开关（Spec: add-lora-model-selection / Task 5） */
  const [loraModalOpen, setLoraModalOpen] = useState(false);

  /**
   * 用户自定义输出尺寸（2026-07-29 新增）
   *
   * 每次生成独立应用，不写入全局设置。初始值从 sdConfig.txt2imgWidth/Height 读取（默认 1024×1024），
   * 弹窗关闭时重置为默认值。buildSdOptions 时同时传递 txt2imgWidth/Height（txt2img 路径）
   * 和 width/height（img2img 路径覆盖宽高比推导）。
   */
  const [selectedSize, setSelectedSize] = useState<{ width: number; height: number }>({
    width: 1024,
    height: 1024,
  });

  /**
   * 视角镜头选择（2026-08-06 新增，2026-08-06 重构为按模式默认值）
   *
   * 用户通过 CameraAngleSelector 下拉选择 SDXL/Pony 视角镜头标签（如 from above / wide shot /
   * dutch angle），选中后通过 {camera} 占位符注入到正面提示词模板（由 applyTraitsAndLora 替换）。
   *
   * 【2026-08-06 重构 - 模式默认值注入】
   * 立绘 / 表情模板已移除写死的视角 tag（full body / portrait / looking at viewer），
   * 改为弹窗打开时按模式初始化默认值（getCameraDefaultForMode），用户可改选/加选/清空。
   * 这样避免「写死 tag + 用户选同类 tag」的冲突（如 full body + close-up 自相矛盾）。
   *
   * - 空字符串表示未选择，{camera} 占位符替换为空串并清理多余逗号
   * - 立绘 / 表情（SDXL）/ 一般图像模板含 {camera} 占位符；三视图不含（视角程序化，不渲染下拉）
   * - [2026-10-23] Qwen-Image 2.1 下整个下拉不渲染（视角由自然语言描述表达）
   * - 每次生成独立应用，不写入全局设置；弹窗关闭时重置为空字符串；模式切换时重置为新模式默认值
   */
  const [selectedCameraAngle, setSelectedCameraAngle] = useState<string>('');

  /**
   * 按生成模式返回视角镜头默认值（2026-08-06 重构新增）。
   *
   * 立绘 / 表情模板已移除写死的视角 tag，改为由此函数提供模式默认值，
   * 弹窗打开 / 模式切换时初始化 selectedCameraAngle。
   *
   * - illustration（立绘）：'full body'（立绘语义核心，用户可改 upper body 等）
   * - single-expression / batch-expression（表情）：'portrait, looking at viewer'
   *   （表情默认面部特写 + 看镜头，用户可加选 from above 等）
   * - general（一般图像）：'' 无默认（用户自由选）
   * - three-view（三视图）：'' 无默认（视角程序化，下拉不渲染）
   *
   * 注意：[2026-10-23] Qwen-Image 2.1 下视角镜头下拉不渲染，本默认值对该引擎无效（no-op）。
   */
  const getCameraDefaultForMode = (m: typeof mode): string => {
    switch (m) {
      case 'illustration':
        return 'full_body';
      case 'single-expression':
      case 'batch-expression':
        return 'portrait, looking_at_viewer';
      case 'general':
      case 'three-view':
      default:
        return '';
    }
  };

  // ====== 视角镜头默认值初始化（弹窗打开 + 模式切换时重置为模式默认值） ======
  // 【2026-08-06 重构】立绘/表情模板移除写死视角 tag 后，需在弹窗打开/模式切换时
  // 自动初始化 selectedCameraAngle 为模式默认值，确保不调整时行为等价于原写死 tag。
  // 用户可手动改选/加选/清空；模式切换时重置（各模式视角语义不同，不跨模式保留）。
  useEffect(() => {
    if (!open) return;
    setSelectedCameraAngle(getCameraDefaultForMode(mode));
    // 仅依赖 open / mode：弹窗打开或模式切换时触发，用户手动调整不触发
  }, [open, mode]);

  // ====== 场景预设按生成模式预置（弹窗打开 + 模式切换时重置） ======
  // [2026-10-31] 预设与生成功能强绑定，改由各 mode 内置默认值决定，
  // 不再从全局设置（SDWebuiConfig.consistencyPreset 已移除）读取。
  useEffect(() => {
    if (!open) return;
    setConsistencyPresetId(getConsistencyPresetDefaultForMode(mode));
  }, [open, mode]);

  // ====== 初始化加载（open 时拉取 SD 配置 / 读取特征 / 检测 SD 状态） ======
  useEffect(() => {
    if (!open || !characterCardId) return;

    let cancelled = false;
    setInitializing(true);
    setSdStatus('checking');
    setSdError(null);
    setAdetailerAvailable(null);
    setTraitsError(null);

    (async () => {
      try {
        // 1. 加载 SD 设置
        // 【Phase 3 / L3 - conversation-mode-optimization-report】改用 shared/utils/sdConfigLoader
        let config: SDWebuiConfig = DEFAULT_SD_CONFIG;
        const loadedSdConfig = await loadSdWebuiConfig();
        if (Object.keys(loadedSdConfig).length > 0) {
          config = { ...DEFAULT_SD_CONFIG, ...loadedSdConfig };
        }
        if (cancelled) return;
        setSdConfig(config);

        // 初始化用户自定义尺寸：从设置默认值读取（2026-07-29 新增）
        setSelectedSize({
          width: config.txt2imgWidth ?? 1024,
          height: config.txt2imgHeight ?? 1024,
        });

        // [2026-10-30] 初始化角色一致性默认值；权重仍读设置（0.7 兜底）
        // Spec: implement-sdxl-character-consistency-pipeline / Task 5
        // [2026-10-31] 开关固定为关闭，不再读设置：实测开启后画风 / 颜色 / 人物相似度反而下降。
        // 场景预设也由独立 effect 按 mode 预置（getConsistencyPresetDefaultForMode）。
        setConsistencyEnabled(false);
        setConsistencyWeight(
          typeof config.consistencyWeight === 'number' ? config.consistencyWeight : 0.7,
        );

        // 2. 读取角色特征（Spec: add-asset-and-trait-management / Task 10）
        // 【重点标记 - 角色特征缓存 Bug 修复（2026-07-29）】
        // 改为订阅 characterTraitStore（与 AssetManagerModal 特征 Tab 共享 state），
        // 仅当 store 未加载当前角色的 traits 时才从磁盘读取，
        // 避免覆盖 AssetManagerModal 中已加载（可能含未保存修改）的 traits。
        try {
          if (traitStoreCardId !== characterCardId) {
            await loadStoreTraits(characterCardId);
          }
          if (cancelled) return;
          setTraitsError(null);
        } catch (e) {
          if (cancelled) return;
          console.warn('[AssetGenerateModal] 读取角色特征失败:', e);
          setTraitsError(
            e instanceof Error ? e.message : '读取角色特征失败',
          );
        }

        // 【重点标记 - 按角色独立存储 LoRA（2026-07-29 bug 修复）】
        // 读取当前角色卡专属的 LoRA 配置，替代全局 setting.sdWebui.selectedLoras。
        // 这是修复"A角色LoRA污染B角色"bug 的关键：每个角色维护独立的 LoRA 列表。
        try {
          await loadCharacterLoras(characterCardId);
        } catch (e) {
          console.warn('[AssetGenerateModal] 读取角色 LoRA 失败:', e);
        }

        // [2026-10-24] 读取该角色卡保存的固定 seed（-1 = 随机）。
        // 与 LoRA 一样按角色卡隔离存储，用于「挑到满意画风后固定下来」。
        try {
          const genSettings = await window.electronAPI.asset.getGenerationSettings({
            characterCardId,
          });
          if (cancelled) return;
          setSeed(genSettings?.seed ?? -1);
        } catch (e) {
          if (cancelled) return;
          console.warn('[AssetGenerateModal] 读取生成设置(seed)失败:', e);
          setSeed(-1);
        }

        // 3. 检测 SD WebUI 状态（含 ADetailer 可用性检测）
        try {
          // [2026-11-13] 引擎感知的状态探测（Spec: integrate-minimax-h3-and-anima-image-models Task 4.3/4.4）：
          // minimax-h3 走 ComfyUI /system_stats（Forge endpoint 无关，旧引擎逻辑不变）；
          // anima 额外带 checkpoint 供主进程校验模型在列。
          const initEngine = normalizeImageEngine(config.modelType);
          const statusInput =
            initEngine === 'minimax-h3'
              ? {
                  endpoint: config.minimaxComfyUrl || 'http://127.0.0.1:8188',
                  modelType: initEngine,
                  minimaxComfyUrl: config.minimaxComfyUrl || 'http://127.0.0.1:8188',
                }
              : initEngine === 'anima'
                ? {
                    endpoint: config.endpoint,
                    modelType: initEngine,
                    animaCheckpoint: config.animaCheckpoint,
                  }
                : config.endpoint;
          const statusResult = await window.electronAPI.sd.checkStatus(statusInput);
          if (cancelled) return;
          if (statusResult?.available) {
            setSdStatus('available');
            setAdetailerAvailable(statusResult.adetailerAvailable ?? false);
            // [2026-10-30] 记录 SDXL 条件通道能力（用于降级提示 + 是否下发 presetId）
            // Spec: implement-sdxl-character-consistency-pipeline / Task 5
            setSdConditioning(statusResult.conditioning ?? null);
          } else {
            setSdStatus('unavailable');
            setSdError(statusResult?.error || '未知错误');
          }
        } catch (e) {
          if (cancelled) return;
          setSdStatus('unavailable');
          setSdError(e instanceof Error ? e.message : String(e));
        }
      } finally {
        if (!cancelled) setInitializing(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, characterCardId, loadCharacterLoras, traitStoreCardId, loadStoreTraits]);

  // ====== 初始化时构建提示词预览 + 可编辑提示词（非 batch 模式） ======
  useEffect(() => {
    if (!open) return;

    // batch-expression 模式不在此处构建（在 handleBatchStart 中按情绪循环构建）
    if (mode === 'batch-expression') {
      setPositivePrompt('');
      setNegativePrompt('');
      return;
    }

    // single-expression 模式：根据 modelType 选择 NL / tag 风格提示词构建器
    if (mode === 'single-expression') {
      if (!targetEmotionKey) {
        setPositivePrompt('');
        setNegativePrompt('');
        return;
      }
      const preset = EMOTION_PRESETS.find((e) => e.key === targetEmotionKey);
      const customLabel = targetEmotionLabel || preset?.label;
      // 查找自定义情绪的 AI 生成提示词（Spec: enhance-custom-emotion-system）
      const customEmotion = manifest?.customEmotions?.find((e) => e.key === targetEmotionKey);
      const customPrompts = customEmotion?.prompts;
      // 【2026-10-23】引擎分支（Spec: qwen-image-2-1-… / TR-5.1）
      // qwen   → 自然语言表情描述（buildQwenAssetPrompt 的 expression 场景 + 情绪段）
      // 标签   → 原有 SDXL tag 构建（buildExpressionGenerationPrompt），行为不变
      // 【2026-10-23 修复】原为 'general' 场景，其 framing 完全不含景别约束，
      // 导致 Qwen 照抄参考图（角色卡全身坐姿照）生成全身图、面部占比过小显得模糊。
      // 现改用独立的 'expression' 场景，显式约束为面部特写。
      if (useQwen) {
        setPositivePrompt(
          buildQwenAssetPrompt(
            'expression',
            {
              characterName,
              // [2026-10-23] Qwen 改用带 categoryId 的输入：外观类由 builder 丢弃，
              // 外观以参考图为准（identityFromReference）。
              traits: qwenTraitInputs,
              appearanceDescription,
              identityFromReference,
              emotionKey: targetEmotionKey,
              emotionLabel: customLabel,
              extraDescription: qwenExtraDescription,
              // [2026-10-24] 角色个性：作为提示词最后一句（表情模式表现为「神态基调」）
              personaClause,
            },
          ),
        );
        setNegativePrompt(
          // [2026-10-23] 表情图额外排除手部与全身构图（参考图是全身照，模型会顺着画手）
          buildQwenNegativePrompt(QWEN_EXPRESSION_NEGATIVE, sdConfig.customNegativePrompt),
        );
        return;
      }
      const { prompt, negativePrompt: neg } = buildExpressionGenerationPrompt(
        targetEmotionKey,
        {
          positivePromptTemplate: sdConfig.positivePromptTemplate,
          customNegativePrompt: sdConfig.customNegativePrompt,
          customLabel,
          customPrompts: customPrompts
            ? { positive: customPrompts.positive, negative: customPrompts.negative }
            : undefined,
          characterTraits: enabledTraitTexts,
        },
      );
      setPositivePrompt(prompt);
      setNegativePrompt(neg);
      return;
    }

    // illustration / general / three-view 模式
    // 【2026-10-23】引擎分支（Spec: qwen-image-2-1-… / TR-6.1 / TR-7.1）
    // qwen → 完整中文自然语言描述（含构图/景别/背景 + 角色外貌 + 用户补充）
    // 标签 → 原有 buildAssetPromptTemplate 模板（含 {traits} / {camera} 占位符），行为不变
    if (useQwen) {
      const qwenMode = mode as QwenAssetSceneMode;
      setPositivePrompt(
        buildQwenAssetPrompt(
          qwenMode,
          {
            characterName,
            // [2026-10-23] Qwen 改用带 categoryId 的输入：外观类（basic/head/body）由 builder 丢弃，
            // 衣物/饰品/动作/表情/背景分别成段；外观以参考图为准（identityFromReference）。
            traits: qwenTraitInputs,
            appearanceDescription,
            identityFromReference,
            extraDescription: qwenExtraDescription,
            // 立绘/一般图像/三视图不描写情绪（情绪属于表情场景）。
            // 表情分类的特征改为在 builder 内按场景决定是否使用（不再依赖组件预过滤）。
            includeEmotion: false,
            // [2026-10-23] 立绘裸体开关：仅 illustration 场景消费（见 buildQwenSceneSpec）
            nude: isIllustrationNude,
            // [2026-10-24] 角色个性：立绘/一般图像/三视图同样注入（措辞由 builder 按场景选择）。
            // 三视图会附带「表情保持平静中性」，避免情绪化影响后续参考。
            personaClause,
          },
          targetSlot,
        ),
      );
      setNegativePrompt(
        buildQwenNegativePrompt(
          mode === 'three-view' ? QWEN_THREE_VIEW_NEGATIVE : undefined,
          sdConfig.customNegativePrompt,
        ),
      );
      return;
    }

    // 标签模式：构建素材提示词模板
    const template = buildAssetPromptTemplate(mode, targetSlot);
    // 负面提示词：用户自定义优先；否则使用默认
    // 【2026-08-06 标签库审计】多词 tag 改为下划线版本（与 PromptBuilder.baseNegative 同步）
    const baseNegative =
      'deformed, ugly, bad_anatomy, multiple_faces, text, watermark, low quality, blurry, mutated_hands, extra_digits, missing_fingers, bad_proportions';
    const userNegative = (sdConfig.customNegativePrompt && sdConfig.customNegativePrompt.trim()) || '';
    // 【2026-08-06 三视图多角色 bug 修复】三视图专属负面约束
    // 原正面模板含 `character sheet` 导致模型生成多视角/多服装 collage（主视图+上半身+特写，或穿衣/不穿衣左右布局）。
    // 已从正面模板移除 character sheet 并加 solo，此处再追加负面约束强化单角色单视角：
    // multiple views / multiple characters / split screen / collage / character sheet / 2girls / 3girls
    // 无论用户是否自定义负面，三视图模式都追加此约束（bug 修复优先于用户配置的完全自由）。
    // 【2026-08-06 标签库审计】多词 tag 改下划线 + character sheet → model_sheet（Danbooru 标准名）
    // 删除 multiple characters（不在标签库，已有 multiple_girls/boys 替代）
    const threeViewExtraNegative =
      'multiple_views, multiple_girls, multiple_boys, split_screen, collage, model_sheet, 2girls, 3girls';
    let finalNegative = userNegative || baseNegative;
    if (mode === 'three-view') {
      finalNegative = `${finalNegative}, ${threeViewExtraNegative}`;
    }
    setPositivePrompt(template);
    setNegativePrompt(finalNegative);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    mode,
    targetEmotionKey,
    targetEmotionLabel,
    targetSlot,
    sdConfig.positivePromptTemplate,
    sdConfig.customNegativePrompt,
    sdConfig.modelType,
    enabledTraitTexts,
    manifest,
    // [2026-10-23] 引擎切换 / 补充描述变更时重新构建（自然语言路径专用依赖）
    useQwen,
    characterName,
    qwenExtraDescription,
    // [2026-10-24] 个性变化（换角色卡 / 编辑性格）时重建提示词
    personaClause,
  ]);

  // ====== 重置状态（关闭时） ======
  useEffect(() => {
    if (!open) {
      setBatchStage('idle');
      setBatchProgress(null);
      setBatchSummary(null);
      // [2026-10-24] 批量逐张条目与取消标志一并复位
      setBatchItems([]);
      batchCancelRef.current = false;
      setStats({ success: 0, failed: 0, skipped: 0 });
      statsRef.current = { success: 0, failed: 0, skipped: 0 };
      setSingleStage('idle');
      setGeneratedImages([]);
      setCurrentImageIndex(-1);
      // [2026-10-24] 与图片历史同步清空最终提示词
      setSentPrompts([]);
      // [2026-10-24] 同步清空 seed 历史；发送用 seed 回到随机（下次打开会重新读取角色卡设置）
      setSentSeeds([]);
      setSeed(-1);
      setSingleError(null);
      setPositivePrompt('');
      setNegativePrompt('');
      // [2026-10-23] 关闭时清空自然语言补充描述，避免下次打开残留上一次的画面上文
      setQwenExtraDescription('');
      // 【角色特征缓存 Bug 修复】不再 reset characterTraits — 改为订阅 characterTraitStore，
      // store state 由 AssetManagerModal 管理，此处不应清空（避免影响其他订阅者）
      setTraitsError(null);
      setAdetailerAvailable(null);
      setImageRecognizing(false);
      // 重置自定义尺寸为默认值（2026-07-29 新增）
      setSelectedSize({ width: 1024, height: 1024 });
      // 重置视角镜头选择为空（2026-08-06 新增）
      setSelectedCameraAngle('');
      // 【临时编辑态 + 提示词生成面板】关闭弹窗时丢弃工作副本与编辑态，下次打开重新从 store 同步
      resetTraitEditing();
      // ====== [2026-10-23 修复 - 角色串号] 清理 Qwen 参考图相关状态 ======
      // 用户实测 bug：先生成 Lynne 立绘，关闭弹窗，再打开另一个角色（Miif dog）生成，
      // 结果出图仍是 Lynne。根因就是这里遗漏了 avatarDataUri：
      //  - 关闭弹窗时未清空 → 仍持有 Lynne 的角色卡图片；
      //  - 头像懒加载 effect 里有 `if (avatarDataUri) return` 的缓存守卫
      //    → 换角色后**不会重新读取**，直接把 Lynne 的图当作参考图送进 Qwen；
      //  - Qwen 的参考图是极强的身份约束 → 画出来就是 Lynne。
      // 这些状态都必须随角色切换归零。
      setAvatarDataUri('');
      avatarSourceRef.current = '';
      setManualReferences([]);
      setReferenceEnabled(true);
      setUseAvatarAsReference(true);
      setUseUploadedAssetsAsReference(false);
      // [2026-10-23] 新增的三视图/一般图像来源一并归位到默认（开启），
      // 避免上一个角色关掉的开关静默影响下一个角色
      setUseThreeViewAsReference(true);
      setUseGeneralAsReference(true);
      setIllustrationNude(false);
    }
  }, [open, resetTraitEditing]);

  // [2026-10-24] 已移除「卸载时清理 sd 进度监听器」的 effect：
  // 批量生成改为渲染层自行逐张生成并维护进度，主进程 sd:generationProgress 事件通道已删除。

  // ====== 构建单个情绪的 prompt + negativePrompt（批量模式使用） ======
  const buildEmotionPrompt = useCallback(
    (emotionKey: string, label?: string) => {
      // 查找自定义情绪的 AI 生成提示词（Spec: enhance-custom-emotion-system）
      const customEmotion = manifest?.customEmotions?.find((e) => e.key === emotionKey);
      const customPrompts = customEmotion?.prompts;
      // [2026-10-23] 引擎分支（Spec: qwen-image-2-1-… / TR-5.1）
      // 自然语言路径：每个情绪产出一段中文描述；标签路径：保持原有 tag 构建不变。
      // 【2026-10-23 修复】批量表情同样改用 'expression' 场景（面部特写），与单张表情保持一致。
      if (useQwen) {
        return {
          key: emotionKey,
          prompt: buildQwenAssetPrompt('expression', {
            characterName,
            // [2026-10-23] 同单张表情：外观以参考图为准，特征按分类成段
            traits: qwenTraitInputs,
            appearanceDescription,
            identityFromReference,
            emotionKey,
            emotionLabel: label,
            // [2026-10-24] 与单张表情共用同一角色个性，保证批量结果也带角色性格
            personaClause,
          }),
          // [2026-10-23] 与单张表情一致：排除手部与全身构图
          negativePrompt: buildQwenNegativePrompt(QWEN_EXPRESSION_NEGATIVE, sdConfig.customNegativePrompt),
        };
      }
      const { prompt, negativePrompt: neg } = buildExpressionGenerationPrompt(emotionKey, {
        positivePromptTemplate: sdConfig.positivePromptTemplate,
        customNegativePrompt: sdConfig.customNegativePrompt,
        customLabel: label,
        customPrompts: customPrompts
          ? { positive: customPrompts.positive, negative: customPrompts.negative }
          : undefined,
        characterTraits: enabledTraitTexts,
      });
      return { key: emotionKey, prompt, negativePrompt: neg };
    },
    [sdConfig.positivePromptTemplate, sdConfig.customNegativePrompt, sdConfig.modelType, enabledTraitTexts, manifest, useQwen, characterName, appearanceDescription, personaClause],
  );

  // ====== 构建 SD 生成选项（传给 IPC 的 options 字段） ======
  // 【重点标记 - 特征携带机制】透传 characterTraits 到 options，
  // 由 sdGenerationService.generateExpression 内部替换 {traits} 占位符
  // 【Spec: add-trait-category-grouping / Task 6】characterTraits 改为传 enabled=true 项的 text 扁平化 string[]
  //

  const buildSdOptions = useCallback(() => {
    return buildSdOptionsFromConfig({
      sdConfig,
      enabledTraitTexts,
      effectiveTraits,
      characterLoras,
      selectedSize,
      selectedCameraAngle,
    });
  }, [sdConfig, enabledTraitTexts, effectiveTraits, characterLoras, selectedSize, selectedCameraAngle]);

  /**
   * [2026-10-30] 构建 SDXL 角色一致性选项（Spec: implement-sdxl-character-consistency-pipeline / Task 5）。
   *
   * 关键语义：
   *  - 关闭 / Qwen 引擎时返回 undefined —— JSON 序列化会丢弃 consistency 键，请求体与改造前逐字一致；
   *  - 本机没有 SDXL 版 IP-Adapter 模型（降级）时**不下发 presetId**：后端会按预设的
   *    denoisingStrength 覆盖 img2img 现有降噪强度，降级时只保留参考图 + 权重 + seedLock。
   */
  const buildConsistencyOptions = useCallback((): SdxlConsistencyOptions | undefined => {
    if (useQwen || !consistencyEnabled) return undefined;
    const ref =
      consistencyRefSource === 'avatar'
        ? avatarDataUri
        : consistencyRefSource === 'last-generated'
        ? generatedImages[generatedImages.length - 1] ?? ''
        : consistencyManualRef;
    const refs = ref ? [ref] : [];
    const hasSdxlIpa = (sdConditioning?.sdxlIpAdapterModels.length ?? 0) > 0;
    return {
      enabled: true,
      referenceImages: refs,
      // 降级（无 SDXL IPA 模型）时不传 presetId，避免预设的 denoise 覆盖 img2img 现有降噪强度
      ...(hasSdxlIpa ? { presetId: consistencyPresetId } : {}),
      ipAdapter: { weight: consistencyWeight },
      seedLock: seed !== -1,
    };
  }, [
    useQwen, consistencyEnabled, consistencyRefSource, avatarDataUri, generatedImages,
    consistencyManualRef, sdConditioning, consistencyPresetId, consistencyWeight, seed,
  ]);

  // ====== 保存生成的素材（非表情模式） ======
  // 【重点标记 - assetId 生成规则】
  // - illustration: ill_{timestamp}（每次生成独立 ID，允许保存多个立绘）
  // - general: gen_{timestamp}（每次生成独立 ID，允许保存多个一般图像）
  // - three-view: 直接使用 targetSlot（front/side/back）作为 ID 与 slot，
  //   保存时会覆盖同槽位的旧图（与三视图槽位语义一致）
  const handleAssetSave = useCallback(
    async (
      assetType: 'illustration' | 'general' | 'three-view',
      imageBase64: string,
      slot?: 'front' | 'side' | 'back' | 'front-nude' | 'side-nude' | 'back-nude',
    ): Promise<{ success: boolean; error?: string }> => {
      if (!characterCardId) {
        return { success: false, error: '未指定角色卡 ID' };
      }

      let assetId: string;
      if (assetType === 'illustration') {
        assetId = `ill_${Date.now()}`;
      } else if (assetType === 'general') {
        assetId = `gen_${Date.now()}`;
      } else if (assetType === 'three-view') {
        // 三视图以 targetSlot 作为 assetId 与 slot，覆盖式更新
        if (!slot) {
          return { success: false, error: '三视图模式未指定槽位' };
        }
        assetId = slot;
      } else {
        return { success: false, error: `未知素材类型: ${assetType}` };
      }

      const result = await saveAsset({
        characterCardId,
        assetType,
        assetId,
        imageBase64,
        slot,
      });

      return result;
    },
    [characterCardId, saveAsset],
  );

  // ====== 批量生成：开始（batch-expression 模式） ======
  /**
   * [2026-10-24] 批量生成改为**逐张复用「单个表情」的生成管线**。
   *
   * 旧实现：一次 IPC `sd:generateAllExpressions` 交给主进程循环（img2img + ADetailer），
   * 与单张表情的 Qwen 四步管线（提取画面描述 → AI 分析参考图+角色+性格 → AI 融合 →
   * Qwen 出图）完全脱节，且生成过程中看不到已完成的图。
   *
   * 新实现（对齐用户要求「同步当前单个表情的生成逻辑」「全选生成」「生成中能看到已生成表情」）：
   *   - 全选 = 全部预置情绪 + 全部自定义情绪，一次性排队生成；
   *   - 每张都走与 handleSingleGenerate 相同分支（Qwen：compose 融合 + 参考图 + 画风锁 + seed；
   *     非 Qwen：generateExpression img2img），成功后立即 saveExpression 落盘；
   *   - 每张完成即刷新 `batchItems` 缩略图与 store，无需等全部结束；
   *   - 取消为渲染层标志位，当前这张生成完即停止。
   */
  const handleBatchStart = useCallback(async () => {
    if (!characterCardId || !characterCardPath) {
      message.warning('未选择角色卡');
      return;
    }
    if (sdStatus !== 'available') {
      message.error('SD WebUI 不可用，无法开始生成');
      return;
    }

    // 全选：预置 31 个 + 自定义情绪（Spec: enhance-custom-emotion-system）
    const customEmotions = manifest?.customEmotions ?? [];
    const targets: Array<{ key: string; label: string; isCustom: boolean }> = [
      ...EMOTION_PRESETS.map(({ key, label }) => ({ key, label, isCustom: false })),
      ...customEmotions.map(({ key, label }) => ({ key, label, isCustom: true })),
    ];
    if (targets.length === 0) {
      message.warning('没有可生成的情绪');
      return;
    }

    batchCancelRef.current = false;
    statsRef.current = { success: 0, failed: 0, skipped: 0 };
    setStats({ success: 0, failed: 0, skipped: 0 });
    setBatchProgress(null);
    setBatchSummary(null);
    setBatchItems(
      targets.map((t) => ({ key: t.key, label: t.label, status: 'pending' })),
    );
    setBatchStage('generating');

    // 参考图只构建一次（同一角色、同一套勾选），避免每张重复计算
    const qwenRefs = useQwen ? buildQwenReferences() : [];
    const qwenReferences = qwenRefs.map((r) => r.base64);

    let success = 0;
    let failed = 0;
    let cancelled = 0;

    for (let i = 0; i < targets.length; i += 1) {
      if (batchCancelRef.current) {
        cancelled = targets.length - i;
        break;
      }
      const target = targets[i];
      setBatchProgress({
        current: i + 1,
        total: targets.length,
        emotionKey: target.key,
        status: 'generating',
      });
      setBatchItems((prev) =>
        prev.map((it) =>
          it.key === target.key ? { ...it, status: 'generating', error: undefined } : it,
        ),
      );

      try {
        const built = buildEmotionPrompt(target.key, target.label);
        let promptToUse = built.prompt;
        let negativePromptToUse = built.negativePrompt;

        let result: {
          success: boolean;
          imageBase64?: string;
          error?: string;
          warning?: string;
          seed?: number;
        };

        if (useQwen) {
          // 与单张表情一致：Qwen 四步管线（分析与融合失败仅降级，不阻断出图）
          try {
            const composed = await window.electronAPI.characterForm.compose({
              characterCardId,
              characterName,
              basePrompt: promptToUse,
              referenceImages: qwenReferences,
              // [2026-10-25] 仅一般图像允许 AI 润色用户的简略描述（背景 / 动作 / 表情）
              allowEnrich: mode === 'general',
            });
            if (composed?.success && composed.prompt) {
              promptToUse = composed.prompt;
            } else {
              console.warn(
                '[AssetGenerateModal] 批量表情提示词融合失败，沿用原画面描述:',
                target.key,
                composed?.error || composed?.warning,
              );
            }
          } catch (e) {
            console.warn(
              '[AssetGenerateModal] 批量表情提示词融合异常，沿用原画面描述:',
              target.key,
              e,
            );
          }
          // 与单张一致：有参考图时补画风锁（幂等追加）
          const qwenNegativePrompt =
            qwenRefs.length > 0 && referenceEnabled
              ? applyQwenStyleGuard(negativePromptToUse)
              : negativePromptToUse;
          result = await enqueueSdRequest(() =>
            window.electronAPI.sd.generateQwenWithReferences({
              endpoint: sdConfig.endpoint,
              prompt: promptToUse,
              negativePrompt: qwenNegativePrompt,
              references: qwenRefs,
              referenceEnabled,
              options: {
                ...buildSdOptions(),
                seed,
                sourceContext: { source: 'asset-manager' as const },
              },
            }),
          );
        } else {
          // 非 Qwen：与单张表情一致走 img2img（基于角色卡基底图变换表情）
          result = await enqueueSdRequest(() =>
            window.electronAPI.sd.generateExpression({
              characterCardPath,
              emotionKey: target.key,
              prompt: promptToUse,
              negativePrompt: negativePromptToUse,
              // [2026-10-30] 角色一致性条件注入（undefined 时 JSON 序列化会丢弃该键，等价零副作用）
              // Spec: implement-sdxl-character-consistency-pipeline / Task 5
              options: { ...buildSdOptions(), seed, consistency: buildConsistencyOptions() },
            }),
          );
        }

        if (!result?.success || !result.imageBase64) {
          throw new Error(result?.error || '生成失败');
        }

        const dataUrl = toPngDataUrl(result.imageBase64);

        // 立即展示（不等保存完成，用户可以边生边看）
        setBatchItems((prev) =>
          prev.map((it) =>
            it.key === target.key ? { ...it, status: 'success', image: dataUrl } : it,
          ),
        );

        // 立即保存到该角色的表情目录
        try {
          const saved = await saveExpression(
            characterCardId,
            target.key,
            dataUrl,
            target.isCustom,
            target.label,
          );
          if (!saved?.success) {
            console.warn(
              '[AssetGenerateModal] 批量表情保存失败:',
              target.key,
              saved?.error,
            );
          }
        } catch (e) {
          console.warn('[AssetGenerateModal] 批量表情保存异常:', target.key, e);
        }

        success += 1;
        // 每张完成后刷新 store，父级/表情列表无需等全部结束即可看到新图
        loadExpressions(characterCardId).catch((e) => {
          console.warn('[AssetGenerateModal] loadExpressions during batch:', e);
        });
      } catch (e) {
        failed += 1;
        const errorMsg = e instanceof Error ? e.message : String(e);
        console.error(
          `[AssetGenerateModal] 批量表情生成失败: ${target.key}`,
          e,
        );
        setBatchItems((prev) =>
          prev.map((it) =>
            it.key === target.key ? { ...it, status: 'failed', error: errorMsg } : it,
          ),
        );
        setBatchProgress({
          current: i + 1,
          total: targets.length,
          emotionKey: target.key,
          status: 'failed',
          error: errorMsg,
        });
      }

      statsRef.current = { success, failed, skipped: cancelled };
      setStats({ success, failed, skipped: cancelled });
    }

    setBatchSummary({ total: targets.length, success, failed, cancelled });
    setBatchStage(cancelled > 0 ? 'cancelled' : 'complete');
    loadExpressions(characterCardId).catch((e) => {
      console.warn('[AssetGenerateModal] loadExpressions after batch:', e);
    });
    onGenerated?.();
  }, [
    characterCardId,
    characterCardPath,
    sdStatus,
    manifest,
    buildEmotionPrompt,
    useQwen,
    referenceEnabled,
    characterName,
    sdConfig.endpoint,
    buildSdOptions,
    // [2026-10-30] 角色一致性选项参与请求构建（Spec: implement-sdxl-character-consistency-pipeline / Task 5）
    buildConsistencyOptions,
    seed,
    saveExpression,
    loadExpressions,
    onGenerated,
    // 注意：`buildQwenReferences` 声明在本回调之后，放进依赖数组会触发 TS2448 TDZ 报错；
    // 它只在用户点击开始时读取最新闭包，故不入依赖（与上方 handleBatchStart 注释一致）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ]);

  // ====== 批量生成：取消 ======
  const handleBatchCancel = useCallback(async () => {
    // [2026-10-24] 生成循环在渲染层，取消只需置标志；当前这张完成后再退出，避免打断半途请求
    batchCancelRef.current = true;
    message.info('已请求取消：当前表情生成完成后停止');
  }, []);

  /**
   * [2026-10-23] 构建 Qwen 参考图列表（仅 Qwen 路径调用）。
   *
   * 顺序即优先级（Forge 侧按数组顺序编码，靠前的参考图视觉影响更强）：
   *  1. 角色卡图片（头像）—— 锁定身份的最可靠来源；
   *  2. 已上传的立绘素材（用户可开关）—— 补充服装/体型等全身信息；
   *  3. 用户手动追加的参考图。
   * 上限 3 张（与 QWEN21_MAX_REFERENCE_IMAGES 一致，超出会线性吃显存）。
   */
  const buildQwenReferences = useCallback((): Array<{ base64: string; role: 'avatar' | 'asset' | 'manual'; label: string }> => {
    // [2026-10-23] 改用纯函数 `selectQwenReferences`（单一真源）：
    // 它在内部按角色归属校验头像与三类素材缓存，归属不符的参考图一律丢弃，
    // 从根上防止「生成的角色串号」。逻辑见 qwenReferenceSelection.ts。
    const refs = selectQwenReferences({
      referenceEnabled,
      useAvatarAsReference,
      useUploadedAssetsAsReference,
      useThreeViewAsReference,
      useGeneralAsReference,
      nude: shouldFilterClothing,
      manualReferences,
      avatarDataUri,
      // 头像所有者：与当前角色不一致时纯函数会丢弃这张图
      avatarOwnerCardId: avatarSourceRef.current,
      currentCardId: characterCardId,
      assetCacheOwnerCardId,
      illustrationCache: (assetImageCache?.illustration || {}) as Record<string, string>,
      threeViewCache: (assetImageCache?.['three-view'] || {}) as Record<string, string>,
      generalCache: (assetImageCache?.general || {}) as Record<string, string>,
    });

    // 已上传素材的缓存属于其他角色时跳过（避免串号）
    if (refs.length === 0 && (
      (useUploadedAssetsAsReference || useThreeViewAsReference || useGeneralAsReference)
      && assetCacheOwnerCardId !== characterCardId
    )) {
      console.warn(
        '[AssetGenerateModal] 已上传素材的缓存属于其他角色，本次跳过（避免串号）:',
        { 缓存归属: assetCacheOwnerCardId, 当前角色: characterCardId }
      );
    }
    // 兼容下游期望的返回类型
    return refs.map((r) => ({ base64: r.base64, role: r.role as 'avatar' | 'asset' | 'manual', label: r.label }));
  }, [
    referenceEnabled, useAvatarAsReference, avatarDataUri, useUploadedAssetsAsReference,
    useThreeViewAsReference, useGeneralAsReference, shouldFilterClothing, manualReferences,
    characterCardId, assetCacheOwnerCardId, assetImageCache,
  ]);

  // ====== 单次生成：开始（single-expression / illustration / general / three-view） ======
  const handleSingleGenerate = useCallback(async () => {
    if (!characterCardId || !characterCardPath) {
      message.warning('未选择角色卡');
      return;
    }

    // single-expression 模式必须指定 targetEmotionKey
    if (mode === 'single-expression' && !targetEmotionKey) {
      message.warning('未指定目标情绪');
      return;
    }

    // three-view 模式必须指定 targetSlot
    if (mode === 'three-view' && !targetSlot) {
      message.warning('未指定三视图槽位');
      return;
    }

    if (sdStatus !== 'available') {
      message.error('SD WebUI 不可用，无法生成');
      return;
    }

    setSingleStage('generating');
    // 不清空图片历史 — 重新生成时保留之前的图片供用户前后浏览
    setSingleError(null);

    // [2026-10-25] 反馈驱动重生成：取用 AI 修正后的提示词（一次性），并据此跳过融合
    const feedbackPrompt = feedbackPromptRef.current;
    feedbackPromptRef.current = null;

    try {
      // 根据模式确定 emotionKey（仅用于日志，实际生成由 prompt 控制）
      let promptToUse: string;
      let negativePromptToUse: string;

      if (mode === 'single-expression' && targetEmotionKey) {
        // 表情模式：prompt 复用 buildEmotionPrompt（或用户编辑后的）
        const preset = EMOTION_PRESETS.find((e) => e.key === targetEmotionKey);
        const customLabel = targetEmotionLabel || preset?.label;
        const built = buildEmotionPrompt(targetEmotionKey, customLabel);
        // [2026-10-25] 反馈修正后的提示词优先级最高（已包含用户要求的修改）
        promptToUse = feedbackPrompt ?? (positivePrompt.trim() || built.prompt);
        negativePromptToUse = negativePrompt;
      } else {
        // 素材模式（illustration / general / three-view）：使用用户可编辑的提示词
        promptToUse = feedbackPrompt ?? positivePrompt;
        negativePromptToUse = negativePrompt;
      }

      // 【重点标记 - 素材生成强制 txt2img（prompt + LoRA）】
      // illustration / general / three-view 三种素材模式直接调用 sd.generateTxt2Img，
      // 明确禁用 img2img 技术路径——不使用角色卡基底图片作为图像参考，完全由
      // 提示词 + 角色特征 tag + 角色 LoRA 驱动生成，与立绘生成行为一致。
      // sdGenerationService.generateTxt2Img 内部调用 applyTraitsAndLora 处理
      // {traits} 占位符替换 + LoRA 标签注入，确保角色特征 tag 和 LoRA 被准确应用。
      // 仅 single-expression 仍走 sd.generateExpression（img2img），因为表情生成
      // 本质是在已有角色图基础上变换表情，img2img 才能保持人物一致性。
      // [2026-10-24] seed 随 options 下发：-1 = 随机（由引擎抽值并回传实际 seed）
      let result: { success: boolean; imageBase64?: string; error?: string; warning?: string; seed?: number };

      // 【Phase 3 / L8 - conversation-mode-optimization-report】SD 请求排队（同时最多 1 个）
      if (useQwen) {
        // ====== [2026-10-23] Qwen-Image 2.1：原生参考图通道（Spec: qwen-image-2-1-… 续） ======
        // 与下方 SDXL 分支**完全互斥**：不走 generateExpression（img2img + ADetailer），
        // 也不走 generateTxt2Img（该方法内部会 applyTraitsAndLora 注入 SDXL 标签语法）。
        // Qwen 侧提示词已在上面构建为纯自然语言，参考图由引擎原生编码。
        const qwenRefs = buildQwenReferences();
        // [2026-10-24] 用户指定的 4 步生成管线（所有 Qwen 出图统一走这里）：
        //   ① 画面描述 = 上面构建的 promptToUse（用户可编辑）；
        //   ② AI 分析参考图 + 角色描述 + 性格（画风 / 外观 / 性格）；
        //   ③ AI 把 ① 与 ② 融合成一段完整提示词；
        //   ④ 用融合结果 + 参考图交 Qwen 生成。
        // 任一步失败都只记日志并沿用原画面描述，绝不阻断出图。
        // [2026-10-25] 反馈重生成时跳过融合：修正后的提示词即最终产物，
        // 再融合一次会被角色资料重写整段，用户的修改要求会被抹掉。
        if (!feedbackPrompt) {
          setSingleStage('analyzing');
          try {
            const composed = await window.electronAPI.characterForm.compose({
              characterCardId,
              characterName,
              basePrompt: promptToUse,
              referenceImages: qwenRefs.map((r) => r.base64),
              // [2026-10-25] 仅一般图像允许 AI 润色用户的简略描述（背景 / 动作 / 表情）
              allowEnrich: mode === 'general',
            });
            if (composed?.success && composed.prompt) {
              promptToUse = composed.prompt;
            } else {
              console.warn(
                '[AssetGenerateModal] 提示词融合失败，沿用原画面描述:',
                composed?.error || composed?.warning,
              );
            }
          } catch (e) {
            console.warn('[AssetGenerateModal] 提示词融合异常，沿用原画面描述:', e);
          }
        }
        setSingleStage('generating');
        // [2026-10-23] 有参考图时补画风锁（幂等追加，不覆盖各模式已有的负面词）。
        // 用户实测「特征正确但画风不对」：Qwen 会沿用参考图的角色长相，
        // 却用自己的写实渲染重画，故正向锁线条 + 负向排除写实质感，缺一不可。
        const qwenNegativePrompt = qwenRefs.length > 0 && referenceEnabled
          ? applyQwenStyleGuard(negativePromptToUse)
          : negativePromptToUse;
        result = await enqueueSdRequest(() => window.electronAPI.sd.generateQwenWithReferences({
          endpoint: sdConfig.endpoint,
          prompt: promptToUse,
          negativePrompt: qwenNegativePrompt,
          references: qwenRefs,
          referenceEnabled,
          options: {
            ...buildSdOptions(),
            // [2026-10-24] 固定 / 随机 seed 透传（-1 = 随机，实际值由引擎回传）
            seed,
            sourceContext: { source: 'asset-manager' as const },
          },
        }));
      } else if (mode === 'single-expression') {
        // 表情模式：img2img，从角色卡提取基底图后基于表情 prompt 变换
        result = await enqueueSdRequest(() => window.electronAPI.sd.generateExpression({
          characterCardPath,
          emotionKey: mode, // 仅用于日志识别
          prompt: promptToUse,
          negativePrompt: negativePromptToUse,
          // [2026-10-30] 角色一致性条件注入（undefined 时 JSON 序列化会丢弃该键，等价零副作用）
          // Spec: implement-sdxl-character-consistency-pipeline / Task 5
          options: { ...buildSdOptions(), consistency: buildConsistencyOptions() },
        }));
      } else {
        // 素材模式（illustration / general / three-view）：纯文生图（prompt + LoRA）
        result = await enqueueSdRequest(() => window.electronAPI.sd.generateTxt2Img({
          endpoint: sdConfig.endpoint,
          prompt: promptToUse,
          negativePrompt: negativePromptToUse,
          // 【Spec: enhance-conversation-image-auditability / Task 3】来源标识，落盘日志可据此区分素材管理图片
          options: {
            ...buildSdOptions(),
            // [2026-10-24] 固定 / 随机 seed 透传（-1 = 随机，实际值由引擎回传）
            seed,
            sourceContext: { source: 'asset-manager' as const },
            // [2026-10-30] 角色一致性条件注入（undefined 时 JSON 序列化会丢弃该键，等价零副作用）
            // Spec: implement-sdxl-character-consistency-pipeline / Task 5
            consistency: buildConsistencyOptions(),
          },
        }));
      }

      if (result?.success && result.imageBase64) {
        const dataUrl = toPngDataUrl(result.imageBase64);
        // 追加到图片历史并切换到最新一张
        setGeneratedImages((prev) => [...prev, dataUrl]);
        setCurrentImageIndex((prev) => prev + 1);
        // [2026-10-24] 记录该图「实际发给引擎的最终提示词」（Qwen 路径 = 融合产物）
        setSentPrompts((prev) => [...prev, promptToUse]);
        // [2026-10-24] 记录该图引擎回传的实际 seed（与图片一一对齐，供用户挑选固定）
        setSentSeeds((prev) => [...prev, result?.seed]);
        setSingleStage('success');
      } else {
        setSingleError(result?.error || '生成失败');
        setSingleStage('failed');
      }
    } catch (e) {
      console.error('[AssetGenerateModal] generateExpression/txt2Img 异常:', e);
      setSingleError(e instanceof Error ? e.message : String(e));
      setSingleStage('failed');
    }
  }, [
    characterCardId,
    characterCardPath,
    mode,
    targetEmotionKey,
    targetEmotionLabel,
    targetSlot,
    sdStatus,
    sdConfig.endpoint,
    positivePrompt,
    negativePrompt,
    buildEmotionPrompt,
    buildSdOptions,
    // [2026-10-30] 角色一致性选项参与请求构建（Spec: implement-sdxl-character-consistency-pipeline / Task 5）
    buildConsistencyOptions,
    // [2026-10-23] Qwen 参考图分支依赖
    useQwen,
    buildQwenReferences,
    referenceEnabled,
    // [2026-10-24] 第 2/3 步（分析 + 融合）需要角色名作为上下文
    characterName,
    // [2026-10-24] seed 参与请求构建，变更后重新生成立即生效
    seed,
  ]);

  // ====== 单次生成：保存 ======
  // ⚠️ 2026-08-07 行为变更：保存成功后不再调用 onClose() 关闭弹窗，
  // 让用户可连续生成多张图像（立绘/一般图像场景常见需求）。
  // 用户可点击「重新生成」追加新图，或点击「关闭」主动退出。
  // 表情/三视图模式保存为覆盖语义（同 key/slot 幂等），重复保存无副作用。
  const handleSingleSave = useCallback(async () => {
    if (!characterCardId || !generatedImage) {
      message.warning('无生成结果可保存');
      return;
    }

    try {
      if (mode === 'single-expression') {
        // 表情模式：调用 expressionStore.saveExpression
        if (!targetEmotionKey) {
          message.warning('未指定目标情绪');
          return;
        }
        const isCustom = !EMOTION_PRESETS.some(
          (e) => e.key === targetEmotionKey,
        );
        const preset = EMOTION_PRESETS.find((e) => e.key === targetEmotionKey);
        const label = targetEmotionLabel || preset?.label;

        const result = await saveExpression(
          characterCardId,
          targetEmotionKey,
          generatedImage, // 带 data URI 前缀，service 层会剥离
          isCustom,
          label,
        );

        if (result.success) {
          message.success('表情已保存');
          loadExpressions(characterCardId).catch((e) => {
            console.warn(
              '[AssetGenerateModal] loadExpressions after save:',
              e,
            );
          });
          onGenerated?.();
          // ⚠️ 2026-08-07：不再 onClose()，允许用户继续生成/保存（详见 handleSingleSave 顶部注释）
        } else {
          message.error(result.error || '保存表情失败');
        }
      } else if (mode === 'illustration') {
        // 立绘模式：调用 assetStore.saveAsset
        const result = await handleAssetSave(
          'illustration',
          generatedImage,
        );
        if (result.success) {
          message.success('立绘已保存');
          onGenerated?.();
          // ⚠️ 2026-08-07：不再 onClose()，允许用户继续生成/保存（详见 handleSingleSave 顶部注释）
        } else {
          message.error(result.error || '保存立绘失败');
        }
      } else if (mode === 'general') {
        // 一般图像模式：调用 assetStore.saveAsset
        const result = await handleAssetSave(
          'general',
          generatedImage,
        );
        if (result.success) {
          message.success('一般图像已保存');
          onGenerated?.();
          // ⚠️ 2026-08-07：不再 onClose()，允许用户继续生成/保存（详见 handleSingleSave 顶部注释）
        } else {
          message.error(result.error || '保存一般图像失败');
        }
      } else if (mode === 'three-view') {
        // 三视图模式：调用 assetStore.saveAsset，slot=targetSlot
        if (!targetSlot) {
          message.warning('未指定三视图槽位');
          return;
        }
        const result = await handleAssetSave(
          'three-view',
          generatedImage,
          targetSlot,
        );
        if (result.success) {
          message.success(
            `${THREE_VIEW_SLOT_LABELS[targetSlot]}已保存`,
          );
          onGenerated?.();
          // ⚠️ 2026-08-07：不再 onClose()，允许用户继续生成/保存（详见 handleSingleSave 顶部注释）
        } else {
          message.error(result.error || '保存三视图失败');
        }
      }
    } catch (e) {
      console.error('[AssetGenerateModal] 保存失败:', e);
      message.error(
        `保存失败: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }, [
    characterCardId,
    generatedImage,
    mode,
    targetEmotionKey,
    targetEmotionLabel,
    targetSlot,
    saveExpression,
    loadExpressions,
    handleAssetSave,
    onGenerated,
  ]);

  // ====== 单次生成：重新生成 ======
  // [2026-10-25] 改为「先收集反馈」：已有当前结果时先弹窗询问不满意之处，
  // 由 AI 修正提示词后再生成；没有结果（首次即失败等）仍直接重试。
  const handleRegenerate = useCallback(() => {
    // 不清空图片历史 — 新生成的图片会追加到历史末尾，用户可前后浏览
    setSingleError(null);
    if (generatedImage) {
      setFeedbackText('');
      setFeedbackOpen(true);
      return;
    }
    setSingleStage('idle');
    handleSingleGenerate();
  }, [generatedImage, handleSingleGenerate]);

  /**
   * [2026-10-25] 反馈驱动重生成（用户需求）：
   * 把「用户反馈 + 原始生成参数 + 上一次最终提示词」整合后交给 AI 重审并修正提示词，
   * 然后用修正结果直接出图（跳过融合，避免修正内容被重写）。
   */
  const handleConfirmFeedback = useCallback(async () => {
    const feedback = feedbackText.trim();
    if (!feedback) {
      message.warning('请先描述您对当前结果的不满意之处');
      return;
    }
    if (!characterCardId) {
      message.warning('未选择角色卡');
      return;
    }

    const basePrompt = currentSentPrompt
      || positivePrompt.trim()
      || '（上一次生成没有记录提示词，请仅依据生成参数与用户反馈修正）';
    const parametersText = [
      `生成模式：${mode}`,
      mode === 'single-expression'
        ? `目标表情：${targetEmotionLabel || targetEmotionKey || '未指定'}`
        : '',
      mode === 'three-view' ? `三视图槽位：${targetSlot || '未指定'}` : '',
      `输出尺寸：${selectedSize.width}x${selectedSize.height}`,
      // [2026-11-14] MiniMax-H3 采样参数固定，勿把用户未生效的配置写进上下文
      sdConfig.modelType === 'minimax-h3'
        ? '采样器：euler；调度器：simple（固定）；步数：6（固定）；CFG Scale：1（固定）'
        : `采样器：${sdConfig.sampler}；调度器：${sdConfig.scheduler}`,
      sdConfig.modelType === 'minimax-h3'
        ? `降噪强度：${sdConfig.denoisingStrength}`
        : `步数：${sdConfig.steps}；CFG Scale：${sdConfig.cfgScale}；降噪强度：${sdConfig.denoisingStrength}`,
      `seed：${seed}（-1 表示随机）`,
      `负面提示词：${negativePrompt.trim() || '（无）'}`,
      `参考图：${referenceEnabled ? '已启用' : '未启用'}`,
      // [2026-11-13] 四引擎文案：走 describeImageEngine 单一真源（Qwen/MiniMax 均为自然语言）
      `出图引擎：${engineLabel}（${useQwen ? '自然语言' : '标签'}）`,
    ].filter(Boolean).join('\n');

    setFeedbackLoading(true);
    try {
      const res = await window.electronAPI.characterForm.revise({
        basePrompt,
        feedback,
        parameters: parametersText,
        mode,
        // 修正结果必须与出图引擎同格式：Qwen=中文自然语言，SDXL=英文标签串
        promptFormat: useQwen ? 'natural' : 'tags',
      });
      if (!res?.success || !res.prompt) {
        message.error(res?.error || 'AI 未能生成修正后的提示词，请稍后重试');
        return;
      }
      feedbackPromptRef.current = res.prompt;
      setFeedbackOpen(false);
      setFeedbackText('');
      setSingleStage('idle');
      void handleSingleGenerate();
    } catch (e) {
      message.error(e instanceof Error ? e.message : '修正提示词失败');
    } finally {
      setFeedbackLoading(false);
    }
  }, [
    feedbackText,
    characterCardId,
    currentSentPrompt,
    positivePrompt,
    negativePrompt,
    mode,
    targetEmotionLabel,
    targetEmotionKey,
    targetSlot,
    selectedSize,
    sdConfig,
    seed,
    referenceEnabled,
    useQwen,
    handleSingleGenerate,
  ]);

  // ====== 图片历史浏览：上一张 / 下一张 ======
  const handlePrevImage = useCallback(() => {
    setCurrentImageIndex((prev) => Math.max(0, prev - 1));
  }, []);

  const handleNextImage = useCallback(() => {
    setCurrentImageIndex((prev) =>
      Math.min(generatedImages.length - 1, prev + 1),
    );
  }, [generatedImages.length]);

  /**
   * [2026-10-24] 复制「最终发给引擎的提示词」，方便用户粘贴到别处核对 / 复用。
   * 剪贴板 API 在非安全上下文可能不可用，失败时退回提示用户手动选择。
   */
  const handleCopySentPrompt = useCallback(async () => {
    if (!currentSentPrompt) return;
    try {
      await navigator.clipboard.writeText(currentSentPrompt);
      message.success('已复制最终提示词');
    } catch {
      message.warning('复制失败，请手动选中文本复制');
    }
  }, [currentSentPrompt]);

  /**
   * [2026-10-24] 把当前预览图的**实际 seed** 保存为该角色卡的固定生成设置。
   *
   * 用户诉求：「挑选合适的保存到本角色卡素材管理中，来固定画风」。
   * 保存后下次打开本角色卡生成弹窗（或点「生成」前）会直接以该 seed 出图，
   * 从而复现同一画风；未保存 / 手动恢复随机时为 -1。
   */
  const handleSaveSeed = useCallback(async () => {
    if (!characterCardId || currentSentSeed === undefined) return;
    setSavingSeed(true);
    try {
      const res = await window.electronAPI.asset.saveGenerationSettings({
        characterCardId,
        seed: currentSentSeed,
      });
      if (res?.success) {
        setSeed(currentSentSeed);
        message.success(`已固定 seed 为 ${currentSentSeed}（本角色卡后续生成将复现该画风）`);
      } else {
        message.error(res?.error || '保存 seed 失败');
      }
    } catch (e) {
      message.error(e instanceof Error ? e.message : '保存 seed 失败');
    } finally {
      setSavingSeed(false);
    }
  }, [characterCardId, currentSentSeed]);

  /** [2026-10-24] 恢复随机 seed（记为 -1 并持久化，清掉固定值） */
  const handleResetSeed = useCallback(async () => {
    setSeed(-1);
    if (!characterCardId) return;
    try {
      const res = await window.electronAPI.asset.saveGenerationSettings({
        characterCardId,
        seed: -1,
      });
      if (res?.success) message.success('已恢复随机 seed（-1）');
      else message.error(res?.error || '恢复随机 seed 失败');
    } catch (e) {
      message.error(e instanceof Error ? e.message : '恢复随机 seed 失败');
    }
  }, [characterCardId]);

  /**
   * [2026-10-24] 极简生成（A/B 对照用）。
   *
   * 用户要求：「设置一个极简生成的按钮，在生成按钮旁边，功能是简单的提示词：
   * 将图中角色替换为XX表情/XX动作…等，不添加其他说明和后续的 AI 分析等逻辑，我想试试这种效果如何」。
   *
   * 与正式「生成」的差异（刻意做减法，作为对照基线）：
   *   - 不跑四步管线：跳过第 ② 步（分析参考图/角色描述/性格）与第 ③ 步（AI 融合提示词）；
   *   - 不注入角色特征 / 性格（personaClause）/ 画风锁（applyQwenStyleGuard）/ 负面提示词；
   *   - 不携带角色 LoRA（`selectedLoras: []`），避免模型侧变量干扰对照；
   *   - 只发「一句替换指令 + 参考图」给 Qwen，seed / 尺寸 / 端点沿用当前参数。
   *
   * 仅 Qwen 引擎渲染该按钮：指令是自然语言，SDXL 标签管线不适用。
   */
  const handleMinimalGenerate = useCallback(async () => {
    if (sdStatus !== 'available') {
      message.warning('SD WebUI 不可用，无法生成');
      return;
    }
    // [2026-10-24 修复] 极简模式**只取第一张**参考图。
    // 根因：`buildQwenReferences()` 返回用户勾选的全部参考图，Qwen 的 ImageStitch 会把这些图
    // **拼接成一张画布**再做视觉编码；极简指令「将图中角色替换为…」没有额外构图约束，
    // 模型会把拼接画布里的 4 个角色都画出来（用户实测输出 4 个人）。
    // 极简模式的语义就是「单角色 + 单参考图」，因此这里主动裁到 1 张；
    // 正式生成路径（四步管线）不受影响，仍按用户勾选的多张参考图走。
    const allRefs = buildQwenReferences();
    const qwenRefs = allRefs.slice(0, 1);
    if (qwenRefs.length === 0) {
      message.warning('极简生成需要至少一张参考图（「图中角色」来自参考图）');
      return;
    }

    // 【重点标记 2026-10-24】Qwen 路径**不发负面提示词**，文字压制改写进正面句子。
    // 根因（Forge 源码 `backend/diffusion_engine/qwen21.py:60-87`）：开启参考图后
    // `get_learned_conditioning` 把**参考图 latent 拼进条件**，文本条件由 Qwen3-VL 8B 作为
    // 「指令」理解，而不是 Danbooru 式关键词；`negative_prompt` 侧同样带着参考图语义编码，
    // 没有「排除某物」的独立通道，实测负面词完全不生效（用户实测仍有文本框与文字）。
    // 因此极简模式只在正面句末追加「画面中不要出现文字、文本框和对话框」，交由指令模型理解。
    const noTextClause = '，画面中不要出现文字、文本框和对话框';

    // 情绪/槽位标签内联解析，不复用下方的 `singleEmotionLabel` / `threeViewSlotLabel`
    // （它们声明在本回调之后，放进依赖数组会触发 TDZ）。
    const emotionLabel =
      targetEmotionLabel ||
      EMOTION_PRESETS.find((e) => e.key === targetEmotionKey)?.label ||
      manifest?.customEmotions?.find((e) => e.key === targetEmotionKey)?.label ||
      targetEmotionKey ||
      '';
    const slotLabel = targetSlot ? THREE_VIEW_SLOT_LABELS[targetSlot] : '';

    let minimalPrompt = '';
    switch (mode) {
      case 'single-expression':
        // 表情是「在原图上改表情」的编辑任务，保留替换语义
        minimalPrompt = `将图中角色的表情改为${emotionLabel}表情${noTextClause}`;
        break;
      case 'illustration':
        // 【重点标记 2026-10-24】原措辞「将图中角色替换为全身立绘」被模型理解成**图片补全**：
        // Forge 的 Qwen 参考图模式本质是 Edit（参考图 latent 直接进序列），上半身像素级保留、
        // 只向外补画缺失的下半身。改为「参考外貌 → 重新绘制全新画面」以脱离编辑语义。
        minimalPrompt = `参考图中角色的外貌与画风，重新绘制一张全新的全身立绘，从头到脚完整可见${noTextClause}`;
        break;
      case 'three-view':
        minimalPrompt = `参考图中角色的外貌与画风，重新绘制${slotLabel}三视图，从头到脚完整可见${noTextClause}`;
        break;
      case 'general':
      default:
        // [2026-10-25] 用户要求：一般图像在用户没写要求时由 AI 随机设计场景与动作。
        // 旧兜底「图中的动作」是空话，等于没给指令。
        minimalPrompt = `参考图中角色的外貌与画风，重新绘制：${qwenExtraDescription.trim() || '自由设计一个自然的场景与动作'}${noTextClause}`;
        break;
    }

    setSingleError(null);
    setSingleStage('generating');
    try {
      const result = await enqueueSdRequest(() => window.electronAPI.sd.generateQwenWithReferences({
        endpoint: sdConfig.endpoint,
        prompt: minimalPrompt,
        // 【重点标记 2026-10-24】负面提示词在 Qwen 参考图模式无效，按用户要求只提供正面提示词
        negativePrompt: '',
        references: qwenRefs,
        referenceEnabled: true,
        options: {
          ...buildSdOptions(),
          selectedLoras: [],
          seed,
          sourceContext: { source: 'asset-manager' as const },
        },
      }));

      if (result?.success && result.imageBase64) {
        const dataUrl = toPngDataUrl(result.imageBase64);
        setGeneratedImages((prev) => [...prev, dataUrl]);
        setCurrentImageIndex((prev) => prev + 1);
        setSentPrompts((prev) => [...prev, minimalPrompt]);
        setSentSeeds((prev) => [...prev, result?.seed]);
        setSingleStage('success');
      } else {
        setSingleError(result?.error || '生成失败');
        setSingleStage('failed');
      }
    } catch (e) {
      console.error('[AssetGenerateModal] 极简生成异常:', e);
      setSingleError(e instanceof Error ? e.message : String(e));
      setSingleStage('failed');
    }
  }, [
    sdStatus,
    buildQwenReferences,
    mode,
    targetEmotionLabel,
    targetEmotionKey,
    manifest,
    targetSlot,
    qwenExtraDescription,
    sdConfig.endpoint,
    buildSdOptions,
    seed,
  ]);

  // ====== AI 图片识别特征提取（Spec: add-model-capability-detection-and-image-recognition / Task 7） ======
  // 调用 ai.recognizeImageTraits 识别角色卡 PNG 图片，提取视觉特征 tag，
  // 追加到现有 characterTraits（大小写不敏感去重）。前置条件：supportsVision=true。
  // 【Spec: add-trait-category-grouping / Task 6】characterTraits 现已是 CharacterTraitItem[]，
  // 此处取出全部 text 用于去重，再通过 setStoreTraits（MERGE 语义）合并新特征。
  // 【重点标记 - AI 自动归类增强】result.traits 现为 CategorizedTrait[]（含 categoryId），
  // setStoreTraits 入参也升级为 CategorizedTrait[]。merged 数组中现有 trait 透传其原 categoryId
  // （MERGE 策略对已分类项原样保留、对未分类项保持原状），新增 trait 携带 AI 的 categoryId 直接入对应分类。
  const handleImageRecognize = useCallback(async () => {
    if (!characterCardId) return;
    setImageRecognizing(true);
    try {
      const result = await window.electronAPI.ai.recognizeImageTraits({
        characterCardPath: characterCardId,
        characterName,
      });
      if (result?.success && result.traits) {
        // 取出现有全部特征的 text（小写），用于大小写不敏感去重
        const existingLower = new Set(
          characterTraits.map((t) => t.text.toLowerCase()),
        );
        // AI 返回中不在现有 text 集合的新特征（按 text 去重，保留 AI 的 categoryId）
        const newTraits: CategorizedTrait[] = result.traits.filter(
          (t) => !existingLower.has(t.text.toLowerCase()),
        );
        // 通过 setStoreTraits 合并：传入「现有 trait (text, categoryId) + 新增 trait (text, categoryId)」
        // store 的 MERGE 策略：
        //  - 现有已分类项（categoryId != uncategorized）→ 原样保留（无论是否在 merged 中）
        //  - 现有未分类项 + 在 merged 中 → 用 merged 中的 categoryId 更新（此处传其自身 categoryId，等价保留原状）
        //  - 现有未分类项不在 merged 中 → 移除（此处全部现有未分类项均在 merged 中，不会被移除）
        //  - merged 中不在现有 text 集合的新特征 → 追加为 { id, text, categoryId: AI's, enabled: true }
        const merged: CategorizedTrait[] = [
          ...characterTraits.map((t) => ({
            text: t.text,
            categoryId: t.categoryId,
          })),
          ...newTraits,
        ];
        setStoreTraits(merged);
        message.success(
          `识别到 ${newTraits.length} 个新特征标签（共 ${result.traits.length} 个）`,
        );
      } else {
        message.error(result?.error || '图片识别失败');
      }
    } catch (e) {
      message.error(
        `图片识别异常: ${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      setImageRecognizing(false);
    }
  }, [characterCardId, characterName, characterTraits, setStoreTraits]);

  // ====== 渲染辅助 ======

  /** 当前正在生成的情绪标签（从预置/自定义列表查找） */
  const currentEmotionLabel = batchProgress
    ? EMOTION_PRESETS.find((e) => e.key === batchProgress.emotionKey)?.label ||
      manifest?.customEmotions?.find((e) => e.key === batchProgress.emotionKey)?.label ||
      batchProgress.emotionKey
    : '';

  /** single-expression 模式标题中的情绪标签 */
  const singleEmotionLabel =
    targetEmotionLabel ||
    EMOTION_PRESETS.find((e) => e.key === targetEmotionKey)?.label ||
    manifest?.customEmotions?.find((e) => e.key === targetEmotionKey)?.label ||
    targetEmotionKey ||
    '';

  /** 三视图槽位的中文标签 */
  const threeViewSlotLabel = targetSlot
    ? THREE_VIEW_SLOT_LABELS[targetSlot]
    : '';


  const paramsOverviewProps = {
    useQwen,
    engineLabel,
    sdConfig,
    selectedSize,
    adetailerAvailable,
    isQwenEngine,
    consistencyEnabled,
    consistencyPresetId,
    consistencyWeight,
    enabledTraitCount: enabledTraitTexts.length,
    totalTraitCount: effectiveTraits.length,
    isNudeSlot,
    loraCount: characterLoras.length,
    onOpenLoraModal: () => setLoraModalOpen(true),
  };

  // ====== 主渲染 ======
  const modalTitle = `AI 素材生成 - ${characterName} · ${MODE_TITLE_MAP[mode]}`;

  // 【Spec: optimize-trait-translation-and-temp-scheme / Task 5】
  // 原「AI 图片识别」按钮渲染入口已移除（替换为「组合方案」下拉 + 存方案/删方案按钮），
  // 但保留 supportsVision / imageRecognizing / handleImageRecognize 定义（spec 要求不删除），
  // 以便未来恢复按钮渲染入口时可直接复用。void 引用避免 noUnusedLocals 报错（TS6133）。
  void supportsVision;
  void imageRecognizing;
  void handleImageRecognize;

  return (
    <Modal
      title={modalTitle}
      open={open}
      onCancel={onClose}
      width={1200}
      style={{ top: 20 }}
      styles={{
        body: {
          maxHeight: 'calc(100vh - 160px)',
          overflowY: 'auto',
          paddingRight: 8,
        },
      }}
      footer={
        // 批量生成中或单次生成（含分析 / 融合阶段）中由内部按钮控制关闭；其他状态下提供「关闭」按钮
        batchStage === 'generating'
        || singleStage === 'generating'
        || singleStage === 'analyzing' ? (
          <Button onClick={onClose} disabled>
            关闭
          </Button>
        ) : (
          <Button onClick={onClose}>关闭</Button>
        )
      }
    >
      {/* 初始化加载中 */}
      {initializing && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 12,
            padding: '40px 0',
          }}
        >
          <Spin size="large" />
          <span style={{ color: 'var(--text-secondary, #94a3b8)', fontSize: 13 }}>
            正在加载设置 / 读取角色特征 / 检测 SD WebUI 状态...
          </span>
        </div>
      )}

      {/* 主体内容 */}
      {!initializing && (
        mode === 'batch-expression' ? (
          // 批量生成模式：保持原上下式布局（批量模式无「参数 + 状态」并行需求）
          <>
            <HeaderBar characterName={characterName} mode={mode} useQwen={useQwen} isQwenEngine={isQwenEngine} engineLabel={engineLabel} sdConfig={sdConfig} targetSlot={targetSlot} sdStatus={sdStatus} sdError={sdError} />
            {/* 【Spec: add-prompt-generation-in-asset-modal】提示词生成面板（携带角色特征区域正上方） */}
            <PromptGenPanel allCategories={allTraitCategories} input={promptGenInput} onInputChange={setPromptGenInput} loading={promptGenLoading} onGenerate={handleGenerateTraitPrompts} result={promptGenResult} onApply={handleApplyGeneratedTraits} onDiscard={handleDiscardGeneratedTraits} ragDebug={promptGenRagDebug} ragVisible={promptGenRagVisible} onToggleRag={() => setPromptGenRagVisible(!promptGenRagVisible)} />
            <TraitsPanel characterTraits={characterTraits} effectiveTraits={effectiveTraits} editedTraits={editedTraits} isExpressionMode={isExpressionMode} traitGlobalCategories={traitGlobalCategories} useQwen={useQwen} identityFromReference={identityFromReference} traitsError={traitsError} appliedPromptTraitIds={appliedPromptTraitIds} addingCategoryId={addingCategoryId} addingText={addingText} setAddingText={setAddingText} editingTraitId={editingTraitId} editingText={editingText} setEditingText={setEditingText} combinations={combinations} activeCombinationId={activeCombinationId} onApplyCombination={handleApplyCombination} onSaveTempScheme={handleSaveTempScheme} onDeleteCombination={handleDeleteCombination} onResetTraits={handleResetTraits} onConfirmEditTrait={handleConfirmEditTrait} onCancelEditTrait={handleCancelEditTrait} onStartEditTrait={handleStartEditTrait} onToggleTraitEnabledLocal={handleToggleTraitEnabledLocal} onDeleteTrait={handleDeleteTrait} onUpdateTraitWeight={handleUpdateTraitWeight} onStartAddTrait={handleStartAddTrait} onConfirmAddTrait={handleConfirmAddTrait} onCancelAddTrait={handleCancelAddTrait} setEditedTraits={setEditedTraits} />
            {/* [2026-10-23] Qwen 参考图面板（仅 Qwen 引擎渲染，SDXL 不受影响） */}
            <QwenReferencePanel useQwen={useQwen} engineLabel={engineLabel} referenceCount={buildQwenReferences().length} referenceEnabled={referenceEnabled} onReferenceEnabledChange={setReferenceEnabled} useAvatarAsReference={useAvatarAsReference} onUseAvatarAsReferenceChange={setUseAvatarAsReference} useUploadedAssetsAsReference={useUploadedAssetsAsReference} onUseUploadedAssetsAsReferenceChange={setUseUploadedAssetsAsReference} useThreeViewAsReference={useThreeViewAsReference} onUseThreeViewAsReferenceChange={setUseThreeViewAsReference} useGeneralAsReference={useGeneralAsReference} onUseGeneralAsReferenceChange={setUseGeneralAsReference} manualReferences={manualReferences} onManualReferencesChange={setManualReferences} />
            {/* 2026-07-29 新增 - 用户自定义输出尺寸选择器（所有生成模式可见） */}
            <SizeSelector
              width={selectedSize.width}
              height={selectedSize.height}
              onChange={(w, h) => setSelectedSize({ width: w, height: h })}
            />
            <SdUnavailableAlert sdStatus={sdStatus} endpoint={sdConfig.endpoint} sdError={sdError} />
            <AdetailerWarning useQwen={useQwen} sdStatus={sdStatus} adetailerEnabled={sdConfig.adetailerEnabled} adetailerAvailable={adetailerAvailable} />
            <BatchModePanel batchStage={batchStage} batchProgress={batchProgress} batchSummary={batchSummary} batchItems={batchItems} stats={stats} customEmotionsCount={manifest?.customEmotions?.length ?? 0} currentEmotionLabel={currentEmotionLabel} sdStatus={sdStatus} initializing={initializing} onClose={onClose} onBatchStart={handleBatchStart} onBatchCancel={handleBatchCancel} overviewProps={paramsOverviewProps} />
          </>
        ) : (
          // 单次生成模式（single-expression / illustration / general / three-view）：
          // 左右两栏布局 — 左栏包含所有参数区域（renderHeader + renderTraitsPanel + SizeSelector
          // + 警告 + 参数面板），永远显示不被遮挡；右栏显示状态/图片（idle 提示 / generating
          // Spin / success 图片预览 / failed 错误），根据 singleStage 互斥切换。
          // 【Spec: fix-asset-trait-and-scene-defects §5.8】
          <div style={{ display: 'flex', gap: 0, alignItems: 'stretch' }}>
            {/* 左栏：所有参数区域（携带角色特征等永远可见） */}
            <div
              style={{
                flex: '1 1 50%',
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
                padding: '0 12px 0 0',
                borderRight: '1px solid rgba(255, 255, 255, 0.06)',
              }}
            >
              <HeaderBar characterName={characterName} mode={mode} useQwen={useQwen} isQwenEngine={isQwenEngine} engineLabel={engineLabel} sdConfig={sdConfig} targetSlot={targetSlot} sdStatus={sdStatus} sdError={sdError} />
              {/* 【Spec: add-prompt-generation-in-asset-modal】提示词生成面板（携带角色特征区域正上方） */}
              <PromptGenPanel allCategories={allTraitCategories} input={promptGenInput} onInputChange={setPromptGenInput} loading={promptGenLoading} onGenerate={handleGenerateTraitPrompts} result={promptGenResult} onApply={handleApplyGeneratedTraits} onDiscard={handleDiscardGeneratedTraits} ragDebug={promptGenRagDebug} ragVisible={promptGenRagVisible} onToggleRag={() => setPromptGenRagVisible(!promptGenRagVisible)} />
              <TraitsPanel characterTraits={characterTraits} effectiveTraits={effectiveTraits} editedTraits={editedTraits} isExpressionMode={isExpressionMode} traitGlobalCategories={traitGlobalCategories} useQwen={useQwen} identityFromReference={identityFromReference} traitsError={traitsError} appliedPromptTraitIds={appliedPromptTraitIds} addingCategoryId={addingCategoryId} addingText={addingText} setAddingText={setAddingText} editingTraitId={editingTraitId} editingText={editingText} setEditingText={setEditingText} combinations={combinations} activeCombinationId={activeCombinationId} onApplyCombination={handleApplyCombination} onSaveTempScheme={handleSaveTempScheme} onDeleteCombination={handleDeleteCombination} onResetTraits={handleResetTraits} onConfirmEditTrait={handleConfirmEditTrait} onCancelEditTrait={handleCancelEditTrait} onStartEditTrait={handleStartEditTrait} onToggleTraitEnabledLocal={handleToggleTraitEnabledLocal} onDeleteTrait={handleDeleteTrait} onUpdateTraitWeight={handleUpdateTraitWeight} onStartAddTrait={handleStartAddTrait} onConfirmAddTrait={handleConfirmAddTrait} onCancelAddTrait={handleCancelAddTrait} setEditedTraits={setEditedTraits} />
              {/* [2026-10-23] Qwen 参考图面板（仅 Qwen 引擎渲染，SDXL 不受影响） */}
              <QwenReferencePanel useQwen={useQwen} engineLabel={engineLabel} referenceCount={buildQwenReferences().length} referenceEnabled={referenceEnabled} onReferenceEnabledChange={setReferenceEnabled} useAvatarAsReference={useAvatarAsReference} onUseAvatarAsReferenceChange={setUseAvatarAsReference} useUploadedAssetsAsReference={useUploadedAssetsAsReference} onUseUploadedAssetsAsReferenceChange={setUseUploadedAssetsAsReference} useThreeViewAsReference={useThreeViewAsReference} onUseThreeViewAsReferenceChange={setUseThreeViewAsReference} useGeneralAsReference={useGeneralAsReference} onUseGeneralAsReferenceChange={setUseGeneralAsReference} manualReferences={manualReferences} onManualReferencesChange={setManualReferences} />
              {/* [2026-10-23] 立绘裸体开关（仅 Qwen + illustration 模式渲染） */}
              <IllustrationNudePanel useQwen={useQwen} mode={mode} illustrationNude={illustrationNude} onChange={setIllustrationNude} />
              <SizeSelector
                width={selectedSize.width}
                height={selectedSize.height}
                onChange={(w, h) => setSelectedSize({ width: w, height: h })}
              />
              {/* 视角镜头选择（2026-08-06 新增，2026-08-06 重构为按模式默认值）
                  * 三视图模式不渲染（视角由 targetSlot 程序化决定 front/side/back，不可用户选择）
                  * 立绘/表情（SDXL）/一般图像模板含 {camera} 占位符，选中 tag 由 applyTraitsAndLora 替换
                  * 弹窗打开/模式切换时自动初始化为模式默认值（立绘=full body，表情=portrait, looking at viewer）
                  * 生成中禁用，避免切换
                  * [2026-10-23] Qwen-Image 2.1 下不渲染：视角由自然语言描述（景别/构图句子）表达，
                  *   CameraAngleSelector 输出的是 SDXL 标签（full_body / from above 等），属于标签式控制（AC-4）。 */}
              {mode !== 'three-view' && !useQwen && (
                <CameraAngleSelector
                  value={selectedCameraAngle}
                  onChange={setSelectedCameraAngle}
                  disabled={singleStage === 'generating' || singleStage === 'analyzing'}
                />
              )}
              <SdUnavailableAlert sdStatus={sdStatus} endpoint={sdConfig.endpoint} sdError={sdError} />
              <AdetailerWarning useQwen={useQwen} sdStatus={sdStatus} adetailerEnabled={sdConfig.adetailerEnabled} adetailerAvailable={adetailerAvailable} />
              <ParamsColumn mode={mode} singleEmotionLabel={singleEmotionLabel} threeViewSlotLabel={threeViewSlotLabel} useQwen={useQwen} engineLabel={engineLabel} consistencyEnabled={consistencyEnabled} setConsistencyEnabled={setConsistencyEnabled} consistencyRefSource={consistencyRefSource} setConsistencyRefSource={setConsistencyRefSource} consistencyPresetId={consistencyPresetId} setConsistencyPresetId={setConsistencyPresetId} consistencyWeight={consistencyWeight} setConsistencyWeight={setConsistencyWeight} consistencyManualRef={consistencyManualRef} setConsistencyManualRef={setConsistencyManualRef} seed={seed} setSeed={setSeed} currentSentSeed={currentSentSeed} sdConditioning={sdConditioning} singleStage={singleStage} positivePrompt={positivePrompt} setPositivePrompt={setPositivePrompt} negativePrompt={negativePrompt} setNegativePrompt={setNegativePrompt} qwenExtraDescription={qwenExtraDescription} setQwenExtraDescription={setQwenExtraDescription} onResetSeed={handleResetSeed} sdStatus={sdStatus} initializing={initializing} onSingleGenerate={handleSingleGenerate} onMinimalGenerate={handleMinimalGenerate} overviewProps={paramsOverviewProps} />
            </div>
            {/* 右栏：状态/图片（idle/generating/success/failed 互斥显示） */}
            <div
              style={{
                flex: '1 1 50%',
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
                padding: '0 0 0 12px',
              }}
            >
              <StatusColumn mode={mode} singleEmotionLabel={singleEmotionLabel} threeViewSlotLabel={threeViewSlotLabel} useQwen={useQwen} engineLabel={engineLabel} isQwenEngine={isQwenEngine} singleStage={singleStage} singleError={singleError} generatedImage={generatedImage} generatedImages={generatedImages} currentImageIndex={currentImageIndex} currentSentPrompt={currentSentPrompt} currentSentSeed={currentSentSeed} seed={seed} savingSeed={savingSeed} onPrevImage={handlePrevImage} onNextImage={handleNextImage} onCopySentPrompt={handleCopySentPrompt} onSaveSeed={handleSaveSeed} onSingleSave={handleSingleSave} onRegenerate={handleRegenerate} onClose={onClose} />
            </div>
          </div>
        )
      )}

      {/* [2026-10-25] 反馈驱动重生成弹窗：居中；点遮罩 / 取消 / ESC 均可关闭（AI 修正中禁用） */}
      <Modal
        open={feedbackOpen}
        centered
        title="重新生成前，请告诉 AI 哪里不满意"
        onCancel={() => { if (!feedbackLoading) setFeedbackOpen(false); }}
        maskClosable={!feedbackLoading}
        closable={!feedbackLoading}
        keyboard={!feedbackLoading}
        footer={[
          <Button
            key="cancel"
            onClick={() => setFeedbackOpen(false)}
            disabled={feedbackLoading}
          >
            取消
          </Button>,
          <Button
            key="confirm"
            type="primary"
            loading={feedbackLoading}
            onClick={handleConfirmFeedback}
          >
            确认重生成
          </Button>,
        ]}
      >
        <div
          style={{
            marginBottom: 10,
            color: 'rgba(255,255,255,0.75)',
            lineHeight: 1.7,
            fontSize: 13,
          }}
        >
          请描述您对当前生成结果的不满意之处，我们将根据您的反馈优化生成效果
        </div>
        <Input.TextArea
          rows={5}
          value={feedbackText}
          onChange={(e) => setFeedbackText(e.target.value)}
          placeholder="例如：腿太粗了，脚太大了；背景不够清晰；手部姿势不自然…"
          disabled={feedbackLoading}
          maxLength={500}
          showCount
          autoFocus
        />
        {feedbackLoading && (
          <div style={{ marginTop: 8, color: 'rgba(255,255,255,0.45)', fontSize: 12 }}>
            AI 正在根据您的反馈修正提示词，请稍候…
          </div>
        )}
      </Modal>

      {/* LoRA 模型选择弹窗（Spec: add-lora-model-selection / Task 5） */}
      {/* 【重点标记 - 按角色独立存储 LoRA（2026-07-29 bug 修复）】
          选择结果保存到当前角色卡专属存储，而非全局 setting.sdWebui.selectedLoras，
          确保不同角色使用各自的 LoRA 模型。 */}
      <LoraSelectModal
        open={loraModalOpen}
        endpoint={sdConfig.endpoint}
        selectedLoras={characterLoras}
        onConfirm={(loras) => {
          saveCharacterLoras(characterCardId, loras);
          setLoraModalOpen(false);
        }}
        onCancel={() => setLoraModalOpen(false)}
      />
    </Modal>
  );
};

export default AssetGenerateModal;
