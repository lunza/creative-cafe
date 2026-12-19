import { useCallback, useEffect, useState } from 'react';
import { Input, message } from 'antd';
import { AppModal as Modal } from '../../../Common/AppModal';
import { genTraitId, type CategorizedTrait, type CharacterTraitItem, type TraitCombination } from '@shared/types';
import { useCharacterTraitStore } from '../../../../stores/characterTraitStore';
import type { RagDebugData } from '../RagQualityReport';

/**
 * 素材生成弹窗的「临时特征编辑 + 提示词生成 + 组合方案」子 hook
 * （从 AssetGenerateModal.tsx 抽出，行为不变）。
 *
 * - editedTraits：store characterTraits 的工作副本，仅影响本次生成，不回写 store
 * - promptGen*：提示词生成面板（AI 解析自然语言 → 分类特征 → 应用追加）
 * - 组合方案：保存 / 应用 / 删除（均作用于 editedTraits 工作副本）
 */
export interface AssetTraitEditingParams {
  open: boolean;
  characterCardId: string;
  /** store 中的角色特征（用于初始化工作副本 / 重置 / 方案操作后的恢复） */
  characterTraits: CharacterTraitItem[];
  /** store 当前已加载的角色卡 ID（用于判断是否可初始化工作副本） */
  traitStoreCardId: string | null | undefined;
  /**
   * 当前已启用特征（用于提示词生成时传 baseTraits 避免重复）。
   * 用 ref 传递以打破「effectiveTraits → enabledTraitTexts → hook」的声明顺序循环。
   */
  enabledTraitTextsRef: { current: Array<{ text: string }> };
  combinations: TraitCombination[];
  activeCombinationId: string | null;
  saveCombination: (name: string, snapshot?: CharacterTraitItem[]) => { success: boolean; error?: string };
  overwriteCombination: (name: string, snapshot?: CharacterTraitItem[]) => { success: boolean; error?: string };
  applyCombination: (combinationId: string | null) => { success: boolean; error?: string };
  deleteCombination: (combinationId: string) => { success: boolean; error?: string };
}

export function useAssetTraitEditing({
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
}: AssetTraitEditingParams) {
  // ====== 临时编辑态（不持久化）======
  // editedTraits 是 store characterTraits 的「工作副本」：
  //  - 弹窗打开时从 store 深拷贝初始化（仅复制对象，text 可被用户临时修改）
  //  - 用户在「携带角色特征」面板内修改 text / 切换 enabled / 新增临时标签 / 删除标签
  //    仅影响本次生成，不回写 store
  //  - null 表示尚未初始化（弹窗未打开 / 特征未加载），此时 effectiveTraits 回退为 store 原值
  //  - 关闭弹窗时置 null，下次打开重新从 store 同步（丢弃上次临时编辑 + 临时标签）
  const [editedTraits, setEditedTraits] = useState<CharacterTraitItem[] | null>(null);
  // 当前正在编辑文本的 trait id（进入行内 Input 模式）
  const [editingTraitId, setEditingTraitId] = useState<string | null>(null);
  // 行内 Input 的当前文本（编辑中暂存，Enter 提交 / Esc 取消）
  const [editingText, setEditingText] = useState<string>('');
  // 新增临时标签：正在输入的分类 id（null 表示无分类处于新增模式）
  const [addingCategoryId, setAddingCategoryId] = useState<string | null>(null);
  // 新增临时标签：Input 暂存的文本（Enter 提交 / Esc 取消）
  const [addingText, setAddingText] = useState<string>('');

  // ====== 提示词生成面板状态（Spec: add-prompt-generation-in-asset-modal） ======
  // 用户在「携带角色特征」区域正上方输入提示词 → 调用 AI 生成分类 tag → 应用追加到 editedTraits
  const [promptGenInput, setPromptGenInput] = useState<string>('');
  const [promptGenResult, setPromptGenResult] = useState<CategorizedTrait[] | null>(null);
  const [promptGenLoading, setPromptGenLoading] = useState<boolean>(false);
  const [promptGenRagDebug, setPromptGenRagDebug] = useState<RagDebugData | null>(null);
  const [promptGenRagVisible, setPromptGenRagVisible] = useState<boolean>(true);
  /**
   * 已应用的提示词生成特征 ID 集合（用于视觉标识新追加的 tag）。
   * 应用后这些 id 进入 editedTraits，但在 UI 渲染时若 id 在集合内则显示「✨ 新增」徽标。
   * 关闭弹窗 / 重置特征时清空。
   */
  const [appliedPromptTraitIds, setAppliedPromptTraitIds] = useState<Set<string>>(new Set());

  // effectiveTraits：实际用于 SD 生成与 UI 展示的特征列表
  //  - editedTraits 非空时使用工作副本（含用户临时编辑）
  //  - 否则回退到 store characterTraits（与原行为一致）
  const effectiveTraits: CharacterTraitItem[] = editedTraits ?? characterTraits;

  // ====== 临时编辑态：初始化（弹窗打开 + store 特征加载后首次同步） ======
  // 仅在弹窗打开且 editedTraits 尚未初始化（null）时从 store 深拷贝一次。
  // 之后用户在面板内的编辑保留在 editedTraits 中，不随 store 变化覆盖（避免丢失临时修改）。
  // 【0 特征支持】用 traitStoreCardId === characterCardId 判断 store 是否已加载当前角色的
  // 特征数据（而非 characterTraits.length > 0），确保即使角色卡 0 特征也能初始化为 []。
  useEffect(() => {
    if (open && editedTraits === null && traitStoreCardId === characterCardId) {
      setEditedTraits(characterTraits.map((t) => ({ ...t })));
    }
  }, [open, characterTraits, editedTraits, traitStoreCardId, characterCardId]);

  /**
   * 关闭弹窗时清理全部临时编辑与提示词生成面板状态
   * （由 AssetGenerateModal 的 open=false 重置 effect 调用）。
   */
  const resetTraitEditing = useCallback(() => {
    setEditedTraits(null);
    setEditingTraitId(null);
    setEditingText('');
    setAddingCategoryId(null);
    setAddingText('');
    setPromptGenInput('');
    setPromptGenResult(null);
    setPromptGenLoading(false);
    setPromptGenRagDebug(null);
    setPromptGenRagVisible(true);
    setAppliedPromptTraitIds(new Set());
  }, []);

  /**
   * 重置工作副本为 store 当前值（丢弃所有临时编辑 + 临时新增/删除）。
   * 用户点击「重置」按钮时调用，从 characterTraits 重新深拷贝。
   */
  const handleResetTraits = useCallback(() => {
    setEditedTraits(characterTraits.map((t) => ({ ...t })));
    setEditingTraitId(null);
    setEditingText('');
    setAddingCategoryId(null);
    setAddingText('');
    // 【Spec: add-prompt-generation-in-asset-modal】重置时同步清除「新增」徽标
    // （提示词生成结果本身保留，用户仍可重新应用；仅清除已应用标记）
    setAppliedPromptTraitIds(new Set());
  }, [characterTraits]);

  // ====== 提示词生成 handlers（Spec: add-prompt-generation-in-asset-modal） ======
  const handleGenerateTraitPrompts = useCallback(async () => {
    const trimmed = promptGenInput.trim();
    if (!trimmed) {
      message.warning('请输入提示词');
      return;
    }
    setPromptGenLoading(true);
    setPromptGenRagDebug(null);
    try {
      // baseTraits = 当前已启用的特征文本（避免 LLM 重复生成已有 tag）
      // 【Spec: add-sdxl-prompt-weight-support / Task 3.3】仅取 .text 拼接，不带权重语法
      const baseTraits = enabledTraitTextsRef.current.map((t) => t.text).join(', ');
      const result = await window.electronAPI.ai.generateTraitPrompts({
        prompt: trimmed,
        baseTraits: baseTraits || undefined,
      });
      if (result?.success) {
        const traits = result.traits || [];
        if (traits.length === 0) {
          message.info('AI 未从提示词中提取到任何特征，请尝试更具体的描述');
        } else {
          message.success(`AI 生成 ${traits.length} 条特征，请确认后应用`);
        }
        setPromptGenResult(traits);
        if (result.ragDebug) {
          setPromptGenRagDebug(result.ragDebug);
          setPromptGenRagVisible(true);
        }
      } else {
        message.error(result?.error || 'AI 提示词生成失败');
        setPromptGenResult(null);
      }
    } catch (error) {
      console.error('[AssetGenerateModal] AI 提示词生成失败:', error);
      message.error(error instanceof Error ? error.message : 'AI 提示词生成失败');
      setPromptGenResult(null);
    } finally {
      setPromptGenLoading(false);
    }
  }, [promptGenInput, enabledTraitTextsRef]);

  /**
   * 应用生成的特征到 editedTraits（按分类追加到末尾，保留原有顺序与结构）。
   * 去重策略详见 docs/FIX_RECORDS.md §7.23：text（trim + 小写）去重。
   */
  const handleApplyGeneratedTraits = useCallback(() => {
    if (!promptGenResult || promptGenResult.length === 0) {
      return;
    }
    // 使用 effectiveTraits（editedTraits ?? characterTraits）获取当前工作副本
    const existingTextKeys = new Set(
      effectiveTraits.map((t) => t.text.trim().toLowerCase())
    );
    // 生成结果内部也需要去重（AI 可能返回多条相同 tag）
    const seenInBatch = new Set<string>();
    const newItems: CharacterTraitItem[] = [];
    let skipCount = 0;
    for (const trait of promptGenResult) {
      const key = trait.text.trim().toLowerCase();
      if (existingTextKeys.has(key) || seenInBatch.has(key)) {
        skipCount++;
        continue;
      }
      seenInBatch.add(key);
      newItems.push({
        id: genTraitId(),
        text: trait.text,
        categoryId: trait.categoryId,
        enabled: true,
        translation: trait.translation,
        originalText: trait.originalText,
        // 【Spec: add-sdxl-prompt-weight-support / Task 9.2】透传 weight
        weight: trait.weight,
      });
    }
    // 全部重复：提示用户无新增，保留生成结果供用户参考（不清空 promptGenResult）
    if (newItems.length === 0) {
      message.info(`生成的 ${promptGenResult.length} 条特征均已存在于当前列表，未追加重复项`);
      return;
    }
    setEditedTraits((prev) => {
      const base = prev ?? [];
      return [...base, ...newItems];
    });
    // 记录新 id 用于 UI 视觉标识「✨ 新增」徽标
    setAppliedPromptTraitIds((prev) => {
      const next = new Set(prev);
      for (const item of newItems) {
        next.add(item.id);
      }
      return next;
    });
    // 应用后清空生成结果（避免重复应用导致重复追加）
    setPromptGenResult(null);
    setPromptGenRagDebug(null);
    setPromptGenInput('');
    // 有跳过时告知用户跳过条数，避免静默丢弃
    if (skipCount > 0) {
      message.success(`已追加 ${newItems.length} 条特征，跳过 ${skipCount} 条重复项`);
    } else {
      message.success(`已追加 ${newItems.length} 条 AI 生成特征到下方列表`);
    }
  }, [promptGenResult, effectiveTraits]);

  /** 放弃生成的特征（清空生成结果与 RAG 报告，保留输入文本以便用户修改后重试）。 */
  const handleDiscardGeneratedTraits = useCallback(() => {
    setPromptGenResult(null);
    setPromptGenRagDebug(null);
  }, []);

  /** 进入行内编辑模式：记录目标 trait id，用其当前 text 初始化 Input 暂存值。 */
  const handleStartEditTrait = useCallback((traitId: string, currentText: string) => {
    setEditingTraitId(traitId);
    setEditingText(currentText);
  }, []);

  /**
   * 确认编辑：将 Input 暂存值写入 editedTraits 对应 trait 的 text 字段。
   * 保存新 text 时同步清空 translation / originalText（手动编辑后的 tag 视为用户自定义）。
   */
  const handleConfirmEditTrait = useCallback(() => {
    if (!editingTraitId) return;
    const trimmed = editingText.trim();
    if (!trimmed) {
      // 空串不写入，静默退出编辑
      setEditingTraitId(null);
      setEditingText('');
      return;
    }
    setEditedTraits((prev) =>
      prev
        ? prev.map((t) =>
            t.id === editingTraitId
              ? { ...t, text: trimmed, translation: undefined, originalText: undefined }
              : t,
          )
        : prev,
    );
    setEditingTraitId(null);
    setEditingText('');
  }, [editingTraitId, editingText]);

  /** 取消编辑：丢弃 Input 暂存值，退出行内编辑模式。 */
  const handleCancelEditTrait = useCallback(() => {
    setEditingTraitId(null);
    setEditingText('');
  }, []);

  /** 临时切换特征启用状态（仅影响本次生成，不回写 store）。 */
  const handleToggleTraitEnabledLocal = useCallback((traitId: string) => {
    setEditedTraits((prev) =>
      prev
        ? prev.map((t) =>
            t.id === traitId ? { ...t, enabled: !t.enabled } : t,
          )
        : prev,
    );
  }, []);

  /** 临时删除特征（仅从 editedTraits 移除，不回写 store）。 */
  const handleDeleteTrait = useCallback((traitId: string) => {
    setEditedTraits((prev) =>
      prev ? prev.filter((t) => t.id !== traitId) : prev,
    );
  }, []);

  /**
   * 【Spec: add-sdxl-prompt-weight-support / Task 7.3】临时更新特征权重。
   * weight 为 undefined 时清空字段（等价于默认 1.0）。
   */
  const handleUpdateTraitWeight = useCallback(
    (traitId: string, weight: number | undefined) => {
      setEditedTraits((prev) =>
        prev
          ? prev.map((t) =>
              t.id === traitId
                ? {
                    ...t,
                    weight:
                      typeof weight === 'number' && !isNaN(weight)
                        ? weight
                        : undefined,
                  }
                : t,
            )
          : prev,
      );
    },
    [],
  );

  /** 进入新增临时标签模式：记录目标分类 id，清空 Input 暂存值。 */
  const handleStartAddTrait = useCallback((categoryId: string) => {
    setAddingCategoryId(categoryId);
    setAddingText('');
  }, []);

  /** 确认新增：将 Input 暂存值作为新 trait 追加到 editedTraits。 */
  const handleConfirmAddTrait = useCallback(() => {
    if (!addingCategoryId) return;
    const trimmed = addingText.trim();
    if (!trimmed) {
      setAddingCategoryId(null);
      setAddingText('');
      return;
    }
    const newTrait: CharacterTraitItem = {
      id: genTraitId(),
      text: trimmed,
      categoryId: addingCategoryId,
      enabled: true,
    };
    setEditedTraits((prev) => (prev ? [...prev, newTrait] : prev));
    setAddingCategoryId(null);
    setAddingText('');
  }, [addingCategoryId, addingText]);

  /** 取消新增：丢弃 Input 暂存值，退出新增模式。 */
  const handleCancelAddTrait = useCallback(() => {
    setAddingCategoryId(null);
    setAddingText('');
  }, []);

  // ====== 组合方案 handlers（Spec: optimize-trait-translation-and-temp-scheme / Task 5+6） ======

  /**
   * 保存临时方案：弹出 Modal.confirm 输入方案名，校验非空后调 saveCombination。
   * 重名时弹出二次确认框，用户可选择「覆盖」或「取消」；覆盖走 overwriteCombination。
   */
  const handleSaveTempScheme = useCallback(() => {
    if (!editedTraits) return;
    let schemeName = '';
    const doSave = (trimmed: string) => {
      const result = saveCombination(trimmed, editedTraits.map((t) => ({ ...t })));
      if (result.success) {
        message.success(`方案「${trimmed}」已保存`);
      } else {
        message.error(result.error || '保存方案失败');
      }
    };
    const doOverwrite = (trimmed: string) => {
      const result = overwriteCombination(trimmed, editedTraits.map((t) => ({ ...t })));
      if (result.success) {
        message.success(`方案「${trimmed}」已覆盖`);
      } else {
        message.error(result.error || '覆盖方案失败');
      }
    };
    Modal.confirm({
      title: '保存临时方案',
      content: (
        <Input
          placeholder="请输入方案名称"
          onChange={(e) => { schemeName = e.target.value; }}
          autoFocus
        />
      ),
      onOk: () => {
        const trimmed = schemeName.trim();
        if (!trimmed) {
          message.error('方案名称不能为空');
          return Promise.reject();
        }
        // 检查重名：重名时弹二次确认框让用户选择覆盖或取消
        const existing = combinations.some((c) => c.name === trimmed);
        if (existing) {
          Modal.confirm({
            title: '覆盖已有方案',
            content: `已存在同名方案「${trimmed}」，是否覆盖其内容？`,
            okText: '覆盖',
            okButtonProps: { danger: true },
            cancelText: '取消',
            onOk: () => doOverwrite(trimmed),
          });
          return; // 不 reject，让外层 confirm 关闭，由内层 confirm 接管
        }
        doSave(trimmed);
      },
    });
  }, [editedTraits, combinations, saveCombination, overwriteCombination]);

  /**
   * 应用组合方案到 editedTraits（下拉 onChange）。
   * - '__manual__'：取消激活并同步 store 恢复后的 traits
   * - traitSnapshot 方案：用快照完整替换 editedTraits
   * - traitIds 方案（旧）：仅切换 enabled 状态
   */
  const handleApplyCombination = useCallback((combinationId: string) => {
    if (combinationId === '__manual__') {
      applyCombination(null);
      // applyCombination(null) 已同步从 preCombinationTraits 备份恢复 store.traits，
      // 此处需同步 editedTraits 到恢复后的 traits
      const restoredTraits = useCharacterTraitStore.getState().traits;
      setEditedTraits(restoredTraits.map((t) => ({ ...t })));
      return;
    }
    const combination = combinations.find((c) => c.id === combinationId);
    if (!combination) return;

    if (combination.traitSnapshot && combination.traitSnapshot.length > 0) {
      // traitSnapshot 方案：用快照替换 editedTraits（深拷贝，避免后续编辑污染快照）
      setEditedTraits(combination.traitSnapshot.map((t) => ({ ...t })));
      applyCombination(combinationId);  // 同步 store 状态（store 内部会备份 traits）
    } else {
      // traitIds 方案（旧）：切换 editedTraits 的 enabled 状态
      const traitIds = new Set(combination.traitIds);
      setEditedTraits((prev) =>
        prev ? prev.map((t) => ({ ...t, enabled: traitIds.has(t.id) })) : prev,
      );
      applyCombination(combinationId);  // 同步 store 状态
    }
  }, [combinations, applyCombination]);

  /** 删除当前激活方案（二确后调 deleteCombination）。 */
  const handleDeleteCombination = useCallback(() => {
    if (!activeCombinationId) return;
    Modal.confirm({
      title: '删除方案',
      content: '确定删除当前方案？此操作不可撤销。',
      onOk: () => {
        const result = deleteCombination(activeCombinationId);
        if (result.success) {
          message.success('方案已删除');
          // 删除激活的 traitSnapshot 方案时，store 已从备份恢复 traits
          const restoredTraits = useCharacterTraitStore.getState().traits;
          setEditedTraits(restoredTraits.map((t) => ({ ...t })));
        } else {
          message.error(result.error || '删除方案失败');
        }
      },
    });
  }, [activeCombinationId, deleteCombination]);

  return {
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
  };
}
