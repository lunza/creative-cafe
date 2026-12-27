import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Tooltip, Tag, Collapse } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../../Common/AppModal';
import { CopyOutlined, CheckOutlined, ReloadOutlined, DoubleRightOutlined, RetweetOutlined, LoadingOutlined, EditOutlined, WarningOutlined, RollbackOutlined, PictureOutlined, BulbOutlined, ClockCircleOutlined } from '@ant-design/icons';
import { MessageRenderer } from './MessageRenderer';
import ChatMessageImageAttachment from './ChatMessageImageAttachment';
import { ChatMessage, ChatMessageVersionInfo } from './CharacterDialogueChat.types';
import { EMOTION_PRESETS } from './PromptBuilder';
import './ChatMessageBubble.css';
import { formatTimestamp, buildGeneratingLabel } from './CharacterDialogueChat.utils';
import { formatSelfDriveBadge } from './selfDrivePrompts';
import { formatRagBadgeLabel, RAG_SOURCE_TYPE_LABEL } from './utils/ragProvenance';
import { DatabaseOutlined } from '@ant-design/icons';

interface ChatMessageBubbleProps {
  message: ChatMessage;
  characterName: string;
  /** 用户人设名称（用于 {{user}} 模板替换，缺省 'User'） */
  userName?: string;
  avatarPath?: string;
  /** AI 回复表情图像路径（Spec: add-character-expression-system / Task 10.1），优先于 avatarPath */
  expressionImage?: string;
  onRetry?: (messageId: string) => void;
  onContinue?: () => void;
  onEdit?: (messageId: string, newContent: string) => void;
  onRetryFromVersion?: (versionFilePath: string) => void;
  onRollback?: (messageId: string) => void;
  isLastMessage?: boolean;
  isStreaming?: boolean;
  isGenerating?: boolean;
  onSelectOption?: (optionText: string) => void;
  /** AI 回复序号（从 1 开始，仅 assistant 消息有值，user 消息为 0） */
  aiSequenceNumber?: number;
  /** 显示思考过程（true=折叠展示，false=移除） */
  showThinking?: boolean;
  /** 图片生成功能是否开启（Spec: add-conversation-image-generation） */
  imageGenEnabled?: boolean;
  /** 是否正在生成图片（Spec: add-conversation-image-generation） */
  isGeneratingImage?: boolean;
  /**
   * [2026-10-23] 当前生成引擎（Spec: qwen-image-2-1-… / AC-6 / NFR-4）。
   * 驱动两处形态切换：
   *  - 生成中占位：「标签生成/标签审计」vs「画面描述」
   *  - 生成完成快照面板：「本次生成标签」vs「本次画面描述」
   * 缺省 'sdxl'，保证 SDXL 行为与改造前一致（AC-8）。
   */
  imageEngine?: 'sdxl' | 'qwen-image-2.1' | 'anima' | 'minimax-h3';
  /** 点击生成图片按钮回调（Spec: add-conversation-image-generation） */
  onGenerateImage?: (messageId: string) => void;
  /** 角色卡 ID（Spec: fix-conversation-image-generation-bugs），用于从 assetId 异步加载图片 */
  characterCardId?: string;
  /** 删除图片附件回调（Spec: enhance-conversation-image-bubble） */
  onDeleteImage?: (messageId: string) => void;
  /** 重新生成图片回调（Spec: enhance-conversation-image-bubble） */
  onRegenerateImage?: (messageId: string) => void;
  /** 历史图片导航回调（Spec: enhance-conversation-image-bubble） */
  onNavigateImage?: (messageId: string, direction: 'prev' | 'next') => void;
  /** 按情绪解析表情图（Spec: enhance-conversation-image-bubble），用于按 attachment.emotion 解析立绘 */
  resolveExpressionImage?: (emotion: string) => string | undefined;
}

const ChatMessageBubble: React.FC<ChatMessageBubbleProps> = ({
  message,
  characterName,
  userName = 'User',
  avatarPath,
  expressionImage,
  onRetry,
  onContinue,
  onEdit,
  onRollback,
  onRetryFromVersion,
  isLastMessage = false,
  isStreaming = false,
  isGenerating = false,
  onSelectOption,
  aiSequenceNumber = 0,
  showThinking = false,
  imageGenEnabled,
  isGeneratingImage = false,
  imageEngine = 'sdxl',
  onGenerateImage,
  characterCardId,
  onDeleteImage,
  onRegenerateImage,
  onNavigateImage,
  resolveExpressionImage,
}) => {
  const [copied, setCopied] = useState(false);
  const [showActions, setShowActions] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editContent, setEditContent] = useState('');
  /** [2026-12-11] 检索来源明细弹层开关（点击气泡上的「检索 N 个来源」徽章打开） */
  const [ragDetailOpen, setRagDetailOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const isUser = message.role === 'user';

  const versionInfo = message.versionInfo;

  const hasVersionInfo = !!versionInfo && versionInfo.allVersions && versionInfo.allVersions.length > 0;
  const isLatestVersion = versionInfo?.isLatestVersion ?? false;

  // 图片附件区域已由 ChatMessageImageAttachment 承载（【P1-3 拆分】）
  const imageAttachment = message.imageAttachment;

  // 父气泡左侧立绘解析（SubTask 11.2 / Spec: enhance-conversation-image-bubble）
  // 优先使用 imageAttachment.emotion 通过 resolveExpressionImage 解析；
  // 回退到父消息 message.emotion；再回退到外层 expressionImage prop（由 CharacterDialogueChat 透传）
  const effectiveExpressionImage = useMemo(() => {
    if (!isUser && resolveExpressionImage) {
      const emotion = imageAttachment?.emotion || message.emotion;
      if (emotion) {
        const resolved = resolveExpressionImage(emotion);
        if (resolved) return resolved;
      }
    }
    return expressionImage;
  }, [isUser, resolveExpressionImage, imageAttachment?.emotion, message.emotion, expressionImage]);

  // 辅助模式：将选项文本中的 () 动作描写和 "" 对话内容解析为带样式的 React 元素
  const renderOptionContent = (text: string) => {
    const parts: React.ReactNode[] = [];
    const regex = /\(([^)]*)\)|"([^"]*)"/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    let key = 0;

    while ((match = regex.exec(text)) !== null) {
      // 匹配前的普通文本
      if (match.index > lastIndex) {
        parts.push(<span key={key++}>{text.slice(lastIndex, match.index)}</span>);
      }
      if (match[1] !== undefined) {
        // () 动作描写
        parts.push(<span key={key++} className="suggested-option-action">({match[1]})</span>);
      } else if (match[2] !== undefined) {
        // "" 对话内容
        parts.push(<span key={key++} className="suggested-option-dialogue">"{match[2]}"</span>);
      }
      lastIndex = regex.lastIndex;
    }
    // 末尾普通文本
    if (lastIndex < text.length) {
      parts.push(<span key={key++}>{text.slice(lastIndex)}</span>);
    }
    return parts;
  };

  useEffect(() => {
    if (isEditing && textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.select();
    }
  }, [isEditing]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
    }
  };

  const handleEditStart = () => {
    setEditContent(String(message.content));
    setIsEditing(true);
  };

  const handleEditCancel = () => {
    setEditContent('');
    setIsEditing(false);
  };

  const handleEditSave = () => {
    if (onEdit && editContent.trim() && editContent !== message.content) {
      onEdit(message.id, editContent.trim());
    }
    setIsEditing(false);
  };

  const handleEditKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      handleEditCancel();
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      handleEditSave();
    }
  };

  const handleBubbleMouseEnter = () => {
    setIsHovered(true);
    setShowActions(true);
  };

  const handleBubbleMouseLeave = () => {
    setIsHovered(false);
    if (!isLastMessage || isUser || message.status === 'sending' || isStreaming) {
      setShowActions(false);
    }
  };

  const handleRetry = () => {
    if (onRetry && !isUser && message.status !== 'sending') {
      onRetry(message.id);
    }
  };

  const handleRetryFromVersion = () => {
    if (onRetryFromVersion && versionInfo?.versionFilePath) {
      onRetryFromVersion(versionInfo.versionFilePath);
    }
  };

  const handleContinue = () => {
    if (onContinue && !isUser && !isStreaming && !isGenerating) {
      onContinue();
    }
  };

  useEffect(() => {
    if (isLastMessage && !isUser && message.status !== 'sending' && !isStreaming) {
      const timer = setTimeout(() => {
        setShowActions(true);
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [isLastMessage, isUser, message.status, isStreaming]);

  const isActionVisible = showActions || isHovered;

  const shouldHideAllButtons = !hasVersionInfo && !isLastMessage && !isUser && message.status === 'sent';

  const showRegenerateOnly = !isUser && hasVersionInfo && !isLatestVersion && message.status === 'sent';

  const isImageMsg = !!message.isImageMessage;

  const showFullActions = !isUser && (isLatestVersion || !hasVersionInfo) && message.status === 'sent' && !isImageMsg;

  const actionButtons = !isUser && !shouldHideAllButtons && (
    <div className={`chat-msg-actions ${isActionVisible && !isStreaming && !isGenerating ? 'visible' : ''}`}>
      <Tooltip title="复制">
        <button
          onClick={handleCopy}
          className={`chat-action-btn${copied ? ' copied' : ''}`}
        >
          {copied ? <CheckOutlined /> : <CopyOutlined />}
        </button>
      </Tooltip>

      {showFullActions && (
        <>
          <Tooltip title={isEditing ? '保存编辑' : '编辑内容'}>
            <button
              onClick={() => {
                if (isEditing) {
                  handleEditSave();
                } else {
                  handleEditStart();
                }
              }}
              className={`chat-action-btn${isEditing ? ' edit-active' : ''}`}
            >
              <EditOutlined />
            </button>
          </Tooltip>
        </>
      )}

      {!isImageMsg && (
        <Tooltip title={showRegenerateOnly ? '从此版本重新生成' : '重新生成'}>
          <button
            onClick={showRegenerateOnly ? handleRetryFromVersion : handleRetry}
            disabled={isGenerating || isStreaming || message.status === 'error'}
            className={`chat-action-btn${message.status === 'error' ? ' error' : ''}`}
          >
            {isGenerating && isLastMessage ? (
              <LoadingOutlined style={{ fontSize: '12px' }} spin />
            ) : (
              <ReloadOutlined />
            )}
          </button>
        </Tooltip>
      )}

      {/* 图片生成按钮：仅当无 imageAttachment 时显示（Spec: enhance-conversation-image-bubble / SubTask 8.4），
          有图片时由图片区域的「重新生成」按钮接管 */}
      {!message.imageAttachment && (
        <Tooltip title={imageGenEnabled === false ? '图片生成功能未开启' : '生成图片'}>
          <button
            onClick={() => onGenerateImage?.(message.id)}
            disabled={imageGenEnabled === false || isGeneratingImage || isStreaming || isGenerating || message.status === 'error'}
            className="chat-action-btn"
          >
            {isGeneratingImage ? (
              <LoadingOutlined style={{ fontSize: '12px' }} spin />
            ) : (
              <PictureOutlined />
            )}
          </button>
        </Tooltip>
      )}

      {showFullActions && (
        <Tooltip title="继续对话">
          <button
            onClick={handleContinue}
            disabled={isGenerating || isStreaming || message.status !== 'sent'}
            className="chat-action-btn"
          >
            <DoubleRightOutlined />
          </button>
        </Tooltip>
      )}
    </div>
  );

  const userEditButton = isUser && message.status !== 'sending' && (
    <div className={`chat-msg-actions is-user ${isActionVisible ? 'visible' : ''}`}>
      <Tooltip title="卷回到输入框">
        <button
          onClick={() => onRollback?.(message.id)}
          disabled={isStreaming && !isLastMessage}
          className="chat-action-btn"
        >
          <RollbackOutlined />
        </button>
      </Tooltip>
    </div>
  );

  return (
    <div className={`chat-msg-wrapper ${isUser ? 'is-user' : 'is-assistant'}${!isUser && aiSequenceNumber > 0 && aiSequenceNumber % 2 === 1 ? ' chat-msg-stripe' : ''}`}>
      <div
        className={`chat-msg-inner ${isUser ? 'is-user' : 'is-assistant'}`}
        onMouseEnter={handleBubbleMouseEnter}
        onMouseLeave={handleBubbleMouseLeave}
      >
        {effectiveExpressionImage && !isUser ? (
          <div className="chat-msg-expression">
            <img src={effectiveExpressionImage} alt={characterName} />
          </div>
        ) : (
          <div className={`chat-msg-avatar ${isUser ? 'is-user' : 'is-assistant'}`}>
            {avatarPath && !isUser ? (
              <img src={avatarPath} alt={characterName} />
            ) : (
              <span className="chat-msg-avatar-fallback">
                {isUser ? 'U' : characterName.charAt(0).toUpperCase()}
              </span>
            )}
          </div>
        )}

        <div className="chat-msg-content-col">
          <div className={`chat-msg-name ${isUser ? 'is-user' : 'is-assistant'}`}>
            {isUser ? userName : characterName}
            {!isUser && message.emotion && (() => {
              const preset = EMOTION_PRESETS.find(e => e.key === message.emotion);
              const label = preset?.label || message.emotion;
              return <span className="chat-msg-emotion-label">({label})</span>;
            })()}
            {!isUser && aiSequenceNumber > 0 && (
              <span className="chat-msg-seq-badge">
                #{aiSequenceNumber}
              </span>
            )}
            {/* [2026-12-08] 自驱标记：该条不是回复用户，而是角色自主叙述一段时间内的行动 */}
            {!isUser && message.selfDrive && (
              <span
                className="chat-msg-self-drive-badge"
                title="角色自驱：按时间轴自主叙述，不是回复你的消息"
              >
                <ClockCircleOutlined style={{ fontSize: '10px', marginRight: 3 }} />
                {formatSelfDriveBadge(message.selfDrive)}
              </span>
            )}
            {/* [2026-12-11] 检索溯源徽章：本轮触发了哪些知识库/世界书检索，点击看明细 */}
            {!isUser && message.ragSources && message.ragSources.length > 0 && (
              <span
                className="chat-msg-rag-badge"
                role="button"
                tabIndex={0}
                title="查看本轮检索命中的知识库与世界书明细"
                onClick={(e) => { e.stopPropagation(); setRagDetailOpen(true); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setRagDetailOpen(true); }
                }}
              >
                <DatabaseOutlined style={{ fontSize: '10px', marginRight: 3 }} />
                {formatRagBadgeLabel(message.ragSources)}
              </span>
            )}
          </div>

          <div className={`chat-msg-bubble ${isUser ? 'is-user' : 'is-assistant'}`}>
            {isEditing && (
              <div className="chat-msg-edit-placeholder">
                <MessageRenderer
                  content={String(message.content)}
                  charName={characterName}
                  userName={userName}
                  config={{
                    style: {
                      theme: 'dark',
                      codeHighlight: true,
                    },
                    markdown: {
                      showThinking,
                    },
                  }}
                />
              </div>
            )}

            {isEditing ? (
              <div className={`chat-msg-edit-container ${isUser ? 'is-user' : 'is-assistant'}`}>
                <textarea
                  ref={textareaRef}
                  className="chat-msg-edit-textarea"
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                  onKeyDown={handleEditKeyDown}
                  placeholder="输入内容..."
                />
              </div>
            ) : (
              <>
                {/* 思考过程折叠块（Spec: reasoning-content-display-for-llamacpp / Task 3）。
                    渲染独立通道 message.reasoning（推理后端 delta.reasoning_content 累积，
                    与 content 内 <think> 标签路径互斥）。仅 think_tag_mode='fold' 显示
                    （showThinking），strip 模式不 dispatch、strip_render 模式仅存储。 */}
                {!isUser && message.reasoning && showThinking && (
                  <Collapse
                    size="small"
                    className="chat-msg-reasoning-collapse"
                    items={[{
                      key: 'reasoning',
                      label: (
                        <span className="chat-msg-reasoning-label">
                          {isStreaming ? <LoadingOutlined spin /> : <BulbOutlined />}
                          <span>{isStreaming ? '思考中…' : '思考过程'}</span>
                          <span className="chat-msg-reasoning-chars">{message.reasoning.length} 字</span>
                        </span>
                      ),
                      children: (
                        <pre className="chat-msg-reasoning-body">{message.reasoning}</pre>
                      ),
                    }]}
                  />
                )}
                <MessageRenderer
                  content={String(message.content)}
                  charName={characterName}
                  userName={userName}
                  config={{
                    style: {
                      theme: 'dark',
                      codeHighlight: true,
                    },
                    markdown: {
                      showThinking,
                    },
                  }}
                />
                {isStreaming && isLastMessage && !isUser && (
                  <span className="chat-msg-cursor" />
                )}
                {/* [2026-12-27] 本轮数值变更：变更值 + 理由（随消息持久化，回看历史仍可见） */}
                {!isUser && !isStreaming && message.stateChanges && message.stateChanges.length > 0 && (
                  <div className="chat-msg-state-changes">
                    <div className="chat-msg-state-changes-title">本轮数值</div>
                    {message.stateChanges.map(c => (
                      <div
                        key={c.key}
                        className="chat-msg-state-change-row"
                        title={`${c.label}：${c.from} → ${c.to}`}
                      >
                        <span className="chat-msg-state-change-label">{c.label}</span>
                        <span className={`chat-msg-state-change-delta ${c.delta > 0 ? 'is-up' : 'is-down'}`}>
                          {c.delta > 0 ? `+${c.delta}` : String(c.delta)}
                        </span>
                        {!!c.reason && (
                          <span className="chat-msg-state-change-reason">{c.reason}</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* 辅助模式：推荐选项渲染（Spec: add-assist-mode-options） */}
                {!isUser && !isStreaming && message.suggestedOptions && message.suggestedOptions.length > 0 && (
                  <div className="suggested-options-container">
                    {message.suggestedOptions.map((option, idx) => {
                      const labels = ['稳妥推进', '平衡探索', '发散创新'];
                      const labelClasses = ['suggested-option-tag-stable', 'suggested-option-tag-balanced', 'suggested-option-tag-creative'];
                      return (
                        <div
                          key={idx}
                          className="suggested-option-item"
                          onClick={() => onSelectOption?.(option)}
                        >
                          <span className={`suggested-option-number ${labelClasses[idx] || ''}`}>{idx + 1}</span>
                          <div className="suggested-option-content">
                            {idx < 3 && <span className={`suggested-option-tag ${labelClasses[idx] || ''}`}>{labels[idx]}</span>}
                            <span className="suggested-option-text">{renderOptionContent(option)}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* ============ 图片附属区域（【P1-3 拆分】迁至 ChatMessageImageAttachment） ============ */}
                <ChatMessageImageAttachment
                  message={message}
                  characterCardId={characterCardId}
                  imageEngine={imageEngine}
                  onDeleteImage={onDeleteImage}
                  onRegenerateImage={onRegenerateImage}
                  onNavigateImage={onNavigateImage}
                />
              </>
            )}
            {!isEditing && (
              <span className={`chat-msg-timestamp ${isHovered ? 'visible' : ''}`}>
                {formatTimestamp(message.timestamp)}
              </span>
            )}
          </div>

          {actionButtons}

          {userEditButton}

          {!isUser && versionInfo && (
            <div className={`chat-msg-version-info ${isActionVisible ? 'visible' : ''}`}>
              {versionInfo.consistencyStatus === 'mismatched' && (
                <Tooltip title="版本不一致">
                  <WarningOutlined style={{ fontSize: '11px', color: 'var(--error-color, #ef4444)' }} />
                </Tooltip>
              )}
              {versionInfo.consistencyStatus === 'partial' && (
                <Tooltip title="版本部分匹配">
                  <WarningOutlined style={{ fontSize: '11px', color: 'var(--warning-color, #f59e0b)' }} />
                </Tooltip>
              )}
              {!isLatestVersion && hasVersionInfo && (
                <span style={{
                  fontSize: '10px',
                  color: 'var(--chat-action-text, #6b7280)',
                  fontStyle: 'italic',
                }}>
                  历史版本 #{versionInfo.versionSequenceNumber}
                </span>
              )}
            </div>
          )}

          {!showActions && isGenerating && isLastMessage && (
            <div className="chat-msg-generating">
              <span className="chat-msg-generating-text">
                <LoadingOutlined style={{ fontSize: '10px' }} spin />
                {buildGeneratingLabel(message.knowledgeHits)}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* [2026-12-11] 检索来源明细弹层：展示本轮命中哪些知识库文档/世界书条目及相似度 */}
      {message.ragSources && message.ragSources.length > 0 && (
        <Modal
          open={ragDetailOpen}
          title="本轮检索来源"
          onCancel={() => setRagDetailOpen(false)}
          footer={null}
          width={560}
        >
          <div className="chat-msg-rag-detail">
            <div className="chat-msg-rag-detail-summary">
              共命中 <strong>{message.ragSources.reduce((sum, s) => sum + s.hitCount, 0)}</strong> 条内容，
              来自 <strong>{message.ragSources.length}</strong> 个来源
            </div>
            <ul className="chat-msg-rag-detail-list">
              {message.ragSources.map((doc) => (
                <li key={doc.key} className="chat-msg-rag-detail-item">
                  <div className="chat-msg-rag-detail-row">
                    <Tag className="chat-msg-rag-detail-type">
                      {RAG_SOURCE_TYPE_LABEL[doc.sourceType] || doc.sourceType}
                    </Tag>
                    <span className="chat-msg-rag-detail-name" title={doc.name}>{doc.name}</span>
                  </div>
                  <div className="chat-msg-rag-detail-meta">
                    <span>命中 {doc.hitCount} 条</span>
                    <span>最高相似度 {doc.topScore.toFixed(2)}</span>
                    {doc.chunkIndexes.length > 0 && (
                      <span>分块 #{doc.chunkIndexes.join(', #')}</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </Modal>
      )}
    </div>
  );
};

export default ChatMessageBubble;
