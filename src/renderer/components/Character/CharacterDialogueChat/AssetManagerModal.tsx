/**
 * 角色素材管理与特征管理弹窗（Spec: add-asset-and-trait-management / Task 9）
 *
 * 重构自 ExpressionManagerModal.tsx：原弹窗仅管理表情，重构后内部 5 个 Tab：
 * 1. 表情（ExpressionTabContent）—— 复用 ExpressionManagerModal 的表情网格逻辑
 * 2. 角色立绘（AssetGridTabContent，assetType='illustration'）
 * 3. 一般图像（AssetGridTabContent，assetType='general'）
 * 4. 三视图（ThreeViewTabContent，三个固定槽位：正面/侧面/背面）
 * 5. 角色特征（CharacterTraitTabContent，Tag 编辑器）
 *
 * 数据来源：
 * - 表情：useExpressionStore（已有）
 * - 立绘/一般图像/三视图：useAssetStore（Task 8 新建）
 * - 特征：useCharacterTraitStore（Task 3 新建）
 *
 * 约束：
 * - AI 生成入口（表情/素材/特征）均为 placeholder，Task 11+ 接入 AssetGenerateModal
 * - 不删除原 ExpressionManagerModal.tsx（Task 11 决定保留/删除）
 * - 不修改任何入口文件（Task 11 处理）
 *
 * UI 风格：暗色主题 + inline styles + 项目 CSS 变量（与 ExpressionManagerModal 一致）
 *
 * 文件头说明重构关系：本文件由 ExpressionManagerModal.tsx 重构而来，
 * 表情 Tab 直接复用其核心逻辑（30 预置情绪 + 自定义情绪网格 + 上传/删除/裁剪流程）。
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Button, Tabs, Tag, Alert } from 'antd';
import { AppModal as Modal } from '../../Common/AppModal';
import AssetGenerateModal from './AssetGenerateModal';
import { isNaturalLanguageEngine, normalizeImageEngine, describeImageEngine, describeImageEngineParadigm, type ImageEngineType } from './imageEngine';
import { loadSdWebuiConfig } from '@shared/utils/sdConfigLoader';
import { useExpressionStore } from '../../../stores/expressionStore';
import { useAssetStore, type ThreeViewSlot } from '../../../stores/assetStore';
import { useCharacterTraitStore } from '../../../stores/characterTraitStore';
import ExpressionTabContent from './assetManager/ExpressionTabContent';
import AssetGridTabContent from './assetManager/AssetGridTabContent';
import ThreeViewTabContent from './assetManager/ThreeViewTabContent';
import CharacterTraitTabContent from './assetManager/CharacterTraitTabContent';
import type { AssetManagerModalProps } from './assetManager/assetManagerModel';

// ==================== 顶层组件：AssetManagerModal ====================

/**
 * 角色素材管理与特征管理弹窗（Spec: add-asset-and-trait-management / Task 9）
 *
 * 顶层结构：Modal + Tabs（5 个 Tab）。
 * 打开时（open=true 且 characterCardId 非空）统一加载：
 * - 表情（expressionStore.loadExpressions）
 * - 三种素材（assetStore.loadAssets for each type）
 * - 特征（characterTraitStore.loadTraits）
 *
 * 各子组件内部也兜底调用各自的 load（防止单独使用时未加载），保证独立可用性。
 */
const AssetManagerModal: React.FC<AssetManagerModalProps> = ({
  open,
  characterCardId,
  characterName,
  characterDescription,
  characterPersonality,
  characterScenario,
  avatarPath,
  onClose,
  inline = false,
  onCardImageReplaced,
}) => {
  // ====== Stores（用于顶层统一加载） ======
  const loadExpressions = useExpressionStore((s) => s.loadExpressions);
  const loadAssets = useAssetStore((s) => s.loadAssets);
  const loadTraits = useCharacterTraitStore((s) => s.loadTraits);

  // ====== [2026-10-23] 当前生成引擎（主页面可见，Spec: qwen-image-2-1-… / NFR-4） ======
  // 素材管理主页面的所有 Tab 都要反映引擎：生成入口文案、能力说明、批量生成按钮
  // 都随引擎切换。引擎真源与 AssetGenerateModal / 对话出图共用 imageEngine.ts。
  const [assetEngine, setAssetEngine] = useState<ImageEngineType>('sdxl');
  useEffect(() => {
    let cancelled = false;
    loadSdWebuiConfig().then((cfg) => {
      if (cancelled) return;
      // [2026-11-13] 四值引擎直存（同上）：MiniMax-H3 属自然语言范式，横幅显示真实引擎名
      setAssetEngine(normalizeImageEngine(cfg.modelType));
    }).catch(() => { /* 读配置失败保持默认 sdxl，与改造前行为一致 */ });
    return () => { cancelled = true; };
  }, [open]);
  // [2026-11-13] 自然语言范式 = Qwen ∪ MiniMax-H3（Spec: integrate-minimax-h3-and-anima-image-models）
  const assetUseQwen = isNaturalLanguageEngine(assetEngine);

  // ====== AssetGenerateModal 状态（Task 11 接入） ======
  const [generateModalOpen, setGenerateModalOpen] = useState(false);
  const [generateMode, setGenerateMode] = useState<
    'batch-expression' | 'single-expression' | 'illustration' | 'general' | 'three-view'
  >('batch-expression');
  const [generateTargetEmotionKey, setGenerateTargetEmotionKey] = useState<string | undefined>(undefined);
  const [generateTargetEmotionLabel, setGenerateTargetEmotionLabel] = useState<string | undefined>(undefined);
  const [generateTargetSlot, setGenerateTargetSlot] = useState<ThreeViewSlot | undefined>(undefined);

  // 统一打开 AssetGenerateModal 的入口
  const openGenerateModal = useCallback(
    (
      mode: typeof generateMode,
      options?: {
        targetEmotionKey?: string;
        targetEmotionLabel?: string;
        targetSlot?: ThreeViewSlot;
      }
    ) => {
      setGenerateMode(mode);
      setGenerateTargetEmotionKey(options?.targetEmotionKey);
      setGenerateTargetEmotionLabel(options?.targetEmotionLabel);
      setGenerateTargetSlot(options?.targetSlot);
      setGenerateModalOpen(true);
    },
    []
  );

  // ====== 打开弹窗时统一加载所有数据 ======
  useEffect(() => {
    if (open && characterCardId) {
      // 并行触发，互不阻塞（各自 store 内部 set loading）
      loadExpressions(characterCardId);
      loadAssets(characterCardId, 'illustration');
      loadAssets(characterCardId, 'general');
      loadAssets(characterCardId, 'three-view');
      loadTraits(characterCardId);
    }
  }, [open, characterCardId, loadExpressions, loadAssets, loadTraits]);

  // [2026-10-23] 各素材 Tab 的「AI 生成」入口按引擎切换文案（Spec: qwen-image-2-1-… / NFR-4）：
  // 让用户在**点开弹窗之前**就能看出当前是自然语言还是标签范式。
  const aiGenerateLabel = assetUseQwen ? 'AI 生成（自然语言描述）' : 'AI 生成（标签控制）';

  // ====== Tab 配置 ======
  const tabItems = [
    {
      key: 'expression',
      label: '表情',
      children: (
        <ExpressionTabContent
          characterCardId={characterCardId}
          characterName={characterName}
          avatarPath={avatarPath}
          onBatchGenerate={() => openGenerateModal('batch-expression')}
          batchGenerateLabel={
            assetUseQwen ? 'AI 生成全部表情（自然语言描述）' : 'AI 生成全部表情（标签控制）'
          }
          onSingleGenerate={(emotionKey, label) =>
            openGenerateModal('single-expression', {
              targetEmotionKey: emotionKey,
              targetEmotionLabel: label,
            })
          }
        />
      ),
    },
    {
      key: 'illustration',
      label: '角色立绘',
      children: (
        <AssetGridTabContent
          characterCardId={characterCardId}
          assetType="illustration"
          tabLabel="角色立绘"
          idPrefix="ill"
          onAIGenerate={() => openGenerateModal('illustration')}
          aiGenerateLabel={aiGenerateLabel}
          onCardImageReplaced={onCardImageReplaced}
        />
      ),
    },
    {
      key: 'general',
      label: '一般图像',
      children: (
        <AssetGridTabContent
          characterCardId={characterCardId}
          assetType="general"
          tabLabel="一般图像"
          idPrefix="gen"
          onAIGenerate={() => openGenerateModal('general')}
          aiGenerateLabel={aiGenerateLabel}
        />
      ),
    },
    {
      key: 'three-view',
      label: '三视图',
      children: (
        <ThreeViewTabContent
          characterCardId={characterCardId}
          onAIGenerate={(slot) => openGenerateModal('three-view', { targetSlot: slot })}
          aiGenerateLabel={aiGenerateLabel}
        />
      ),
    },
    {
      key: 'trait',
      label: '角色特征',
      children: (
        <CharacterTraitTabContent
          characterCardId={characterCardId}
          characterDescription={characterDescription}
          characterPersonality={characterPersonality}
          characterScenario={characterScenario}
        />
      ),
    },
    // [2026-12-18] D-08 / M-06：风格学习入口收口到「风格中心 · 对话风格」，
    // 素材管理弹窗不再重复提供；学习结果会自动注入后续对话提示词。
  ];

  // ====== 共享内容：Tabs + AssetGenerateModal（inline / Modal 两种模式复用，避免重复） ======
  const tabsElement = (
    <Tabs
      defaultActiveKey="expression"
      items={tabItems}
      style={{ minHeight: 400 }}
    />
  );

  // ====== [2026-10-23] 引擎横幅（素材管理主页面可见，Spec: qwen-image-2-1-… / NFR-4） ======
  // 用户进入素材管理页时必须一眼看出当前引擎及其控制范式，否则「切换引擎后页面没变化」
  // 会被误判为功能失效。此前该页面完全无引擎感知，只有点开 AI 生成弹窗才体现差异。
  const engineBanner = (
    <Alert
      type={assetUseQwen ? 'success' : 'info'}
      showIcon
      style={{ marginBottom: 12 }}
      message={
        <span>
          当前生成引擎：<strong>{describeImageEngine(assetEngine)}</strong>
          <Tag color={assetUseQwen ? 'purple' : 'blue'} style={{ marginLeft: 8 }}>
            {describeImageEngineParadigm(assetEngine)}
          </Tag>
        </span>
      }
      description={
        assetUseQwen
          ? '素材与表情使用自然语言生成：AI 会把角色特征、情绪与构图组织成一段完整描述，不再生成或审计 Danbooru 标签；生成弹窗中没有视角镜头等标签控件。'
          : '素材与表情使用标签控制生成：AI 会生成并审计 Danbooru 标签，支持标签权重与视角镜头选择。'
      }
    />
  );

  // AssetGenerateModal（Task 11 接入，所有素材/表情 AI 生成入口共用）
  // 无论 inline 与否都需要渲染：它自身是 Modal，会 portal 到 document.body，
  // 由 generateModalOpen 控制显隐，放在哪个父容器都不影响其弹层定位。
  const generateModalElement = (
    <AssetGenerateModal
      open={generateModalOpen}
      characterCardId={characterCardId}
      characterCardPath={characterCardId}
      characterName={characterName}
      // [2026-10-23] 透传角色性格 / 描述：Qwen 表情会把它们压缩成提示词末尾的神态基调
      characterPersonality={characterPersonality}
      characterDescription={characterDescription}
      mode={generateMode}
      targetEmotionKey={generateTargetEmotionKey}
      targetEmotionLabel={generateTargetEmotionLabel}
      targetSlot={generateTargetSlot}
      onClose={() => setGenerateModalOpen(false)}
      onGenerated={() => {
        // 生成完成后刷新对应 store（各 store 已在子组件中订阅，
        // AssetGenerateModal 内部保存时已调用对应 store 的 save 方法，
        // 这里无需额外操作；保留回调以备未来扩展）
      }}
    />
  );

  // ====== 内联模式：直接渲染 div + Tabs，无 Modal 外壳 ======
  // 用于嵌入 CharacterEditModal 的「素材管理」Tab，内容随父 Modal body 流动并滚动。
  // 不渲染标题（Tab label 已表明用途），与「角色信息」「对话与指令」等 Tab 风格一致。
  if (inline) {
    return (
      <div style={{ width: '100%' }}>
        {engineBanner}
        {tabsElement}
        {generateModalElement}
      </div>
    );
  }

  // ====== 弹窗模式：独立 Modal（供 ChatHeader 按钮调用） ======
  return (
    <Modal
      title={`素材与特征管理 - ${characterName}`}
      open={open}
      onCancel={onClose}
      width={960}
      style={{ top: 20 }}
      styles={{
        body: {
          maxHeight: 'calc(100vh - 160px)',
          overflowY: 'auto',
          paddingRight: 8,
        },
      }}
      footer={[
        <Button key="close" onClick={onClose}>
          关闭
        </Button>,
      ]}
    >
      {engineBanner}
      {tabsElement}
      {generateModalElement}
    </Modal>
  );
};

export default AssetManagerModal;

