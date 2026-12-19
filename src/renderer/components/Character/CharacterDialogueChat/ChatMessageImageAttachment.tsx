import React, { useState, useEffect } from 'react';
import { Tooltip, Tag } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../../Common/AppModal';
import {
  WarningOutlined,
  LoadingOutlined,
  ReloadOutlined,
  DeleteOutlined,
  LeftOutlined,
  RightOutlined,
  DownOutlined,
  CheckCircleOutlined,
} from '@ant-design/icons';
import ImageStageProgress from './ImageStageProgress';
import { ChatMessage } from './CharacterDialogueChat.types';
// [2026-11-13] 四引擎接线（Spec: integrate-minimax-h3-and-anima-image-models Task 4.3）：
// 自然语言形态判断走 isNaturalLanguageEngine（Qwen ∪ MiniMax），引擎名展示走 describeImageEngine
import { isNaturalLanguageEngine, describeImageEngine } from './imageEngine';

export interface ChatMessageImageAttachmentProps {
  message: ChatMessage;
  /** 角色卡 ID（Spec: fix-conversation-image-generation-bugs），用于从 assetId 异步加载图片 */
  characterCardId?: string;
  /**
   * [2026-10-23] 当前生成引擎（Spec: qwen-image-2-1-… / AC-6 / NFR-4）。
   * 驱动两处形态切换：
   *  - 生成中占位：「标签生成/标签审计」vs「画面描述」
   *  - 生成完成快照面板：「本次生成标签」vs「本次画面描述」
   * 缺省 'sdxl'，保证 SDXL 行为与改造前一致（AC-8）。
   */
  imageEngine?: 'sdxl' | 'qwen-image-2.1' | 'anima' | 'minimax-h3';
  /** 删除图片附件回调（Spec: enhance-conversation-image-bubble） */
  onDeleteImage?: (messageId: string) => void;
  /** 重新生成图片回调（Spec: enhance-conversation-image-bubble） */
  onRegenerateImage?: (messageId: string) => void;
  /** 历史图片导航回调（Spec: enhance-conversation-image-bubble） */
  onNavigateImage?: (messageId: string, direction: 'prev' | 'next') => void;
}

/**
 * 【P1-3 拆分】对话气泡内的图片附件区域。
 *
 * 从 `ChatMessageBubble.tsx` 原样迁出，行为与拆分前完全一致：
 * - 新格式：message.imageAttachment（生成中阶段进度 / 错误重试 / 图片展示与历史导航 /
 *   删除与重新生成 / 标签与画面描述快照面板）
 * - 旧格式兜底：isImageMessage + generatedImage 但无 imageAttachment
 */
const ChatMessageImageAttachment: React.FC<ChatMessageImageAttachmentProps> = ({
  message,
  characterCardId,
  imageEngine = 'sdxl',
  onDeleteImage,
  onRegenerateImage,
  onNavigateImage,
}) => {
  // 【Spec: enhance-conversation-image-auditability / Task 5.3】标签面板展开状态
  const [tagsPanelExpanded, setTagsPanelExpanded] = useState(false);
  const [promptPanelExpanded, setPromptPanelExpanded] = useState(false);

  // 【Bug 4 修复】从 assetId 异步加载图片（Spec: fix-conversation-image-generation-bugs）
  // 【Spec: enhance-conversation-image-bubble / SubTask 4.4】优先使用 imageAttachment.currentAssetId（新格式），
  // 回退到 message.generatedImage（旧格式兜底，迁移后不应出现但保留）
  const [loadedImageUrl, setLoadedImageUrl] = useState<string | null>(null);

  // 当前激活的 assetId（新格式优先）
  const activeAssetId = message.imageAttachment?.currentAssetId || message.generatedImage;
  // 是否为图片消息（新格式优先，旧格式兜底）
  const isImageMessage = !!message.imageAttachment || (!!message.isImageMessage && !!message.generatedImage);

  useEffect(() => {
    // 如果是 data URL 直接使用
    if (activeAssetId?.startsWith('data:')) {
      setLoadedImageUrl(activeAssetId);
      return;
    }
    // 如果是 assetId，异步从磁盘加载
    if (activeAssetId && isImageMessage) {
      let cancelled = false;
      setLoadedImageUrl(null);
      (async () => {
        try {
          const pathResult = await window.electronAPI.asset.getImagePath({
            characterCardId: characterCardId || '',
            assetType: 'general',
            assetId: activeAssetId,
          });
          if (cancelled) return;
          if (pathResult?.success && pathResult.imagePath) {
            const readResult = await window.electronAPI.file.readAsBase64(pathResult.imagePath);
            if (cancelled) return;
            // file:readAsBase64 返回 { success, data }，data 已是完整的 data URL
            if (readResult?.success && readResult.data) {
              setLoadedImageUrl(readResult.data);
            }
          }
        } catch (e) {
          console.warn('[ChatMessageBubble] Failed to load image from assetId:', e);
        }
      })();
      return () => { cancelled = true; };
    }
    setLoadedImageUrl(null);
  }, [activeAssetId, isImageMessage, characterCardId]);

  // ============ 图片附件相关派生状态（Spec: enhance-conversation-image-bubble） ============
  const imageAttachment = message.imageAttachment;
  const isImageGenerating = imageAttachment?.status === 'generating';
  const isImageError = imageAttachment?.status === 'error';
  const history = imageAttachment?.history || [];
  const currentIndex = imageAttachment?.currentIndex ?? 0;
  const hasHistory = history.length > 1;
  // 【Spec: enhance-conversation-image-auditability / Task 5.2】当前历史项（用于展示 usedTags / usedPrompt 等快照）
  const currentHistoryItem = imageAttachment?.history?.[imageAttachment.currentIndex];

  // 【Spec: enhance-conversation-image-auditability / Task 5.4】历史导航切换时自动折叠标签面板与 Prompt 面板
  useEffect(() => {
    setTagsPanelExpanded(false);
    setPromptPanelExpanded(false);
  }, [imageAttachment?.currentIndex]);

  // 删除按钮点击处理（SubTask 6.1, 6.2, 6.3）
  const handleDeleteClick = () => {
    Modal.confirm({
      title: '删除图片',
      content: '确定删除此图片？将同时删除磁盘文件和生成历史，不可恢复。',
      okText: '确认删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: () => onDeleteImage?.(message.id),
    });
  };

  // 重新生成处理（SubTask 8.2）
  const handleRegenerate = () => {
    onRegenerateImage?.(message.id);
  };

  // 错误状态重试（SubTask 5.2）— 复用重新生成回调
  const handleRetryImage = () => {
    onRegenerateImage?.(message.id);
  };

  // 历史导航处理（SubTask 7.3）
  const handleNavigate = (direction: 'prev' | 'next') => {
    onNavigateImage?.(message.id, direction);
  };

  if (message.imageAttachment) {
    return (
      // ============ 图片附属区域（Spec: enhance-conversation-image-bubble / Task 4-8） ============
      // 新格式：message.imageAttachment 存在时渲染嵌套图片区域（文本下方、同一气泡内）
      // 支持阶段状态占位、错误状态、图片显示、历史导航、删除、重新生成
      <div className="chat-msg-image-attachment">
        {isImageGenerating ? (
          // 生成中：阶段状态占位（SubTask 5.1）
          // 【Phase 2 / M2】文案占位升级为阶段进度条（三阶段流水线 + 实时耗时 + 预计耗时）
          <div className="chat-msg-image-placeholder">
            <ImageStageProgress phase={imageAttachment.phase} engine={imageEngine} />
          </div>
        ) : isImageError ? (
          // 错误状态：显示错误信息 + 重试按钮（SubTask 5.2）
          <div className="chat-msg-image-placeholder chat-msg-image-error">
            <WarningOutlined />
            <span>{message.imageAttachment.errorMessage || '生成失败'}</span>
            <button
              className="chat-msg-image-retry-btn"
              onClick={handleRetryImage}
            >
              重试
            </button>
          </div>
        ) : (
          <>
            {/* 图片显示区 + 左右导航（SubTask 7.1, 7.4） */}
            <div className="chat-msg-image-display-row">
              {hasHistory && (
                <button
                  className="chat-msg-image-nav prev"
                  disabled={currentIndex === 0}
                  onClick={() => handleNavigate('prev')}
                  aria-label="上一张"
                >
                  <LeftOutlined />
                </button>
              )}
              <div className="chat-msg-image-display">
                {loadedImageUrl ? (
                  <img src={loadedImageUrl} alt="生成图片" />
                ) : (
                  <span className="chat-msg-image-loading-text">加载中...</span>
                )}
              </div>
              {hasHistory && (
                <button
                  className="chat-msg-image-nav next"
                  disabled={currentIndex === history.length - 1}
                  onClick={() => handleNavigate('next')}
                  aria-label="下一张"
                >
                  <RightOutlined />
                </button>
              )}
            </div>
            {/* 计数 + 操作按钮（SubTask 7.2, 8.1, 8.3, 6.1, 6.3） */}
            <div className="chat-msg-image-actions">
              {hasHistory && (
                <span className="chat-msg-image-counter">
                  {currentIndex + 1} / {history.length}
                </span>
              )}
              <Tooltip title="重新生成">
                <button
                  className="chat-msg-image-action-btn"
                  onClick={handleRegenerate}
                  disabled={isImageGenerating}
                  aria-label="重新生成"
                >
                  {isImageGenerating ? <LoadingOutlined /> : <ReloadOutlined />}
                </button>
              </Tooltip>
              <Tooltip title="删除图片">
                <button
                  className="chat-msg-image-action-btn"
                  onClick={handleDeleteClick}
                  disabled={isImageGenerating}
                  aria-label="删除图片"
                >
                  <DeleteOutlined />
                </button>
              </Tooltip>
            </div>
            {/* 【Spec: enhance-conversation-image-auditability / Task 5.1】图片下方标签展示面板
                仅在 idle 状态渲染；旧数据（无 usedTags）显示「此历史版本无标签快照」提示
                [2026-10-23] Qwen-Image 2.1 形态：该引擎不产标签，面板改为「本次画面描述」，
                展示提交给模型的完整自然语言描述（usedPrompt）。判断依据优先取历史项上的
                engine 快照（历史图可能是切换引擎前生成的），缺失时回退当前引擎。 */}
            {message.imageAttachment?.status === 'idle' && currentHistoryItem && (
              isNaturalLanguageEngine(currentHistoryItem.engine ?? imageEngine) ? (
                <div className="chat-msg-image-tags-panel">
                  <button
                    type="button"
                    className="chat-msg-image-tags-panel-header"
                    onClick={() => setTagsPanelExpanded(!tagsPanelExpanded)}
                  >
                    {tagsPanelExpanded ? <DownOutlined /> : <RightOutlined />}
                    <span>查看本次画面描述</span>
                    <Tag className="chat-msg-image-tags-count">{describeImageEngine(currentHistoryItem.engine ?? imageEngine)} · 自然语言</Tag>
                  </button>
                  {tagsPanelExpanded && (
                    <div className="chat-msg-image-tags-panel-body">
                      {currentHistoryItem.usedPrompt ? (
                        <div className="chat-msg-image-tag-description">
                          {currentHistoryItem.usedPrompt}
                        </div>
                      ) : (
                        <div className="chat-msg-image-tag-description chat-msg-image-tag-description-empty">
                          此历史版本无画面描述快照
                        </div>
                      )}
                      {currentHistoryItem.usedNegativePrompt && (
                        <div className="chat-msg-image-tag-description chat-msg-image-tag-description-negative">
                          <span className="chat-msg-image-removed-tags-label">不要出现的画面内容：</span>
                          {currentHistoryItem.usedNegativePrompt}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : currentHistoryItem.usedTags ? (
                <div className="chat-msg-image-tags-panel">
                  <button
                    type="button"
                    className="chat-msg-image-tags-panel-header"
                    onClick={() => setTagsPanelExpanded(!tagsPanelExpanded)}
                  >
                    {tagsPanelExpanded ? <DownOutlined /> : <RightOutlined />}
                    <span>查看本次生成标签</span>
                    <Tag className="chat-msg-image-tags-count">{currentHistoryItem.usedTags.length} tags</Tag>
                    {/* 【Spec: add-ai-trait-optimization-for-image-gen / 反馈可见性修复】
                        AI 优化徽标：面板折叠时也可见，让用户知道本次生成执行了 AI 优化。
                        三态：success(已移除 N)/no-removal(已分析)/failed(失败)，点击展开查看详情。 */}
                    {currentHistoryItem.aiOptimization && (
                      <Tag className={`chat-msg-image-ai-badge chat-msg-image-ai-badge-${currentHistoryItem.aiOptimization.status}`}>
                        {currentHistoryItem.aiOptimization.status === 'success'
                          ? currentHistoryItem.aiOptimization.addedCount > 0
                            ? `AI 已移除 ${currentHistoryItem.aiOptimization.removedCount} / 已补充 ${currentHistoryItem.aiOptimization.addedCount}`
                            : `AI 已移除 ${currentHistoryItem.aiOptimization.removedCount}`
                          : currentHistoryItem.aiOptimization.status === 'no-removal'
                            ? 'AI 已分析'
                            : 'AI 失败'}
                      </Tag>
                    )}
                  </button>
                  {tagsPanelExpanded && (
                    <div className="chat-msg-image-tags-panel-body">
                      <div className="chat-msg-image-tags">
                        {currentHistoryItem.usedTags.map((t, i) => (
                          <Tag key={i} className="chat-msg-image-tag">
                            {t.text}
                            {t.weight !== undefined && t.weight !== 1.0 && (
                              <span className="chat-msg-image-tag-weight">:{t.weight}</span>
                            )}
                          </Tag>
                        ))}
                      </div>
                      {/* 【Spec: add-ai-trait-optimization-for-image-gen / 反馈可见性修复】
                          AI 优化分区：只要本次生成启用了 ai_optimize_traits 就渲染（基于 aiOptimization 元数据），
                          不再仅依赖 removedTags.length>0。三态分别给出明确反馈：
                          - success：展示被删除标签列表（灰色+删除线+悬停原因）
                          - no-removal：提示「AI 已分析，本次无需移除标签」
                          - failed：提示失败原因（红色），帮助用户诊断（如 API 未配置/超时） */}
                      {currentHistoryItem.aiOptimization && (
                        <div className={`chat-msg-image-ai-optimization chat-msg-image-ai-optimization-${currentHistoryItem.aiOptimization.status}`}>
                          {currentHistoryItem.aiOptimization.status === 'success' ? (
                            <>
                              {/* 【Spec: add-ai-tag-supplement-after-removal / Task 4】
                                  success 分支同时支持「已移除」与「已补充」两类标签：
                                  - removedTags、addedTags 各自独立条件渲染（可能只有其一，也可能两者都有）
                                  - 仅补充不删除的场景也能正确展示 */}
                              {currentHistoryItem.removedTags && currentHistoryItem.removedTags.length > 0 && (
                                <>
                                  <span className="chat-msg-image-removed-tags-label">
                                    AI 已移除（{currentHistoryItem.aiOptimization.removedCount} 个）：
                                  </span>
                                  <div className="chat-msg-image-removed-tags-list">
                                    {currentHistoryItem.removedTags.map((t, i) => (
                                      <Tooltip
                                        key={i}
                                        title={t.reason ? `AI 删除原因：${t.reason}` : 'AI 根据对话上下文判断此标签不再适用'}
                                      >
                                        <Tag className="chat-msg-image-removed-tag">
                                          {t.text}
                                        </Tag>
                                      </Tooltip>
                                    ))}
                                  </div>
                                </>
                              )}
                              {/* 【Spec: add-ai-tag-supplement-after-removal / Task 4】AI 已补充分区（新增） */}
                              {currentHistoryItem.addedTags && currentHistoryItem.addedTags.length > 0 && (
                                <>
                                  <span className="chat-msg-image-added-tags-label">
                                    AI 已补充（{currentHistoryItem.aiOptimization.addedCount} 个）：
                                  </span>
                                  <div className="chat-msg-image-added-tags-list">
                                    {currentHistoryItem.addedTags.map((t, i) => (
                                      <Tooltip
                                        key={i}
                                        title={t.reason ? `AI 补充原因：${t.reason}` : 'AI 根据对话上下文判断需要补充此标签'}
                                      >
                                        <Tag className="chat-msg-image-added-tag">
                                          {t.text}
                                        </Tag>
                                      </Tooltip>
                                    ))}
                                  </div>
                                </>
                              )}
                            </>
                          ) : currentHistoryItem.aiOptimization.status === 'no-removal' ? (
                            <span className="chat-msg-image-ai-optimization-info">
                              <CheckCircleOutlined /> AI 已分析对话上下文，本次无需移除标签
                            </span>
                          ) : (
                            <Tooltip
                              title={currentHistoryItem.aiOptimization.error || '未知错误'}
                            >
                              <span className="chat-msg-image-ai-optimization-error">
                                <WarningOutlined /> AI 标签优化失败：{currentHistoryItem.aiOptimization.error || '未知错误'}
                              </span>
                            </Tooltip>
                          )}
                        </div>
                      )}
                      {/* 二级折叠：完整 Prompt（SubTask 5.2） */}
                      <button
                        type="button"
                        className="chat-msg-image-prompt-toggle"
                        onClick={() => setPromptPanelExpanded(!promptPanelExpanded)}
                      >
                        {promptPanelExpanded ? <DownOutlined /> : <RightOutlined />}
                        <span>查看完整 Prompt</span>
                      </button>
                      {promptPanelExpanded && (
                        <div className="chat-msg-image-prompt-block">
                          <div className="chat-msg-image-prompt-label">Prompt:</div>
                          <pre className="chat-msg-image-prompt">{currentHistoryItem.usedPrompt || '(无)'}</pre>
                          {currentHistoryItem.usedNegativePrompt && (
                            <>
                              <div className="chat-msg-image-prompt-label">Negative Prompt:</div>
                              <pre className="chat-msg-image-prompt">{currentHistoryItem.usedNegativePrompt}</pre>
                            </>
                          )}
                          {currentHistoryItem.usedLoras && currentHistoryItem.usedLoras.length > 0 && (
                            <>
                              <div className="chat-msg-image-prompt-label">LoRAs:</div>
                              <div className="chat-msg-image-loras">
                                {currentHistoryItem.usedLoras.map((l, i) => (
                                  <Tag key={i}>{l.name}:{l.weight}</Tag>
                                ))}
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="chat-msg-image-tags-panel chat-msg-image-tags-empty">
                  <span>此历史版本无标签快照</span>
                </div>
              )
            )}
          </>
        )}
      </div>
    );
  }

  // ============ 旧格式兜底（SubTask 4.3） ============
  // 独立图片消息（isImageMessage + generatedImage 但无 imageAttachment），
  // 迁移后不应出现，保留兜底避免白屏
  if (message.isImageMessage && message.generatedImage) {
    return (
      <div className="chat-msg-image-container">
        {loadedImageUrl ? (
          <img
            src={loadedImageUrl}
            alt="生成图片"
            className="chat-msg-generated-image"
          />
        ) : (
          <div style={{ padding: '20px', color: '#94a3b8', fontSize: '13px' }}>加载图片中...</div>
        )}
        <span className="chat-msg-image-label">生成图片</span>
      </div>
    );
  }

  return null;
};

export default ChatMessageImageAttachment;
