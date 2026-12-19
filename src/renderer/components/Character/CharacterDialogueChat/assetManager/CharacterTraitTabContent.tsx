import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, message, Spin, Empty, Tooltip, Tag, Collapse, Select, Alert } from 'antd';
import { AppModal as Modal } from '../../../Common/AppModal';
import { DeleteOutlined, PlusOutlined, ThunderboltOutlined, SaveOutlined, EyeOutlined, FolderAddOutlined, EditOutlined, ClearOutlined } from '@ant-design/icons';
import { SYSTEM_TRAIT_CATEGORIES, UNCATEGORIZED_CATEGORY, UNCATEGORIZED_CATEGORY_ID, type CategorizedTrait, type CharacterTraitItem, type TraitCategory } from '@shared/types';
import { isNaturalLanguageEngine, normalizeImageEngine, type ImageEngineType } from '../imageEngine';
import { loadSdWebuiConfig } from '@shared/utils/sdConfigLoader';
import LoraSelectModal from '../LoraSelectModal';
import RagQualityReport, { type RagDebugData } from '../RagQualityReport';
import TraitChip from './TraitChip';
import PromptGenPanel from '../assetGenerate/PromptGenPanel';
import { useSettingStore } from '../../../../stores/settingStore';
import { useCharacterTraitStore } from '../../../../stores/characterTraitStore';
import { useCharacterLoraStore } from '../../../../stores/characterLoraStore';
import { TagAutocomplete } from '../../../Common';

/**
 * 角色特征 Tab 内容（Spec: add-asset-and-trait-management / Task 9.5 + add-trait-category-grouping / Task 5）
 *
 * 重构为「分类分组面板 + 组合方案工具栏」（Task 5）：
 * - 顶部工具栏：「AI 生成特征」+「保存」+「组合方案」下拉（切换/保存当前为方案/删除方案）+ 启用统计
 * - 分类分组面板：系统分类 + 自定义分类 + 未分类，按 order 升序；每分类可折叠，展示该分类下特征 chip
 * - 特征 chip 交互：
 *   - 启用/禁用切换（点击左侧圆点 → toggleTraitEnabled，enabled=亮色/disabled=灰色半透明）
 *   - 编辑文字（点击文字进入编辑态 → updateTrait，回车保存 / Esc 取消 / 失焦自动保存）
 *   - 删除（关闭按钮 → removeTrait）
 *   - 移动到分类（SwapOutlined 下拉 → moveTrait）
 * - 分类头操作：自定义分类支持重命名/删除；工具栏附近提供「新建分类」入口
 * - 底部添加区：输入框 + 目标分类下拉（默认未分类）+ 「添加」按钮
 * - 保留：角色外观描述编辑区 / LoRA 模型配置 / AI 生成特征（含多模态）
 *
 * 打开 Tab 时 useEffect 调 characterTraitStore.loadTraits(characterCardId)
 *
 * v2 升级要点（Task 5 / 修复 Task 4 遗留 TS 错误）：
 * - editingIndex:number → editingTraitId:string|null（v2 按 id 定位，index 在分类面板中不稳定）
 * - removeTrait(index) → removeTrait(traitId)
 * - updateTrait(index, value) → updateTrait(traitId, newValue)
 * - saveTraits(cardId, traits, desc) → saveTraits(cardId, appearanceDescription?)
 * - 渲染 {trait} → {trait.text}（traits 现为 CharacterTraitItem[]）
 */
const CharacterTraitTabContent: React.FC<{
  characterCardId: string;
  /** 角色描述，供 Task 13 AI 生成特征使用 */
  characterDescription?: string;
  /** 角色个性，供 Task 13 AI 生成特征使用 */
  characterPersonality?: string;
  /** 角色场景，供 Task 13 AI 生成特征使用 */
  characterScenario?: string;
}> = ({ characterCardId, characterDescription, characterPersonality, characterScenario }) => {
  // ====== v2 store state + actions（Task 4 升级后的完整 API） ======
  // 【重点标记 - 全局分类字典】Spec: fix-asset-trait-and-scene-defects / Task 4
  // - 订阅 `globalCategories`（跨角色卡共享，由 categoryDictionary.load() 填充）
  // - 不再订阅 `customCategories`（已废弃，永远为 []）
  // - 分类 CRUD 改为异步 actions：createCategory / renameCategory / deleteCategory
  //   （通过 IPC 写入全局字典 trait-categories.json，不再写入角色卡 manifest）
  const {
    traits,
    globalCategories,
    combinations,
    activeCombinationId,
    appearanceDescription,
    loading,
    error: storeError,
    loadTraits,
    saveTraits,
    addTrait,
    removeTrait,
    updateTrait,
    setTraits,
    setAppearanceDescription,
    clearTraits,
    createCategory,
    renameCategory,
    deleteCategory,
    moveTrait,
    toggleTraitEnabled,
    // 【Spec: add-sdxl-prompt-weight-support / Task 8.3】权重编辑器调用的 store action
    updateTraitWeight,
    saveCombination,
    overwriteCombination,
    applyCombination,
    deleteCombination,
  } = useCharacterTraitStore();
  // TODO(perf): 整体订阅，待拆分为 selector（25+ 字段，>5 暂缓）

  // ====== [2026-10-23] 当前生成引擎（决定特征 Tab 的身份：数据源 vs 提示词语法） ======
  // Spec: qwen-image-2-1-… / AC-10 / NFR-4
  // 标签（golden_hair / tall / athletic）是**角色外观的客观数据**，两种引擎都需要；
  // 但 SDXL 把它当提示词语法直接用，Qwen 侧要把它翻译成自然语言描述。因此同一份数据
  // 在 Qwen 下的主展示应是「外观描述」而非标签 chips + 标签库质检。
  const [traitEngine, setTraitEngine] = useState<ImageEngineType>('sdxl');
  useEffect(() => {
    let cancelled = false;
    loadSdWebuiConfig().then((cfg) => {
      if (cancelled) return;
      // [2026-11-13] 四值引擎直存（Spec: integrate-minimax-h3-and-anima-image-models Task 4.3）：
      // 横幅可显示真实引擎名；范式判断统一走 isNaturalLanguageEngine（下方 traitUseQwen）
      setTraitEngine(normalizeImageEngine(cfg.modelType));
    }).catch(() => { /* 读配置失败保持 sdxl（改造前行为） */ });
    return () => { cancelled = true; };
  }, [characterCardId]);
  // [2026-11-13] 自然语言范式 = Qwen ∪ MiniMax-H3（Spec: integrate-minimax-h3-and-anima-image-models）
  const traitUseQwen = isNaturalLanguageEngine(traitEngine);

  // ====== 检测当前 AI 引擎是否支持视觉（图片识别） ======
  const setting = useSettingStore(s => s.setting);
  // 【重点标记 - 按角色独立存储 LoRA（2026-07-29 bug 修复）】
  // 不再使用全局 setting.sdWebui.selectedLoras，改为按角色卡独立持久化
  const characterLoras = useCharacterLoraStore(s => s.loras);
  const loadCharacterLoras = useCharacterLoraStore(s => s.loadLoras);
  const saveCharacterLoras = useCharacterLoraStore(s => s.saveLoras);
  const activeEngine = setting?.aiEngines?.find((e) => e.id === setting?.activeEngineId);
  const supportsVision = activeEngine?.capabilities?.supportsVision === true;

  // ====== 本地编辑状态 ======
  const [newTrait, setNewTrait] = useState<string>('');
  /** 底部添加区目标分类（默认未分类） */
  const [newTraitCategoryId, setNewTraitCategoryId] = useState<string>(UNCATEGORIZED_CATEGORY_ID);
  /** 当前正在编辑的特征 traitId；null 表示无编辑态（v2 改用 id 定位，index 在分类面板中不稳定） */
  const [editingTraitId, setEditingTraitId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);
  /** AI 生成特征中标志（Task 13 接入 ai:generateCharacterTraits IPC） */
  const [aiGenerating, setAiGenerating] = useState<boolean>(false);
  /** RAG 质检报告数据（AI 生成特征后填充，含检索参考 + 标签验证结果） */
  const [ragDebug, setRagDebug] = useState<RagDebugData | null>(null);
  /** RAG 质检报告面板展开状态 */
  const [ragReportVisible, setRagReportVisible] = useState<boolean>(false);
  /** 角色外观描述本地编辑态（与 store 同步） */
  const [editingDescription, setEditingDescription] = useState<string>('');
  /** LoRA 选择弹窗开关 */
  const [loraModalOpen, setLoraModalOpen] = useState<boolean>(false);
  /** 折叠面板折叠集合（按分类 id；不在集合中则展开，新增分类自动展开） */
  const [collapsedCategoryIds, setCollapsedCategoryIds] = useState<Set<string>>(new Set());

  // ====== 提示词生成面板状态（Spec: replace-dynamic-scene-with-prompt-gen / Task 9） ======
  // 用户在组合方案工具栏下方输入自然语言 → 调用 ai:generateTraitPrompts IPC →
  // 主进程 L0-L5 审计 + RAG 标签库参考注入 → 返回 CategorizedTrait[] + ragDebug →
  // 用户确认「应用」调 store.setTraits 合并到现有特征列表（store 内部 saveTraits 持久化）。
  // 视觉风格：紫色边框 + ThunderboltOutlined（与 AssetGenerateModal 的 renderPromptGenPanel 一致）。
  /** 用户输入的提示词文本（如 "red hair, blue dress, forest background"） */
  const [promptGenInput, setPromptGenInput] = useState<string>('');
  /** AI 生成的分类特征（CategorizedTrait[]，应用前暂存，不直接写入 store） */
  const [promptGenResult, setPromptGenResult] = useState<CategorizedTrait[] | null>(null);
  /** AI 调用 loading（控制生成按钮 disabled + loading 图标） */
  const [promptGenLoading, setPromptGenLoading] = useState<boolean>(false);
  /** RAG 质检报告（inline 类型对齐 RagQualityReport 组件的 RagDebugData 接口） */
  const [promptGenRagDebug, setPromptGenRagDebug] = useState<RagDebugData | null>(null);
  /** RAG 质检面板可见性（用户可折叠/展开，默认展开） */
  const [promptGenRagVisible, setPromptGenRagVisible] = useState<boolean>(true);
  /**
   * 已应用的提示词生成特征 ID 集合（renderTraitChip 据此显示「✨ 新增」徽标）。
   * 应用后新 id 进入 store.traits；setTraits 内部会为新项生成新 id（path 4），
   * 本组件通过 diff store 状态获取实际写入的 id 并加入此集合。
   */
  const [appliedPromptTraitIds, setAppliedPromptTraitIds] = useState<Set<string>>(new Set());


  // ====== 通用文本输入弹窗（新建分类 / 重命名分类 / 保存组合方案 复用） ======
  const [promptModal, setPromptModal] = useState<{
    open: boolean;
    title: string;
    label: string;
    placeholder: string;
    value: string;
    confirmText: string;
    onOk: (value: string) => void;
  }>({ open: false, title: '', label: '', placeholder: '', value: '', confirmText: '确定', onOk: () => {} });

  // 当 store 中的外观描述变化时（加载完成 / AI 生成后），同步到本地编辑态
  useEffect(() => {
    setEditingDescription(appearanceDescription || '');
  }, [appearanceDescription]);

  // 编辑输入框 ref（用于聚焦）
  const editingInputRef = useRef<HTMLInputElement | null>(null);

  // ====== 打开 Tab 时加载特征 + LoRA ======
  useEffect(() => {
    if (characterCardId) {
      loadTraits(characterCardId);
      loadCharacterLoras(characterCardId);
    }
  }, [characterCardId, loadTraits, loadCharacterLoras]);

  // ====== 派生数据：全部分类（系统 + 全局自定义 + 未分类），按 order 升序 ======
  // 【重点标记 - 使用 globalCategories】Spec: fix-asset-trait-and-scene-defects / Task 4
  // - 自定义分类来源改为 `globalCategories`（跨角色卡共享的全局字典缓存）
  // - 系统分类由 `SYSTEM_TRAIT_CATEGORIES` 常量提供，未分类由 `UNCATEGORIZED_CATEGORY` 提供
  const allCategories = useMemo<TraitCategory[]>(
    () =>
      [...SYSTEM_TRAIT_CATEGORIES, ...globalCategories, UNCATEGORIZED_CATEGORY].sort(
        (a, b) => a.order - b.order
      ),
    [globalCategories],
  );

  // ====== 派生数据：按分类分组特征 ======
  const traitsByCategory = useMemo<Record<string, CharacterTraitItem[]>>(() => {
    const map: Record<string, CharacterTraitItem[]> = {};
    for (const cat of allCategories) {
      map[cat.id] = [];
    }
    for (const trait of traits) {
      if (!map[trait.categoryId]) {
        // 防御：categoryId 不在已知分类中（理论上不会发生），归入未分类
        map[UNCATEGORIZED_CATEGORY_ID] = map[UNCATEGORIZED_CATEGORY_ID] || [];
        map[UNCATEGORIZED_CATEGORY_ID].push(trait);
      } else {
        map[trait.categoryId].push(trait);
      }
    }
    return map;
  }, [allCategories, traits]);

  // ====== 派生数据：已启用特征数（SubTask 5.1 启用统计） ======
  const enabledCount = useMemo(() => traits.filter((t) => t.enabled).length, [traits]);

  // ====== 派生数据：折叠面板 activeKey（全部分类 id 减去折叠集合） ======
  const expandedCategoryKeys = useMemo(
    () => allCategories.map((c) => c.id).filter((id) => !collapsedCategoryIds.has(id)),
    [allCategories, collapsedCategoryIds],
  );

  // ====== 添加特征（带目标分类，SubTask 5.5） ======
  const handleAddTrait = useCallback(() => {
    const trimmed = newTrait.trim();
    if (!trimmed) {
      message.warning('特征不能为空');
      return;
    }
    const result = addTrait(trimmed, newTraitCategoryId);
    if (result.success) {
      setNewTrait('');
    } else {
      message.warning(result.error || '添加特征失败');
    }
  }, [newTrait, newTraitCategoryId, addTrait]);

  // ====== 删除特征（v2 改用 traitId） ======
  const handleRemoveTrait = useCallback(
    (traitId: string) => {
      const result = removeTrait(traitId);
      if (!result.success) {
        message.error(result.error || '移除特征失败');
      }
    },
    [removeTrait],
  );

  // ====== 编辑特征（v2 改用 traitId） ======
  const handleStartEdit = useCallback(
    (traitId: string) => {
      const target = traits.find((t) => t.id === traitId);
      setEditingTraitId(traitId);
      setEditingValue(target?.text || '');
      // 等下一帧聚焦，确保 input 已渲染
      setTimeout(() => {
        editingInputRef.current?.focus();
        editingInputRef.current?.select();
      }, 0);
    },
    [traits],
  );

  const handleCancelEdit = useCallback(() => {
    setEditingTraitId(null);
    setEditingValue('');
  }, []);

  const handleSaveEdit = useCallback(
    (traitId: string) => {
      const result = updateTrait(traitId, editingValue);
      if (result.success) {
        setEditingTraitId(null);
        setEditingValue('');
      } else {
        message.warning(result.error || '更新特征失败');
      }
    },
    [editingValue, updateTrait],
  );

  // ====== 切换特征启用（SubTask 5.3，进入手动模式由 store 处理） ======
  const handleToggleEnabled = useCallback(
    (traitId: string) => {
      const result = toggleTraitEnabled(traitId);
      if (!result.success) {
        message.warning(result.error || '切换启用状态失败');
      }
    },
    [toggleTraitEnabled],
  );

  // ====== 移动特征到分类（SubTask 5.3） ======
  const handleMoveTrait = useCallback(
    (traitId: string, targetCategoryId: string) => {
      const result = moveTrait(traitId, targetCategoryId);
      if (!result.success) {
        message.warning(result.error || '移动特征失败');
      }
    },
    [moveTrait],
  );

  // ====== 更新特征权重（Spec: add-sdxl-prompt-weight-support / Task 8.3） ======
  // 直接调 store action 修改本地 state（与 handleToggleEnabled / handleMoveTrait 同模式），
  // 持久化由用户点击「保存」按钮统一调用 saveTraits 落盘（「保存=流程结束」是错误假设，
  // 权重编辑立即生效到 store，但写盘仍需显式保存）。
  // 不显示成功消息：与其他行内编辑 handler 保持一致（仅失败时 warning）。
  const handleUpdateTraitWeight = useCallback(
    (traitId: string, weight: number | undefined) => {
      const result = updateTraitWeight(traitId, weight);
      if (!result.success) {
        message.warning(result.error || '更新权重失败');
      }
    },
    [updateTraitWeight],
  );

  // ====== 保存特征（v2 签名：saveTraits(cardId, appearanceDescription?)） ======
  const handleSaveTraits = useCallback(async () => {
    if (!characterCardId) return;
    setSaving(true);
    try {
      // 保存时持久化完整 v2 数据（traits / combinations / activeCombinationId + 外观描述）
      // 注：customCategories 字段固定为 []（Spec: fix-asset-trait-and-scene-defects / Task 4），
      // 自定义分类由全局字典 trait-categories.json 独立持久化，不通过 saveTraits 写入
      const result = await saveTraits(characterCardId, editingDescription);
      if (result.success) {
        message.success('特征已保存');
      } else {
        message.error(result.error || '保存特征失败');
      }
    } finally {
      setSaving(false);
    }
  }, [characterCardId, editingDescription, saveTraits]);

  // ====== 清空所有特征标签 + 质检报告（Spec: add-clear-traits-button） ======
  // 用户点击「清空」按钮时触发：
  //  1. 二次确认（Modal.confirm）—— 清空是不可逆操作，避免误触
  //  2. 调 clearTraits() 清空全部特征 + 外观描述（绕过 setTraits 的 MERGE 策略，含已分类项）
  //  3. 清空 ragDebug 质检报告（setRagDebug(null)）+ 收起报告面板
  //  4. 清空 editingDescription 本地编辑态（与 store appearanceDescription 同步）
  // 仅清空本地 state，不调 IPC；用户需点「保存」才持久化清空结果
  // 不清空 combinations / globalCategories（组合方案 + 分类体系保留）
  const handleClearAll = useCallback(() => {
    // 无特征且无质检报告时无需清空，直接提示
    if (traits.length === 0 && !ragDebug) {
      message.info('当前没有特征标签和质检报告可清空');
      return;
    }
    Modal.confirm({
      title: '清空所有特征标签和质检报告？',
      content:
        '此操作将清空当前所有特征标签（含已分类项）、外观描述和 RAG 质检报告。组合方案和分类体系会保留。清空后需点击「保存」才会持久化到角色卡。',
      okText: '清空',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => {
        const result = clearTraits();
        if (!result.success) {
          message.error(result.error || '清空特征失败');
          return;
        }
        // 清空质检报告 + 收起面板（角色特征报告清空）
        setRagDebug(null);
        setRagReportVisible(false);
        // 清空外观描述本地编辑态（与 store appearanceDescription 同步清空）
        setEditingDescription('');
        message.success('已清空所有特征标签和质检报告，请点击「保存」以持久化');
      },
    });
  }, [traits.length, ragDebug, clearTraits]);

  // ====== AI 生成特征（Task 13 接入 ai:generateCharacterTraits IPC） ======
  // 【重点标记 - 多模态综合特征提取】当 AI 引擎 supportsVision=true 时，
  // 同时发送角色描述文本 + 角色卡 PNG 图片给多模态模型，综合提取更完整的特征 tag。
  const handleAIGenerateTraits = useCallback(async () => {
    if (!characterCardId) {
      message.warning('请先选择角色卡');
      return;
    }
    if (!characterDescription && !characterPersonality && !characterScenario) {
      message.warning('角色卡缺少描述信息，无法生成特征');
      return;
    }

    // 已有特征时二次确认（v2 setTraits 采用 MERGE 策略：仅替换未分类项，已归类项保留）
    if (traits.length > 0) {
      const confirmed = await new Promise<boolean>((resolve) => {
        Modal.confirm({
          title: 'AI 生成将替换未分类特征',
          content: `当前已有 ${traits.length} 个特征，AI 生成将替换「未分类」中的特征（已手动归类的特征保留）。是否继续？`,
          okText: '继续生成',
          // 注：antd v6 移除了 okType: 'warning'，改用 okButtonProps.danger 标红以表达破坏性
          okButtonProps: { danger: true },
          cancelText: '取消',
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        });
      });
      if (!confirmed) return;
    }

    setAiGenerating(true);
    try {
      // 【重点标记 - 多模态综合特征提取】supportsVision=true 时附带角色卡图片
      const result = await window.electronAPI.ai.generateCharacterTraits({
        characterCardId,
        description: characterDescription || '',
        personality: characterPersonality,
        scenario: characterScenario,
        includeImage: supportsVision,
        // 【重点标记 - 2026-10-23 修复：引擎参数此前从未传递】
        // 主进程 `generateCharacterTraits` 早已支持 `imageEngine` 并按引擎切换提取策略，
        // 但渲染层**一直没传**，导致 Qwen 专属逻辑从未生效（等同于死分支）。
        // Qwen 模式下的要求：**不提取角色特征**（外观取自参考图），只提取衣物与饰品。
        // [2026-11-13] IPC 契约仍为二值（characterTraitAIService 只认 sdxl/qwen-image-2.1）：
        // MiniMax-H3 与 Qwen 同属自然语言范式（外观取自描述/参考图），随 traitUseQwen 归入 'qwen-image-2.1' 分支
        imageEngine: traitUseQwen ? 'qwen-image-2.1' : 'sdxl',
      });

      if (result?.success && Array.isArray(result.traits)) {
        // 仅更新本地 state（MERGE 策略保留已分类项），用户可继续编辑后点击「保存」持久化
        const setResult = setTraits(result.traits);
        // 【重点标记 - 角色外观描述】AI 生成特征时同时返回外观描述，写入 store 本地 state
        if (result.appearanceDescription) {
          setAppearanceDescription(result.appearanceDescription);
        }
        // 【RAG 质检报告】存储 ragDebug 数据，自动展开报告面板
        if (result.ragDebug) {
          setRagDebug(result.ragDebug);
          setRagReportVisible(true);
        }
        if (setResult.success) {
          if (result.traits.length === 0) {
            message.info('AI 未能从角色描述中提取到视觉特征，请手动添加');
          } else {
            const modeText = supportsVision ? '（综合图片+文本）' : '（仅文本描述）';
            // 附加质检统计到成功消息
            const validCount = result.ragDebug?.tagValidation.filter((v) => v.isValid).length ?? 0;
            const totalCount = result.ragDebug?.tagValidation.length ?? 0;
            const ragHint = result.ragDebug?.enabled
              ? `，质检：${validCount}/${totalCount} 标签在库中`
              : '';
            message.success(`AI 生成了 ${result.traits.length} 个特征${modeText}${ragHint}，请确认后点击「保存」`);
          }
        } else {
          message.error(setResult.error || '写入特征失败');
        }
      } else {
        message.error(result?.error || 'AI 生成特征失败');
      }
    } catch (error) {
      console.error('[CharacterTraitTabContent] AI 生成特征失败:', error);
      message.error(error instanceof Error ? error.message : 'AI 生成特征失败');
    } finally {
      setAiGenerating(false);
    }
  }, [
    characterCardId,
    characterDescription,
    characterPersonality,
    characterScenario,
    traits.length,
    setTraits,
    setAppearanceDescription,
    supportsVision,
  ]);

  // ====== 提示词生成 handlers（Spec: replace-dynamic-scene-with-prompt-gen / Task 9） ======
  // 流程：用户输入提示词 → 调用 ai:generateTraitPrompts IPC → 主进程 L0-L5 审计 →
  //       返回 CategorizedTrait[] + ragDebug → 用户确认「应用」合并到 store.traits。
  // 与 AssetGenerateModal 的实现一致，区别：应用结果调 store.setTraits 直接持久化
  // （store 内部 MERGE + saveTraits），而非操作 editedTraits 工作副本。
  /**
   * 触发 AI 提示词生成。
   *
   * 入参：promptGenInput（用户输入的提示词文本）
   * 上下文：baseTraits（当前已有特征文本，逗号拼接，避免 LLM 重复生成已有 tag）
   *
   * 错误兜底：空输入 message.warning；IPC 失败 / 网络异常 message.error。
   * 成功后：暂存 promptGenResult + ragDebug（应用前不写入 store）。
   */
  const handleGenerateTraitPrompts = useCallback(async () => {
    const trimmed = promptGenInput.trim();
    if (!trimmed) {
      message.warning('请输入提示词');
      return;
    }
    setPromptGenLoading(true);
    setPromptGenRagDebug(null);
    try {
      // baseTraits = 当前已有特征文本（避免 LLM 重复生成已有 tag）
      const baseTraits = traits.map((t) => t.text).join(', ');
      const result = await window.electronAPI.ai.generateTraitPrompts({
        prompt: trimmed,
        baseTraits: baseTraits || undefined,
      });
      if (result?.success) {
        const generatedTraits = result.traits || [];
        if (generatedTraits.length === 0) {
          message.info('AI 未从提示词中提取到任何特征，请尝试更具体的描述');
        } else {
          message.success(`AI 生成 ${generatedTraits.length} 条特征，请确认后应用`);
        }
        setPromptGenResult(generatedTraits);
        if (result.ragDebug) {
          setPromptGenRagDebug(result.ragDebug);
          setPromptGenRagVisible(true);
        }
      } else {
        message.error(result?.error || 'AI 提示词生成失败');
        setPromptGenResult(null);
      }
    } catch (error) {
      console.error('[CharacterTraitTabContent] AI 提示词生成失败:', error);
      message.error(error instanceof Error ? error.message : 'AI 提示词生成失败');
      setPromptGenResult(null);
    } finally {
      setPromptGenLoading(false);
    }
  }, [promptGenInput, traits]);

  /**
   * 应用生成的特征到 store.traits（按生成顺序追加到末尾）。
   *
   * 策略：
   *  - 与已有特征去重：text（忽略大小写 + trim）已存在时跳过
   *  - 生成结果内部去重：AI 可能返回多条相同 tag，仅保留首条
   *  - 调用 store.setTraits([...existing, ...new])：setTraits 的 MERGE 策略在传入完整列表时
   *    会保留所有现有项（已分类项 path 1 保留 / 未分类项 path 2 因在传入集合中而保留）+ 追加新项（path 4）
   *  - setTraits 会为新项生成新 id（path 4，genTraitId），故通过 diff store 状态获取实际写入的 id，
   *    记录到 appliedPromptTraitIds（renderTraitChip 据此显示「✨ 新增」徽标）
   *  - 应用后清空 promptGenResult（避免重复应用导致重复追加）
   *
   * ⚠️ 去重 key 为 text 小写 + trim（与 AssetGenerateModal / SD 标签去重语义一致），
   *    跳过条数通过 message 告知用户，避免静默丢弃。
   */
  const handleApplyGeneratedTraits = useCallback(() => {
    if (!promptGenResult || promptGenResult.length === 0) {
      return;
    }
    // 构建已有特征的 text 集合（小写 + trim），用于与生成结果去重
    const existingTextKeys = new Set(traits.map((t) => t.text.trim().toLowerCase()));
    // 生成结果内部也需要去重（AI 可能返回多条相同 tag）
    const seenInBatch = new Set<string>();
    const newTraits: CategorizedTrait[] = [];
    let skipCount = 0;
    for (const trait of promptGenResult) {
      const key = trait.text.trim().toLowerCase();
      if (existingTextKeys.has(key) || seenInBatch.has(key)) {
        skipCount++;
        continue;
      }
      seenInBatch.add(key);
      newTraits.push({
        text: trait.text,
        categoryId: trait.categoryId,
        translation: trait.translation,
        originalText: trait.originalText,
        weight: trait.weight,
      });
    }
    // 全部重复：提示用户无新增，保留生成结果供用户参考（不清空 promptGenResult）
    if (newTraits.length === 0) {
      message.info(`生成的 ${promptGenResult.length} 条特征均已存在于当前列表，未追加重复项`);
      return;
    }
    // 调用 store.setTraits 合并：传入 [现有特征 + 新增特征]，MERGE 策略保留现有项 + 追加新项。
    // 注：setTraits 内部会为新项生成新 id（path 4），下方通过 diff 获取实际写入的 id。
    setTraits([...traits, ...newTraits]);
    // diff store 状态获取实际写入的新 id（setTraits path 4 用 genTraitId 重新生成 id）
    const freshTraits = useCharacterTraitStore.getState().traits;
    const newTexts = new Set(newTraits.map((t) => t.text));
    const newIds = freshTraits.filter((t) => newTexts.has(t.text)).map((t) => t.id);
    setAppliedPromptTraitIds((prev) => {
      const next = new Set(prev);
      for (const id of newIds) {
        next.add(id);
      }
      return next;
    });
    // 应用后清空生成结果（避免重复应用导致重复追加）
    setPromptGenResult(null);
    setPromptGenRagDebug(null);
    setPromptGenInput('');
    if (skipCount > 0) {
      message.success(`已追加 ${newTraits.length} 条特征，跳过 ${skipCount} 条重复项`);
    } else {
      message.success(`已追加 ${newTraits.length} 条 AI 生成特征到下方列表`);
    }
  }, [promptGenResult, traits, setTraits]);

  /**
   * 放弃生成的特征（清空生成结果与 RAG 报告，保留输入文本以便用户修改后重试）。
   */
  const handleDiscardGeneratedTraits = useCallback(() => {
    setPromptGenResult(null);
    setPromptGenRagDebug(null);
  }, []);

  // ====== 标签纠错撤销（RAG 质检报告 onRevertTrait 回调） ======
  // 自动替换的 tag 可在质检报告中点 ↩ 撤销，分两类场景：
  //  1. 规范化撤销 / 语义替换撤销：找到 store 中 text === replacedBy 的 trait，还原为 originalTag
  //  2. 颜色拆分撤销（splitColorTag 存在）：除还原 featureTag 为 originalTag 外，
  //     还需找到 text === splitColorTag 的新增 trait 调 removeTrait 删除
  // 同步更新 ragDebug 清除对应 item 的 replacedBy / splitTags 标记（保持 UI 一致）
  const handleRevertTrait = useCallback(
    (originalTag: string, replacedBy: string, splitColorTag?: string) => {
      const isSplitRevert = !!splitColorTag;
      // 1. 还原 featureTag trait 为 originalTag（拆分/规范化/语义替换 共用）
      const trait = traits.find((t) => t.text === replacedBy);
      if (!trait) {
        message.warning(`未找到标签 "${replacedBy}"，可能已被修改或删除`);
        return;
      }
      const result = updateTrait(trait.id, originalTag);
      if (!result.success) {
        message.error(result.error || '撤销替换失败');
        return;
      }

      // 2. 拆分撤销：删除新增的 colorPartTag trait
      if (isSplitRevert && splitColorTag) {
        const colorTrait = traits.find((t) => t.text === splitColorTag);
        if (colorTrait) {
          const removeResult = removeTrait(colorTrait.id);
          if (!removeResult.success) {
            // 删除失败不阻塞还原流程，仅提示（featureTag 已还原成功）
            message.warning(removeResult.error || `删除颜色标签 "${splitColorTag}" 失败`);
          }
        }
        // 注意：traits 闭包是撤销前的快照，colorTrait 已在上面查到；
        //       若未查到（用户已手动删除）则跳过删除，仅还原 featureTag
      }

      // 3. 同步更新 ragDebug：清除对应 item 的 replacedBy 与 splitTags（UI 不再显示"已替换/已拆分"）
      setRagDebug((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tagValidation: prev.tagValidation.map((v) =>
            v.replacedBy === replacedBy && v.tag === originalTag
              ? { ...v, replacedBy: undefined, splitTags: undefined }
              : v
          ),
        };
      });

      // 4. 撤销提示文案区分（拆分撤销 vs 规范化/语义替换撤销）
      if (isSplitRevert && splitColorTag) {
        message.success(`已撤销拆分：${replacedBy} + ${splitColorTag} → ${originalTag}`);
      } else {
        message.success(`已撤销替换：${replacedBy} → ${originalTag}`);
      }
    },
    [traits, updateTrait, removeTrait],
  );

  // ====== 末轮人工审核：手动替换未匹配标签（Spec: add-multi-round-tag-audit / Task 4.1） ======
  // 用户对 L0-L4 全失败的 tag（如 B-cup）输入替换词（如 medium_breasts）后回车触发：
  //  1. 找到 text === originalTag 的 trait 调 updateTrait(trait.id, replacement) 替换文本
  //  2. 调 IPC tagRag.addUserSynonymMapping(originalTag, replacement) 持久化到 user-synonym-map.json
  //     —— 下次 AI 生成同词时 L0 首轮命中 → medium_breasts（持续优化匹配率）
  //  3. 同步更新 ragDebug 对应项：manuallyReplaced=true, manualReplacement=replacement
  //     前端 RagQualityReport 据此显示紫色 🟣 徽标 + 撤销按钮
  // 失败处理：trait 不存在 → 警告；updateTrait 失败 → 错误提示；IPC 失败 → 警告（不阻塞替换）
  const handleManualReplace = useCallback(
    async (originalTag: string, replacement: string) => {
      // 1. 找到 text === originalTag 的 trait 并替换
      const trait = traits.find((t) => t.text === originalTag);
      if (!trait) {
        message.warning(`未找到标签 "${originalTag}"，可能已被修改或删除`);
        return;
      }
      const result = updateTrait(trait.id, replacement);
      if (!result.success) {
        message.error(result.error || '手动替换失败');
        return;
      }

      // 2. 调 IPC 持久化映射（异步，失败不阻塞替换流程，仅警告）
      //    下次 AI 生成同词时 L0 首轮命中 → replacement
      try {
        const ipcResult = await window.electronAPI.tagRag.addUserSynonymMapping({
          original: originalTag,
          replacement,
        });
        if (!ipcResult.success) {
          message.warning(`映射持久化失败：${ipcResult.error || '未知错误'}（替换已生效，但下次需重新指定）`);
        }
      } catch (err) {
        // IPC 异常不阻塞替换（trait 已更新），仅警告
        message.warning(
          `映射持久化异常：${err instanceof Error ? err.message : String(err)}（替换已生效，但下次需重新指定）`
        );
      }

      // 3. 同步更新 ragDebug：标记该项为已手动替换
      setRagDebug((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tagValidation: prev.tagValidation.map((v) =>
            v.tag === originalTag
              ? { ...v, manuallyReplaced: true, manualReplacement: replacement }
              : v
          ),
        };
      });

      message.success(`已手动替换：${originalTag} → ${replacement}（下次 AI 生成同词将自动命中）`);
    },
    [traits, updateTrait],
  );

  // ====== 撤销手动替换（Spec: add-multi-round-tag-audit / Task 4.2） ======
  // 用户点击紫色 🟣 徽标的撤销按钮时触发：
  //  1. 找到 text === replacement 的 trait 调 updateTrait(trait.id, originalTag) 还原
  //  2. 调 IPC tagRag.removeUserSynonymMapping(originalTag) 删除映射记录
  //     —— 用户撤销 = 映射不正确，避免下次 L0 命中错误映射
  //  3. 清除 ragDebug 对应项 manuallyReplaced/manualReplacement
  // 失败处理：trait 不存在 → 警告；updateTrait 失败 → 错误提示；IPC 失败 → 警告（不阻塞还原）
  const handleRevertManualReplace = useCallback(
    async (originalTag: string, replacement: string) => {
      // 1. 找到 text === replacement 的 trait 并还原为 originalTag
      const trait = traits.find((t) => t.text === replacement);
      if (!trait) {
        message.warning(`未找到标签 "${replacement}"，可能已被修改或删除`);
        return;
      }
      const result = updateTrait(trait.id, originalTag);
      if (!result.success) {
        message.error(result.error || '撤销手动替换失败');
        return;
      }

      // 2. 调 IPC 删除映射（异步，失败不阻塞还原流程，仅警告）
      try {
        const ipcResult = await window.electronAPI.tagRag.removeUserSynonymMapping({
          original: originalTag,
        });
        if (!ipcResult.success) {
          message.warning(
            `删除映射失败：${ipcResult.error || '未知错误'}（还原已生效，但映射记录仍存在，建议手动清理）`
          );
        }
      } catch (err) {
        message.warning(
          `删除映射异常：${err instanceof Error ? err.message : String(err)}（还原已生效，但映射记录仍存在）`
        );
      }

      // 3. 同步更新 ragDebug：清除手动替换标记
      setRagDebug((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tagValidation: prev.tagValidation.map((v) =>
            v.tag === originalTag
              ? { ...v, manuallyReplaced: undefined, manualReplacement: undefined }
              : v
          ),
        };
      });

      message.success(`已撤销手动替换：${replacement} → ${originalTag}`);
    },
    [traits, updateTrait],
  );

  // ====== 撤销 AI 兜底替换（Spec: add-ai-fallback-tag-audit） ======
  // 用户点击橙色 🤖 徽标的撤销按钮时触发：
  //  1. 找到 text === replacement 的 trait 调 updateTrait(trait.id, originalTag) 还原
  //     —— AI 兜底命中时 trait.text 已被替换为 replacement（canonicalName 或候选词）
  //  2. 调 IPC tagRag.removeUserSynonymMapping(originalTag) 删除 AI 兜底持久化的映射
  //     —— AI 兜底命中时已 addMapping 持久化，撤销 = 用户认为映射不正确，避免下次 L0 命中错误映射
  //  3. 清除 ragDebug 对应项 replacedBy/source/aiFallbackCandidates
  //     （保留 aiFallbackAttempted=true：UI 显示「已撤销，请手动编辑」，避免再次触发 AI 兜底）
  // 与 handleRevertManualReplace 的差异：
  //  - 触发来源不同（橙色 🤖 vs 紫色 🟣）
  //  - 撤销后保留 aiFallbackAttempted=true，UI 不再展示 ✏ 入口（避免循环），仅显示无效红 ❌
  //    用户如需重新指定，可改用其他已命中的 trait 入口或重新生成
  // 失败处理：trait 不存在 → 警告；updateTrait 失败 → 错误提示；IPC 失败 → 警告（不阻塞还原）
  const handleRevertAiFallback = useCallback(
    async (originalTag: string, replacement: string) => {
      // 1. 找到 text === replacement 的 trait 并还原为 originalTag
      const trait = traits.find((t) => t.text === replacement);
      if (!trait) {
        message.warning(`未找到标签 "${replacement}"，可能已被修改或删除`);
        return;
      }
      const result = updateTrait(trait.id, originalTag);
      if (!result.success) {
        message.error(result.error || '撤销 AI 兜底替换失败');
        return;
      }

      // 2. 调 IPC 删除映射（异步，失败不阻塞还原流程，仅警告）
      //    AI 兜底命中时已 addMapping 持久化，撤销需同步删除
      try {
        const ipcResult = await window.electronAPI.tagRag.removeUserSynonymMapping({
          original: originalTag,
        });
        if (!ipcResult.success) {
          message.warning(
            `删除映射失败：${ipcResult.error || '未知错误'}（还原已生效，但映射记录仍存在，建议手动清理）`
          );
        }
      } catch (err) {
        message.warning(
          `删除映射异常：${err instanceof Error ? err.message : String(err)}（还原已生效，但映射记录仍存在）`
        );
      }

      // 3. 同步更新 ragDebug：清除 AI 兜底命中标记，但保留 aiFallbackAttempted=true
      //    （已尝试过 AI 兜底，避免再次触发；UI 显示为 invalid 红色 ❌）
      setRagDebug((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tagValidation: prev.tagValidation.map((v) =>
            v.tag === originalTag && v.source === 'ai-fallback'
              ? {
                  ...v,
                  replacedBy: undefined,
                  source: undefined,
                  aiFallbackCandidates: undefined,
                  // aiFallbackAttempted 保留 true：标识已尝试过，避免下次再触发 LLM 调用
                }
              : v
          ),
        };
      });

      message.success(`已撤销 AI 兜底替换：${replacement} → ${originalTag}（请手动编辑或重新生成）`);
    },
    [traits, updateTrait],
  );

  // ====== 组合方案：应用（SubTask 5.1） ======
  // 选择「手动模式」（__manual__）时调 applyCombination(null) 取消激活，
  // 让下拉正确显示「手动模式」并保留当前特征列表供用户手动编辑。
  // （手动模式也可由 toggleTraitEnabled 自动触发 activeCombinationId=null）
  const handleApplyCombination = useCallback(
    (combinationId: string) => {
      if (combinationId === '__manual__') {
        applyCombination(null);
        return;
      }
      const result = applyCombination(combinationId);
      if (!result.success) {
        message.warning(result.error || '应用组合失败');
      }
    },
    [applyCombination],
  );

  // ====== 组合方案：保存当前启用集合为方案（SubTask 5.1） ======
  const handleOpenSaveCombination = useCallback(() => {
    if (enabledCount === 0) {
      message.warning('当前没有启用的特征，无法保存为方案');
      return;
    }
    setPromptModal({
      open: true,
      title: '保存组合方案',
      label: '方案名称',
      placeholder: '输入方案名称，如「日常出街」「战斗形态」',
      value: '',
      confirmText: '保存',
      onOk: (name) => {
        const trimmed = name.trim();
        if (!trimmed) {
          message.warning('方案名不能为空');
          return;
        }
        // 重名时弹二次确认框让用户选择覆盖或取消
        const existing = combinations.some((c) => c.name === trimmed);
        if (existing) {
          Modal.confirm({
            title: '覆盖已有方案',
            content: `已存在同名方案「${trimmed}」，是否覆盖其内容？`,
            okText: '覆盖',
            okButtonProps: { danger: true },
            cancelText: '取消',
            onOk: () => {
              const result = overwriteCombination(trimmed);
              if (result.success) {
                message.success(`方案「${trimmed}」已覆盖`);
                setPromptModal((s) => ({ ...s, open: false }));
              } else {
                message.warning(result.error || '覆盖组合失败');
              }
            },
          });
          return;
        }
        const result = saveCombination(trimmed);
        if (result.success) {
          message.success(`方案「${trimmed}」已保存`);
          setPromptModal((s) => ({ ...s, open: false }));
        } else {
          message.warning(result.error || '保存组合失败');
        }
      },
    });
  }, [enabledCount, combinations, saveCombination, overwriteCombination]);

  // ====== 组合方案：删除当前方案（SubTask 5.1） ======
  const handleDeleteCombination = useCallback(() => {
    if (!activeCombinationId) return;
    const combination = combinations.find((c) => c.id === activeCombinationId);
    if (!combination) return;
    Modal.confirm({
      title: '删除组合方案',
      content: `确认删除方案「${combination.name}」？此操作不影响特征本身，仅移除方案。`,
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => {
        const result = deleteCombination(activeCombinationId);
        if (!result.success) {
          message.error(result.error || '删除组合失败');
        } else {
          message.success('方案已删除');
        }
      },
    });
  }, [activeCombinationId, combinations, deleteCombination]);

  // ====== 分类 CRUD（SubTask 5.4） ======
  // 【重点标记 - 异步 IPC actions】Spec: fix-asset-trait-and-scene-defects / Task 4
  // - 旧实现调用同步 `addCategory` / `updateCategory` / `deleteCategory`（仅改本地 state，需再调 saveTraits 持久化到角色卡 manifest）
  // - 新实现调用异步 `createCategory` / `renameCategory` / `deleteCategory`（通过 IPC 直接写入全局字典 trait-categories.json，跨角色卡共享）
  // - onOk 改为 async 函数，await 异步结果后再决定 message / 关闭弹窗
  const handleOpenAddCategory = useCallback(() => {
    setPromptModal({
      open: true,
      title: '新建分类',
      label: '分类名称',
      placeholder: '输入分类名称，如「武器装备」「特殊标记」',
      value: '',
      confirmText: '创建',
      onOk: async (name) => {
        const trimmed = name.trim();
        if (!trimmed) {
          message.warning('分类名不能为空');
          return;
        }
        const result = await createCategory(trimmed);
        if (result.success) {
          message.success(`分类「${trimmed}」已创建`);
          setPromptModal((s) => ({ ...s, open: false }));
        } else {
          message.warning(result.error || '添加分类失败');
        }
      },
    });
  }, [createCategory]);

  const handleOpenRenameCategory = useCallback(
    (category: TraitCategory) => {
      setPromptModal({
        open: true,
        title: '重命名分类',
        label: '分类名称',
        placeholder: '输入新的分类名称',
        value: category.name,
        confirmText: '保存',
        onOk: async (name) => {
          const trimmed = name.trim();
          if (!trimmed) {
            message.warning('分类名不能为空');
            return;
          }
          const result = await renameCategory(category.id, trimmed);
          if (result.success) {
            message.success('分类已重命名');
            setPromptModal((s) => ({ ...s, open: false }));
          } else {
            message.warning(result.error || '重命名失败');
          }
        },
      });
    },
    [renameCategory],
  );

  const handleDeleteCategory = useCallback(
    (category: TraitCategory) => {
      const count = traits.filter((t) => t.categoryId === category.id).length;
      Modal.confirm({
        title: '删除分类',
        content: `删除分类「${category.name}」后，其下 ${count} 个特征将回退到「未分类」（特征本身不删除）。是否继续？`,
        okText: '删除',
        okButtonProps: { danger: true },
        cancelText: '取消',
        onOk: async () => {
          const result = await deleteCategory(category.id);
          if (!result.success) {
            message.error(result.error || '删除分类失败');
          } else {
            message.success('分类已删除');
          }
        },
      });
    },
    [traits, deleteCategory],
  );

  // ====== 折叠面板切换（SubTask 5.2，本地维护折叠状态，默认全部展开） ======
  const handleCollapseChange = useCallback(
    (keys: string | string[]) => {
      const expanded = Array.isArray(keys) ? keys : [keys];
      const expandedSet = new Set(expanded);
      // 折叠集合 = 全部分类 id 减去当前展开集合（新增分类不在折叠集合中，自动展开）
      const nextCollapsed = new Set<string>();
      for (const id of allCategories.map((c) => c.id)) {
        if (!expandedSet.has(id)) nextCollapsed.add(id);
      }
      setCollapsedCategoryIds(nextCollapsed);
    },
    [allCategories],
  );

  // ====== 移动到分类下拉菜单 items（SubTask 5.3） ======
  const moveMenuItems = useMemo(
    () => allCategories.map((c) => ({ key: c.id, label: c.name })),
    [allCategories],
  );

  const hasCharacter = !!characterCardId;

  // ====== 渲染分类面板头（SubTask 5.2 / 5.4：分类名 + 计数 + 自定义分类操作） ======
  const renderCategoryHeader = (category: TraitCategory) => {
    const list = traitsByCategory[category.id] || [];
    const enabledInCategory = list.filter((t) => t.enabled).length;
    return (
      <div
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', paddingRight: 4 }}
        onClick={(e) => {
          // 阻止按钮点击触发的折叠/展开（仅在点击操作区时阻止）
          if (e.target instanceof HTMLElement && e.target.closest('span[data-stop-collapse]')) {
            e.stopPropagation();
          }
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <span style={{ color: 'var(--text-primary, #e2e8f0)', fontWeight: 500 }}>
            {category.name}
          </span>
          <span style={{ color: 'var(--text-tertiary, #6b7280)', fontSize: 11 }}>
            （{enabledInCategory}/{list.length}）
          </span>
        </span>
        {/* 自定义分类支持重命名 / 删除；系统分类与未分类不可改 */}
        {!category.isSystem && (
          <span data-stop-collapse style={{ display: 'inline-flex', gap: 4 }} onClick={(e) => e.stopPropagation()}>
            <Tooltip title="重命名分类">
              <Button
                size="small"
                type="text"
                icon={<EditOutlined />}
                onClick={() => handleOpenRenameCategory(category)}
                style={{ color: 'var(--text-secondary, #94a3b8)' }}
              />
            </Tooltip>
            <Tooltip title="删除分类（特征回退未分类）">
              <Button
                size="small"
                type="text"
                icon={<DeleteOutlined />}
                onClick={() => handleDeleteCategory(category)}
                style={{ color: 'var(--text-secondary, #94a3b8)' }}
              />
            </Tooltip>
          </span>
        )}
      </div>
    );
  };


  return (
    <>
      {/* 顶部工具栏（SubTask 5.1：AI 生成 + 保存 + 组合方案下拉 + 启用统计） */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          marginBottom: 16,
          padding: 12,
          background: 'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.5))',
          borderRadius: 8,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ flex: '1 1 240px', minWidth: 0 }}>
          <div style={{ color: 'var(--text-primary, #e2e8f0)', fontSize: 13 }}>
            {traitUseQwen
              ? '管理角色的视觉特征。Qwen-Image 2.1 使用自然语言生成，这些特征会被翻译成中文描述写入画面提示词。'
              : '管理角色的视觉特征 tag，AI 生成图片时会自动携带这些特征以保持一致性。'}
          </div>
          <div style={{ color: 'var(--text-secondary, #94a3b8)', fontSize: 11, marginTop: 2 }}>
            已添加 {traits.length} 个特征，已启用 {enabledCount}/{traits.length}。修改后请点击「保存」持久化。
          </div>
          {/* 【重点标记 - 多模态综合特征提取用户提示】 */}
          <div style={{ color: supportsVision ? 'var(--success-color, #52c41a)' : 'var(--text-tertiary, #6b7280)', fontSize: 11, marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
            {supportsVision ? (
              <>
                <EyeOutlined style={{ fontSize: 12 }} />
                当前模型支持图片识别，点击「AI 生成特征」将同时发送角色描述和角色卡图片，综合提取特征
              </>
            ) : (
              '当前模型不支持图片识别，将仅根据角色描述文本提取特征。如需更精准的识别，请在设置中切换到多模态模型'
            )}
          </div>
        </div>

        {/* 组合方案下拉 + 保存/删除方案 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span style={{ color: 'var(--text-secondary, #94a3b8)', fontSize: 12 }}>组合方案</span>
          <Select
            size="small"
            value={activeCombinationId ?? '__manual__'}
            onChange={handleApplyCombination}
            style={{ width: 160 }}
            options={[
              { value: '__manual__', label: '手动模式' },
              // 【Spec: optimize-trait-translation-and-temp-scheme / Task 8】含 traitSnapshot 的方案
              // 加 📋 标识，帮助用户区分方案类型（含快照的方案应用时会完整替换 traits，
              // 含临时标签/编辑文本；无快照的方案仅切换 enabled，trait 本身不变）
              ...combinations.map((c) => ({
                value: c.id,
                label: c.traitSnapshot ? `${c.name} 📋` : c.name,
              })),
            ]}
          />
          <Tooltip title="将当前启用的特征保存为命名方案">
            <Button size="small" icon={<SaveOutlined />} onClick={handleOpenSaveCombination}>
              存方案
            </Button>
          </Tooltip>
          <Tooltip title="删除当前方案（进入手动模式）">
            <Button
              size="small"
              icon={<DeleteOutlined />}
              disabled={!activeCombinationId}
              onClick={handleDeleteCombination}
            >
              删方案
            </Button>
          </Tooltip>
        </div>

        <Button
          type="primary"
          icon={<ThunderboltOutlined />}
          onClick={handleAIGenerateTraits}
          loading={aiGenerating}
          disabled={!hasCharacter}
        >
          AI 生成特征
        </Button>

        <Button
          type="primary"
          icon={<SaveOutlined />}
          onClick={handleSaveTraits}
          loading={saving}
          disabled={!hasCharacter}
          style={{
            background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
            borderColor: 'transparent',
          }}
        >
          保存
        </Button>

        {/* 清空按钮：清空所有特征标签 + 质检报告（Spec: add-clear-traits-button） */}
        <Tooltip title="清空当前所有特征标签、外观描述和 RAG 质检报告（组合方案和分类保留，需再点保存才持久化）">
          <Button
            danger
            icon={<ClearOutlined />}
            onClick={handleClearAll}
            disabled={!hasCharacter}
          >
            清空
          </Button>
        </Tooltip>
      </div>

      {/* 错误横幅 */}
      {storeError && (
        <div
          style={{
            marginBottom: 12,
            padding: '8px 12px',
            background: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            borderRadius: 6,
            color: '#fca5a5',
            fontSize: 12,
          }}
        >
          {storeError}
        </div>
      )}

      {/* RAG 质检报告（AI 生成特征后展示） */}
      {/* [2026-10-23] Qwen-Image 2.1 下不渲染：RAG 质检校验的是「标签是否在 Danbooru 标签库中」，
          属于标签机制专属产物；自然语言路径不依赖标签库，展示它只会误导用户
          （Spec: qwen-image-2-1-… / AC-10）。标签数据本身仍保留在下方列表中。 */}
      {ragDebug && !traitUseQwen && (
        <RagQualityReport
          ragDebug={ragDebug}
          visible={ragReportVisible}
          onToggle={() => setRagReportVisible(!ragReportVisible)}
          onRevertTrait={handleRevertTrait}
          onManualReplace={handleManualReplace}
          onRevertManualReplace={handleRevertManualReplace}
          onRevertAiFallback={handleRevertAiFallback}
        />
      )}
      {ragDebug && traitUseQwen && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="标签库质检（RAG）已略过"
          description="Qwen-Image 2.1 使用自然语言控制，不依赖 Danbooru 标签库，因此不再校验标签是否在库中。下方标签仅作为角色外观数据，会被翻译成中文描述写入提示词。"
        />
      )}

      {/* 提示词生成面板（Spec: replace-dynamic-scene-with-prompt-gen / Task 9） */}
      {/* 提示词生成面板（Spec: replace-dynamic-scene-with-prompt-gen / Task 9） */}
      <PromptGenPanel
        allCategories={allCategories}
        input={promptGenInput}
        onInputChange={setPromptGenInput}
        loading={promptGenLoading}
        onGenerate={handleGenerateTraitPrompts}
        result={promptGenResult}
        onApply={handleApplyGeneratedTraits}
        onDiscard={handleDiscardGeneratedTraits}
        ragDebug={promptGenRagDebug}
        ragVisible={promptGenRagVisible}
        onToggleRag={() => setPromptGenRagVisible(!promptGenRagVisible)}
      />

      {/* 主体内容 */}
      {!hasCharacter ? (
        <Empty description="未选择角色卡，无法管理特征" />
      ) : loading ? (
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
            加载中...
          </span>
        </div>
      ) : (
        <>
          {/* 分类分组面板（SubTask 5.2：系统分类 + 自定义分类 + 未分类，按 order 升序） */}
          <Collapse
            activeKey={expandedCategoryKeys}
            onChange={handleCollapseChange}
            style={{ marginBottom: 16, background: 'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.3))' }}
            items={allCategories.map((category) => {
              const list = traitsByCategory[category.id] || [];
              return {
                key: category.id,
                label: renderCategoryHeader(category),
                children:
                  list.length === 0 ? (
                    <div style={{ color: 'var(--text-tertiary, #6b7280)', fontSize: 12, padding: '4px 0' }}>
                      暂无特征，可从其他分类移动或从下方添加
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {list.map((trait) => (
                        <TraitChip
                          key={trait.id}
                          trait={trait}
                          isEditing={editingTraitId === trait.id}
                          editingValue={editingValue}
                          editingInputRef={editingInputRef}
                          onEditingValueChange={setEditingValue}
                          onCommitEdit={handleSaveEdit}
                          onCancelEdit={handleCancelEdit}
                          onStartEdit={handleStartEdit}
                          onToggleEnabled={handleToggleEnabled}
                          onUpdateWeight={handleUpdateTraitWeight}
                          onMoveTrait={handleMoveTrait}
                          onRemoveTrait={handleRemoveTrait}
                          moveMenuItems={moveMenuItems}
                          isNewFromPrompt={appliedPromptTraitIds.has(trait.id)}
                        />
                      ))}
                    </div>
                  ),
              };
            })}
          />

          {/* 底部添加区（SubTask 5.5：输入框 + 目标分类下拉 + 添加按钮 + 新建分类入口） */}
          {/* 【Spec: implement-local-tag-autocomplete / Task 7 集成补全】
              原 Input 已替换为 TagAutocomplete，提供基于本地标签库的实时推荐。
              - onTagSelect：选中推荐 tag 后直接通过 store.addTrait 添加到当前分类并清空输入框，
                保留输入框焦点允许连续添加多个 tag（与 AssetGenerateModal 集成模式一致）。
              - onPressEnter：用户输入自定义文本后回车仍走 handleAddTrait（添加并清空）。
              - showSortButton=false：简化底部添加区 UI，排序按钮在设置页配置。
              - 降级开关（setting.tagAutocomplete.enabled=false）时由 TagAutocomplete 内部
                回退为普通 Input（onPressEnter 已透传），功能不中断。 */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
            <TagAutocomplete
              value={newTrait}
              onChange={setNewTrait}
              onTagSelect={(tag) => {
                // 选中推荐 tag 后：直接通过 store 添加到当前分类并清空输入框。
                // 不退出输入模式，允许用户连续添加多个推荐 tag。
                const result = addTrait(tag.name, newTraitCategoryId);
                if (result.success) {
                  setNewTrait('');
                } else {
                  message.warning(result.error || '添加特征失败');
                }
              }}
              placeholder="输入新特征 tag，如 white fur, blue eyes"
              onPressEnter={handleAddTrait}
              showSortButton={false}
              style={{ flex: '1 1 200px' }}
            />
            <Select
              value={newTraitCategoryId}
              onChange={setNewTraitCategoryId}
              style={{ width: 140 }}
              options={allCategories.map((c) => ({ value: c.id, label: c.name }))}
            />
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={handleAddTrait}
              style={{
                background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
                borderColor: 'transparent',
              }}
            >
              添加
            </Button>
            <Button
              icon={<FolderAddOutlined />}
              onClick={handleOpenAddCategory}
              style={{
                background: 'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.5))',
                borderColor: 'rgba(255, 255, 255, 0.15)',
                color: 'var(--text-primary, #e2e8f0)',
              }}
            >
              新建分类
            </Button>
          </div>

          {/* 角色外观描述（SubTask 5.6：保留原 UI 行为，AI 生成特征时自动提取，可手动编辑） */}
          <div style={{ marginTop: 16 }}>
            <div style={{
              color: traitUseQwen
                ? 'var(--text-primary, #e2e8f0)'
                : 'var(--text-secondary, #94a3b8)',
              fontSize: traitUseQwen ? 13 : 12,
              fontWeight: traitUseQwen ? 600 : 'normal',
              marginBottom: 6,
            }}>
              {traitUseQwen
                ? '角色外观描述（Qwen-Image 2.1 直接使用这段自然语言描述生成画面，可手动编辑）：'
                : '角色外观描述（AI 生成特征时自动提取，可手动编辑）：'}
            </div>
            <Input.TextArea
              value={editingDescription}
              onChange={(e) => setEditingDescription(e.target.value)}
              autoSize={{ minRows: traitUseQwen ? 4 : 2, maxRows: traitUseQwen ? 8 : 5 }}
              placeholder={traitUseQwen
                ? '点击「AI 生成特征」后此处自动填入外观描述；也可用自己的话直接写，例如：一位身材高挑的兽人女性，金色长发束成长马尾……'
                : '点击「AI 生成特征」后，此处将自动填入角色的外观描述。也可手动输入。'}
              style={{
                background: 'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.5))',
                color: 'var(--text-primary, #e2e8f0)',
                borderColor: 'rgba(255, 255, 255, 0.1)',
              }}
            />
          </div>

          {/* LoRA 模型配置（与全局 SD WebUI 配置绑定，生成图片时自动应用） */}
          <div
            style={{
              marginTop: 16,
              padding: 12,
              background: 'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.5))',
              borderRadius: 8,
              border: '1px solid rgba(99, 102, 241, 0.3)',
            }}
          >
            <div style={{
              color: 'var(--color-primary, #6366f1)',
              fontSize: 14,
              fontWeight: 600,
              marginBottom: 4,
            }}>
              LoRA 模型配置（与此角色绑定）
            </div>
            <div style={{
              color: 'var(--text-secondary, #94a3b8)',
              fontSize: 12,
              marginBottom: 8,
            }}>
              为当前角色选择 LoRA 模型，生成图片时自动应用。这些设置仅对当前角色生效。
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => setLoraModalOpen(true)}
                style={{
                  background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
                  borderColor: 'transparent',
                }}
              >
                选择 LoRA 模型
              </Button>
              {characterLoras.map((lora, index) => (
                <Tag
                  key={index}
                  closable
                  onClose={(e) => {
                    e.preventDefault();
                    const updated = characterLoras.filter((_, i) => i !== index);
                    saveCharacterLoras(characterCardId, updated);
                  }}
                  style={{ background: 'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.8))', border: '1px solid var(--color-primary, #6366f1)', color: 'var(--text-primary, #e2e8f0)', padding: '2px 8px', borderRadius: 4, fontSize: 13 }}
                >
                  {lora.name} ({lora.weight})
                </Tag>
              ))}
            </div>
          </div>

          {/* 提示 */}
          <div
            style={{
              marginTop: 12,
              color: 'var(--text-tertiary, #6b7280)',
              fontSize: 11,
            }}
          >
            提示：点击特征左侧圆点切换启用/禁用，点击文字可编辑，圆点右侧图标可移动分类。LoRA 配置按角色独立存储。
          </div>
        </>
      )}

      {/* 通用文本输入弹窗（新建分类 / 重命名分类 / 保存组合方案 复用） */}
      <Modal
        open={promptModal.open}
        title={promptModal.title}
        okText={promptModal.confirmText}
        cancelText="取消"
        onCancel={() => setPromptModal((s) => ({ ...s, open: false }))}
        onOk={() => promptModal.onOk(promptModal.value)}
      >
        <div style={{ marginTop: 8 }}>
          <div style={{ color: 'var(--text-secondary, #94a3b8)', fontSize: 12, marginBottom: 6 }}>
            {promptModal.label}
          </div>
          <Input
            value={promptModal.value}
            onChange={(e) => setPromptModal((s) => ({ ...s, value: e.target.value }))}
            placeholder={promptModal.placeholder}
            onPressEnter={() => promptModal.onOk(promptModal.value)}
            autoFocus
            style={{
              background: 'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.5))',
              borderColor: 'rgba(255, 255, 255, 0.1)',
              color: 'var(--text-primary, #e2e8f0)',
            }}
          />
        </div>
      </Modal>

      {/* LoRA 选择弹窗 */}
      <LoraSelectModal
        open={loraModalOpen}
        endpoint={setting?.sdWebui?.endpoint || 'http://localhost:7860'}
        selectedLoras={characterLoras}
        onConfirm={(loras) => {
          // 【重点标记 - 按角色独立存储 LoRA（2026-07-29 bug 修复）】
          // 不再写入全局 AppSetting.sdWebui.selectedLoras，改为按角色卡持久化
          saveCharacterLoras(characterCardId, loras);
          setLoraModalOpen(false);
        }}
        onCancel={() => setLoraModalOpen(false)}
      />
    </>
  );
};

export default CharacterTraitTabContent;
