import React from 'react';
import { Button, Collapse, Input, Popover, Select, Space, Tag, Tooltip } from 'antd';
import {
  UndoOutlined,
  SaveOutlined,
  DeleteOutlined,
  EditOutlined,
  CheckOutlined,
  CloseOutlined,
  SplitCellsOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import {
  SYSTEM_TRAIT_CATEGORIES,
  UNCATEGORIZED_CATEGORY,
  APPEARANCE_TRAIT_CATEGORY_IDS,
  genTraitId,
} from '@shared/types';
import type { CharacterTraitItem, TraitCategory, TraitCombination } from '@shared/types';
// Spec: implement-local-tag-autocomplete / Task 7 — 基于本地标签库的实时推荐
import { TagAutocomplete } from '../../../Common';
import WeightEditorContent from './WeightEditorContent';

export interface TraitsPanelProps {
  characterTraits: CharacterTraitItem[];
  effectiveTraits: CharacterTraitItem[];
  editedTraits: CharacterTraitItem[] | null;
  isExpressionMode: boolean;
  traitGlobalCategories: TraitCategory[];
  useQwen: boolean;
  identityFromReference: boolean;
  traitsError: string | null;
  appliedPromptTraitIds: Set<string>;
  addingCategoryId: string | null;
  addingText: string;
  setAddingText: React.Dispatch<React.SetStateAction<string>>;
  editingTraitId: string | null;
  editingText: string;
  setEditingText: React.Dispatch<React.SetStateAction<string>>;
  combinations: TraitCombination[];
  activeCombinationId: string | null;
  onApplyCombination: (combinationId: string) => void;
  onSaveTempScheme: () => void;
  onDeleteCombination: () => void;
  onResetTraits: () => void;
  onConfirmEditTrait: () => void;
  onCancelEditTrait: () => void;
  onStartEditTrait: (traitId: string, currentText: string) => void;
  onToggleTraitEnabledLocal: (traitId: string) => void;
  onDeleteTrait: (traitId: string) => void;
  onUpdateTraitWeight: (traitId: string, weight: number | undefined) => void;
  onStartAddTrait: (categoryId: string) => void;
  onConfirmAddTrait: () => void;
  onCancelAddTrait: () => void;
  setEditedTraits: React.Dispatch<React.SetStateAction<CharacterTraitItem[] | null>>;
}

/** 角色特征展示区（让用户知道携带了哪些特征） */
// 【Spec: add-trait-category-grouping / Task 6】characterTraits 现已是 CharacterTraitItem[]，
// 展示时区分 enabled / disabled（disabled 项灰显），并显示启用统计「启用 X/Y」。
// 【临时编辑支持】改用 effectiveTraits（editedTraits ?? characterTraits）驱动展示与编辑，
// 用户可临时修改 text（如 sitting → standing）或切换 enabled，仅影响本次生成不回写 store。
// 特征按分类分组展示（系统分类 + 自定义分类 + 未分类），与素材管理面板一致。
// 【临时新增/删除支持】每个分类下可新增临时标签（genTraitId 生成，不写入磁盘），
// 也可临时删除任意标签（store 特征重置后恢复，临时特征永久移除）。
const TraitsPanel: React.FC<TraitsPanelProps> = ({
  characterTraits,
  effectiveTraits,
  editedTraits,
  isExpressionMode,
  traitGlobalCategories,
  useQwen,
  identityFromReference,
  traitsError,
  appliedPromptTraitIds,
  addingCategoryId,
  addingText,
  setAddingText,
  editingTraitId,
  editingText,
  setEditingText,
  combinations,
  activeCombinationId,
  onApplyCombination,
  onSaveTempScheme,
  onDeleteCombination,
  onResetTraits,
  onConfirmEditTrait,
  onCancelEditTrait,
  onStartEditTrait,
  onToggleTraitEnabledLocal,
  onDeleteTrait,
  onUpdateTraitWeight,
  onStartAddTrait,
  onConfirmAddTrait,
  onCancelAddTrait,
  setEditedTraits,
}) => {
  const traits = effectiveTraits;
  // 【Spec: optimize-expression-preset-prompts】表情模式下 expression 分类特征自动过滤，
  // UI 层也需反映：enabledCount 与 enabledInCat 均排除 expression 分类（表情模式下）
  const isTraitAutoFiltered = (t: CharacterTraitItem) =>
    isExpressionMode && t.categoryId === 'expression';
  const enabledCount = traits.filter(
    (t) => t.enabled && !isTraitAutoFiltered(t),
  ).length;
  // store 原始数据索引：用于检测临时修改 / 临时新增 / 临时删除
  const storeTextById = new Map(characterTraits.map((t) => [t.id, t.text]));
  const storeIds = new Set(characterTraits.map((t) => t.id));

  // 构建分类列表（系统分类 + 自定义分类 + 未分类），按 order 升序
  // 【Bug 修复 - Spec: fix-asset-trait-and-scene-defects §5.7】原使用 traitCustomCategories
  // （旧字段，Task 4 后不再更新），改用 traitGlobalCategories（全局分类字典 state），
  // 使新建的自定义分类（如「武器」「纹身」）能在折叠面板中正确显示。
  const allCategories: TraitCategory[] = [
    ...SYSTEM_TRAIT_CATEGORIES,
    ...traitGlobalCategories,
    UNCATEGORIZED_CATEGORY,
  ].sort((a, b) => a.order - b.order);

  // 按分类分组特征
  const traitsByCategory = new Map<string, CharacterTraitItem[]>();
  for (const trait of traits) {
    const list = traitsByCategory.get(trait.categoryId);
    if (list) {
      list.push(trait);
    } else {
      traitsByCategory.set(trait.categoryId, [trait]);
    }
  }

  // 检查是否有任何临时修改（text 编辑 / 临时新增 / 临时删除），控制「重置」按钮可用性
  const hasTempAdditions = traits.some((t) => !storeIds.has(t.id));
  const hasTempDeletions = characterTraits.some(
    (st) => !traits.some((t) => t.id === st.id),
  );
  const hasTextEdits = traits.some(
    (t) => storeIds.has(t.id) && storeTextById.get(t.id) !== t.text,
  );
  const hasEdits = hasTempAdditions || hasTempDeletions || hasTextEdits;

  return (
    <div
      style={{
        marginBottom: 16,
        padding: 10,
        background: 'rgba(99, 102, 241, 0.05)',
        borderRadius: 8,
        border: '1px solid rgba(99, 102, 241, 0.15)',
        fontSize: 12,
      }}
    >
      <div
        style={{
          color: 'var(--text-secondary, #94a3b8)',
          marginBottom: 6,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          flexWrap: 'wrap',
        }}
      >
        <span>
          携带角色特征（启用 {enabledCount}/{traits.length}）：
        </span>
        {/* [2026-10-23] Qwen 模式的特征职责说明。
            用户实测结论：外观完全取自参考图效果更好（角色卡文字与卡面图不一定一致）。
            这里把「哪些分类参与生成」直接告知用户，避免他们困惑于
            「我填了头部特征为什么没生效」。 */}
        {useQwen && (
          <Tooltip
            title={
              identityFromReference
                ? 'Qwen 模式下外观完全以参考图为准，因此「基本特征 / 头部特征 / 身体特征」不参与生成。'
                  + '参与生成的只有：上装 / 下装 / 内衣（裸体开关可关闭）、配饰，'
                  + '以及你自行填写的「人物姿势 / 人物表情 / 背景环境」。'
                : '当前未启用参考图，因此外观需要由特征描述提供：'
                  + '「基本特征 / 头部特征 / 身体特征」会参与生成。'
                  + '启用参考图后，外观将完全以参考图为准。'
            }
          >
            <Tag color="purple" style={{ margin: 0, fontSize: 11, cursor: 'help' }}>
              {identityFromReference ? '外观取自参考图' : '外观取自特征'}
            </Tag>
          </Tooltip>
        )}
        {isExpressionMode && (
          <Tooltip title="表情模式下，「人物表情」分类特征已自动清空（由情绪预设 EMOTION_PROMPT_MAP 提供表情 tag），避免与预置提示词冲突。其他模式不受影响。">
            <Tag color="orange" style={{ margin: 0, fontSize: 11, cursor: 'help' }}>
              表情特征已自动清空
            </Tag>
          </Tooltip>
        )}
        <Tooltip title="点击特征可临时启用/禁用；点击编辑图标可临时修改文本（如 sitting → standing）；点击 × 可临时删除；分类下方可新增临时标签。所有修改仅影响本次生成，不保存到角色卡。">
          <Tag color="blue" style={{ margin: 0, fontSize: 11, cursor: 'help' }}>
            可临时编辑
          </Tag>
        </Tooltip>
        {hasEdits && (
          <Tag color="orange" style={{ margin: 0, fontSize: 11 }}>
            有未保存的临时修改
          </Tag>
        )}
        {traitsError && (
          <Tag color="red" style={{ margin: 0, fontSize: 11 }}>
            读取失败
          </Tag>
        )}
        {/* 重置按钮：丢弃所有临时编辑 + 临时新增/删除，从 store 重新同步 */}
        <Button
          size="small"
          icon={<UndoOutlined />}
          onClick={onResetTraits}
          disabled={!hasEdits}
          style={{
            fontSize: 11,
            borderColor: 'rgba(99, 102, 241, 0.4)',
            color: '#a5b4fc',
          }}
        >
          重置
        </Button>
        {/* 【Spec: optimize-trait-translation-and-temp-scheme / Task 5】
            原「AI 图片识别」按钮（supportsVision ? Button : Tooltip「图片识别不可用」）已移除，
            替换为下方的「组合方案」下拉 + 存方案/删方案按钮组合。
            - handleImageRecognize 函数定义保留（不删除），仅移除按钮渲染入口
            - supportsVision / imageRecognizing 状态变量保留（不删除），避免破坏其他潜在引用
            - 「存方案」按钮整合到下方下拉行（Task 6），不再单独放「临时方案保存」按钮（避免重复入口） */}
      </div>
      {/* 【Spec: optimize-trait-translation-and-temp-scheme / Task 5+6】组合方案下拉 + 存方案/删方案按钮
          * 替代原「AI 图片识别」按钮位置（已移除）。用户可在生成弹窗内直接：
          * - 切换已保存的组合方案（applyCombination）：traitSnapshot 方案用快照完整替换 editedTraits，
          *   traitIds 方案仅切换 enabled
          * - 将当前 editedTraits 工作副本（含临时新增/编辑/启用状态/translation/originalText）保存为
          *   命名方案（saveCombination + traitSnapshot），跨会话保留
          * - 删除当前激活方案（deleteCombination）
          * - 「手动模式」选项（value='__manual__'）：applyCombination(null)，editedTraits 保持不变
          * - 方案名后 📋 emoji 标识 traitSnapshot 方案（与 traitIds 方案区分，让用户知道该方案会完整替换特征）
          */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
        <span style={{ color: 'var(--text-secondary, #94a3b8)', fontSize: 11 }}>组合方案</span>
        <Select
          size="small"
          value={activeCombinationId ?? '__manual__'}
          onChange={onApplyCombination}
          style={{ width: 140, fontSize: 11 }}
          options={[
            { value: '__manual__', label: '手动模式' },
            ...combinations.map((c) => ({
              value: c.id,
              label: c.traitSnapshot ? `${c.name} 📋` : c.name,
            })),
          ]}
        />
        <Tooltip title="将当前编辑的特征保存为方案">
          <Button size="small" icon={<SaveOutlined />} onClick={onSaveTempScheme} style={{ fontSize: 11 }}>
            存方案
          </Button>
        </Tooltip>
        <Tooltip title="删除当前方案">
          <Button
            size="small"
            icon={<DeleteOutlined />}
            disabled={!activeCombinationId}
            onClick={onDeleteCombination}
            style={{ fontSize: 11 }}
          >
            删方案
          </Button>
        </Tooltip>
      </div>
      {editedTraits === null ? (
        <span style={{ color: 'var(--text-secondary, #94a3b8)', fontSize: 11 }}>
          特征加载中...
        </span>
      ) : (
        <Collapse
          size="small"
          defaultActiveKey={allCategories.map((c) => c.id)}
          style={{ marginTop: 4 }}
        >
          {allCategories.map((category) => {
            const catTraits = traitsByCategory.get(category.id) || [];
            const enabledInCat = catTraits.filter(
              (t) => t.enabled && !isTraitAutoFiltered(t),
            ).length;
            const isAdding = addingCategoryId === category.id;
            // 【Spec: optimize-expression-preset-prompts】表情模式下 expression 分类自动过滤
            const isCatAutoFiltered =
              isExpressionMode && category.id === 'expression';
            /**
             * [2026-10-23] Qwen + 参考图模式下，外观类分类**不参与生成**。
             *
             * 用户实测结论：外观完全取自参考图效果更好。这里给出明确标识，
             * 避免用户困惑「我填了头部特征为什么没生效」。**不置灰、不阻止编辑** ——
             * 数据仍保留（关掉参考图或换回 SDXL 就重新生效）。
             */
            const isCatIgnoredByQwen =
              useQwen && identityFromReference
              && APPEARANCE_TRAIT_CATEGORY_IDS.includes(category.id);
            return (
              <Collapse.Panel
                key={category.id}
                header={
                  <span style={{ fontSize: 12 }}>
                    {category.name}
                    {isCatAutoFiltered && (
                      <Tag
                        color="orange"
                        style={{ marginLeft: 6, marginInlineEnd: 0, fontSize: 10, lineHeight: '16px' }}
                      >
                        已自动清空
                      </Tag>
                    )}
                    {isCatIgnoredByQwen && (
                      <Tooltip title="Qwen 模式下角色外观完全以参考图为准，本分类不会写进提示词（数据保留，关闭参考图或切回 SDXL 后恢复生效）。">
                        <Tag
                          color="default"
                          style={{ marginLeft: 6, marginInlineEnd: 0, fontSize: 10, lineHeight: '16px', cursor: 'help' }}
                        >
                          不参与生成
                        </Tag>
                      </Tooltip>
                    )}
                    <span
                      style={{
                        marginLeft: 6,
                        color: 'var(--text-tertiary, #6b7280)',
                        fontSize: 11,
                      }}
                    >
                      {enabledInCat}/{catTraits.length}
                    </span>
                  </span>
                }
              >
                <Space size={[4, 4]} wrap>
                  {catTraits.map((trait) => {
                    const isStoreTrait = storeIds.has(trait.id);
                    const isEdited =
                      isStoreTrait &&
                      storeTextById.get(trait.id) !== trait.text;
                    const isEditing = editingTraitId === trait.id;
                    // 【Spec: add-prompt-generation-in-asset-modal】标识通过「提示词生成」面板
                    // 应用追加的 trait（在 appliedPromptTraitIds 集合中），UI 显示 ✨ 前缀徽标
                    // 让用户直观区分「AI 生成追加」与「手动临时新增」（两者都是 cyan，但前者多一个 ✨）
                    const isPromptGenerated = appliedPromptTraitIds.has(trait.id);
                    // 【Spec: optimize-expression-preset-prompts】表情模式下 expression 分类自动过滤
                    // UI 层将该分类下的所有特征显示为「已清空」灰态（置灰 + 删除线 + 不可点击），
                    // 与 enabledTraitTexts 的过滤行为保持一致，让用户直观看到特征已被清空。
                    const isAutoFiltered = isTraitAutoFiltered(trait);
                    // 【Spec: add-sdxl-prompt-weight-support / Task 7】权重徽标显示逻辑：
                    // 始终显示权重徽标（包括默认 1.0），让用户能直观看到并点击修改每个 tag 的权重。
                    // - weightValue：用于展示的权重值（undefined 兜底为 1.0）
                    // - isDefaultWeight：是否为默认权重（1.0 或 undefined），决定徽标视觉弱化
                    // - hasWeight：是否为非默认权重，决定是否使用彩色高亮（仅用于颜色逻辑）
                    // - isAutoFiltered 时权重无意义（特征已被表情模式清空），不显示徽标。
                    const weightValue = trait.weight ?? 1.0;
                    const isDefaultWeight =
                      trait.weight === undefined || trait.weight === 1.0;
                    const hasWeight = !isAutoFiltered && !isDefaultWeight;
                    // 颜色策略：
                    //  - 自动过滤（表情模式下 expression 分类）→ default（灰显 + 删除线）
                    //  - 临时新增（非 store）+ enabled → cyan（青色，区分 store 特征）
                    //  - 临时新增 + disabled → default（灰显）
                    //  - store 特征 + enabled + 已修改 → orange
                    //  - store 特征 + enabled + 原始 → purple
                    //  - store 特征 + disabled → default（灰显）
                    const tagColor = isAutoFiltered
                      ? 'default'
                      : !trait.enabled
                        ? 'default'
                        : !isStoreTrait
                          ? 'cyan'
                          : isEdited
                            ? 'orange'
                            : 'purple';

                    if (isEditing) {
                      // 行内编辑模式：Input + 确认/取消按钮
                      return (
                        <span
                          key={trait.id}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 2,
                          }}
                        >
                          <Input
                            size="small"
                            autoFocus
                            value={editingText}
                            onChange={(e) => setEditingText(e.target.value)}
                            onPressEnter={onConfirmEditTrait}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                e.preventDefault();
                                onCancelEditTrait();
                              }
                            }}
                            style={{
                              width: 140,
                              fontSize: 11,
                            }}
                          />
                          <Button
                            size="small"
                            type="text"
                            icon={<CheckOutlined />}
                            onClick={onConfirmEditTrait}
                            style={{ color: '#22c55e', fontSize: 11 }}
                          />
                          <Button
                            size="small"
                            type="text"
                            icon={<CloseOutlined />}
                            onClick={onCancelEditTrait}
                            style={{ color: '#ef4444', fontSize: 11 }}
                          />
                        </span>
                      );
                    }

                    return (
                      // 【Spec: add-ai-tag-chinese-translation / Task 6】用 Tooltip 包裹 Tag，
                      // translation 存在时 hover 显示中文翻译；空字符串 title 不弹出（不影响点击切换启用）。
                      // 【Spec: optimize-expression-preset-prompts】自动过滤的特征 Tooltip 改为
                      // 提示「表情模式下已自动清空」，覆盖 translation 显示。
                      // 【Spec: optimize-trait-translation-and-temp-scheme / Task 4】当 trait.originalText
                      // 存在（L3 颜色拆分生成）且非 isAutoFiltered 时，Tooltip 改为多行展示
                      // 「原标签 / 拆分为 / 翻译」，让用户直观看到拆分溯源信息。
                      // 【Spec: add-sdxl-prompt-weight-support / Task 7.1 + 7.4】外层改为 <span> 包裹
                      // Tooltip + 权重徽标 Popover（徽标为 Tooltip 的兄弟节点，与 AssetManagerModal 一致）。
                      // key 从 Tooltip 移到外层 span（React 列表 key 必须在最外层元素）。
                      <span
                        key={`tip-${trait.id}`}
                        style={{ display: 'inline-flex', alignItems: 'center' }}
                      >
                      <Tooltip
                        title={
                          isAutoFiltered
                            ? '表情模式下已自动清空（由情绪预设提供表情 tag），其他模式恢复正常'
                            : trait.originalText || trait.translation || hasWeight
                              ? (
                                <div style={{ lineHeight: 1.6 }}>
                                  {trait.originalText && <div>原标签：{trait.originalText}</div>}
                                  {trait.originalText && <div>拆分为：{trait.text}</div>}
                                  {trait.translation && <div>翻译：{trait.translation}</div>}
                                  {/* 【Spec: add-sdxl-prompt-weight-support / Task 7.4】权重行始终展示：
                                      - 非默认权重：>1.0 暖橙（强化）/ <1.0 冷蓝（弱化），与徽标配色一致
                                      - 默认权重 1.0：使用次级文本色（弱化），让用户在 Tooltip 中也能看到当前权重值 */}
                                  <div
                                    style={{
                                      color: isDefaultWeight
                                        ? 'var(--text-secondary, #94a3b8)'
                                        : weightValue > 1.0
                                          ? '#fa8c16'
                                          : '#1677ff',
                                    }}
                                  >
                                    权重：{weightValue.toFixed(1)}
                                  </div>
                                </div>
                              )
                              : trait.translation || ''
                        }
                      >
                        <Tag
                          key={trait.id}
                          color={tagColor}
                          closable={!isAutoFiltered}
                          onClose={(e) => {
                            e.preventDefault();
                            onDeleteTrait(trait.id);
                          }}
                          style={{
                            margin: 0,
                            opacity: isAutoFiltered ? 0.35 : trait.enabled ? 1 : 0.45,
                            cursor: isAutoFiltered ? 'not-allowed' : 'pointer',
                            userSelect: 'none',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 2,
                            textDecoration: isAutoFiltered ? 'line-through' : 'none',
                          }}
                          // 点击 Tag 切换启用状态（临时）；自动过滤的特征不响应点击
                          onClick={() => {
                            if (isAutoFiltered) return;
                            onToggleTraitEnabledLocal(trait.id);
                          }}
                        >
                          {/* 【Spec: optimize-trait-translation-and-temp-scheme / Task 4】
                              拆分标签视觉标识：trait.originalText 存在（L3 颜色拆分生成）且
                              非 isAutoFiltered 时在文字前显示 SplitCellsOutlined 图标，让用户
                              一眼看出该 tag 是从复合标签拆分而来。 */}
                          {trait.originalText && !isAutoFiltered && (
                            <SplitCellsOutlined style={{ fontSize: 10, marginRight: 2, opacity: 0.7 }} />
                          )}
                          {/* 【Spec: add-prompt-generation-in-asset-modal】AI 生成追加标识：
                              isPromptGenerated=true 时在文字前显示 ✨ 徽标，让用户直观区分
                              「AI 提示词生成应用」与「手动临时新增」（两者 Tag 颜色均为 cyan） */}
                          {isPromptGenerated && (
                            <span style={{ fontSize: 10, marginRight: 2 }} title="AI 提示词生成追加">
                              ✨
                            </span>
                          )}
                          {trait.text}
                          {/* 编辑图标：点击进入行内编辑（stopPropagation 避免触发 toggle） */}
                          <EditOutlined
                            style={{
                              fontSize: 10,
                              marginLeft: 2,
                              opacity: 0.7,
                              display: isAutoFiltered ? 'none' : undefined,
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              onStartEditTrait(trait.id, trait.text);
                            }}
                          />
                        </Tag>
                      </Tooltip>
                      {/* 权重徽标 + 编辑器 Popover（Spec: add-sdxl-prompt-weight-support / Task 7.1 + 7.2）
                          - 始终渲染（包括默认权重 1.0），让用户能随时点击修改任意 tag 的权重
                          - 默认权重（1.0/undefined）：灰色弱化 + 虚线边框，提示「可点击调整」
                          - 非默认权重：>1.0 暖橙色（#fa8c16 强化）/ <1.0 冷蓝色（#1677ff 弱化），半透明背景
                          - 点击徽标弹出 Popover 编辑器（InputNumber + Slider + 预设 + 重置）
                          - stopPropagation 避免冒泡触发 Tag 的 onClick（切换启用状态）
                          - isAutoFiltered 时不渲染（表情模式下 expression 分类已清空，权重无意义）
                          - 与 AssetManagerModal 视觉设计完全一致（Task 8 复用模式） */}
                      {!isAutoFiltered && (
                        <Popover
                          trigger="click"
                          placement="top"
                          title={`权重编辑（${trait.text}）`}
                          content={
                            <WeightEditorContent
                              weight={trait.weight}
                              onChange={(val) => onUpdateTraitWeight(trait.id, val)}
                              onReset={() => onUpdateTraitWeight(trait.id, undefined)}
                            />
                          }
                        >
                          <span
                            title={`权重 ×${weightValue.toFixed(1)}，点击修改`}
                            onClick={(e) => e.stopPropagation()}
                            style={{
                              fontSize: 10,
                              padding: '0 4px',
                              borderRadius: 4,
                              marginLeft: 4,
                              cursor: 'pointer',
                              lineHeight: '16px',
                              // 默认权重：灰色弱化 + 虚线边框（提示可点击调整）
                              // 非默认权重：橙色（>1.0 强化）/ 蓝色（<1.0 弱化）+ 半透明背景
                              color: isDefaultWeight
                                ? 'var(--text-tertiary, #8c8c8c)'
                                : weightValue > 1.0
                                  ? '#fa8c16'
                                  : '#1677ff',
                              background: isDefaultWeight
                                ? 'transparent'
                                : weightValue > 1.0
                                  ? 'rgba(250, 140, 22, 0.15)'
                                  : 'rgba(22, 119, 255, 0.15)',
                              border: isDefaultWeight
                                ? '1px dashed rgba(255, 255, 255, 0.2)'
                                : `1px solid ${
                                    weightValue > 1.0
                                      ? 'rgba(250, 140, 22, 0.4)'
                                      : 'rgba(22, 119, 255, 0.4)'
                                  }`,
                              opacity: isDefaultWeight ? 0.7 : 1,
                              flexShrink: 0,
                              userSelect: 'none',
                            }}
                          >
                            ×{weightValue.toFixed(1)}
                          </span>
                        </Popover>
                      )}
                      </span>
                    );
                  })}
                  {/* 新增临时标签入口 */}
                  {/* 【Spec: implement-local-tag-autocomplete / Task 7】原 Input 替换为 TagAutocomplete，
                      提供基于本地标签库的实时推荐。onTagSelect 选中推荐 tag 后追加到 editedTraits
                      并清空输入框（不退出新增模式，允许连续添加多个 tag）；onPressEnter 仍走原
                      handleConfirmAddTrait（输入自定义 tag 后按 Enter 添加并退出新增模式）；
                      Escape 仍走 handleCancelAddTrait 退出新增模式。降级开关关闭时由
                      TagAutocomplete 内部回退为普通 Input（onPressEnter / onKeyDown 已透传）。 */}
                  {isAdding ? (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 2,
                      }}
                    >
                      <TagAutocomplete
                        size="small"
                        autoFocus
                        placeholder="输入临时标签"
                        value={addingText}
                        onChange={setAddingText}
                        onTagSelect={(tag) => {
                          // 选中推荐 tag 后：直接添加到 editedTraits 并清空输入框。
                          // 不退出新增模式（不调用 handleConfirmAddTrait，避免 setAddingCategoryId(null)），
                          // 允许用户连续添加多个推荐 tag。Escape 键仍可退出，旁边 ✓ 按钮也可主动退出。
                          // addingCategoryId 在 isAdding=true 时必然非空（isAdding = addingCategoryId === category.id）。
                          if (!addingCategoryId) return;
                          const newTrait: CharacterTraitItem = {
                            id: genTraitId(),
                            text: tag.name,
                            categoryId: addingCategoryId,
                            enabled: true,
                          };
                          setEditedTraits((prev) =>
                            prev ? [...prev, newTrait] : prev,
                          );
                          setAddingText('');
                        }}
                        onPressEnter={onConfirmAddTrait}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            onCancelAddTrait();
                          }
                        }}
                        showSortButton={false}
                        style={{ width: 140, fontSize: 11 }}
                      />
                      <Button
                        size="small"
                        type="text"
                        icon={<CheckOutlined />}
                        onClick={onConfirmAddTrait}
                        style={{ color: '#22c55e', fontSize: 11 }}
                      />
                      <Button
                        size="small"
                        type="text"
                        icon={<CloseOutlined />}
                        onClick={onCancelAddTrait}
                        style={{ color: '#ef4444', fontSize: 11 }}
                      />
                    </span>
                  ) : (
                    <Tag
                      onClick={() => onStartAddTrait(category.id)}
                      style={{
                        margin: 0,
                        cursor: 'pointer',
                        borderStyle: 'dashed',
                        background: 'transparent',
                        color: 'var(--text-tertiary, #6b7280)',
                        fontSize: 11,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 2,
                      }}
                    >
                      <PlusOutlined style={{ fontSize: 10 }} />
                      新增临时标签
                    </Tag>
                  )}
                </Space>
              </Collapse.Panel>
            );
          })}
        </Collapse>
      )}
    </div>
  );
};

export default TraitsPanel;
