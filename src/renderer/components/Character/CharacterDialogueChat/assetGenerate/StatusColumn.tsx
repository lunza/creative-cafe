import React from 'react';
import { Alert, Button, Image, Spin, Tag } from 'antd';
import {
  LeftOutlined,
  RightOutlined,
  CopyOutlined,
  SaveOutlined,
  CheckCircleOutlined,
  RobotOutlined,
  LoadingOutlined,
} from '@ant-design/icons';
import type { AssetGenerateModalProps, SingleStage } from './assetGenerateModel';

export interface StatusColumnProps {
  mode: AssetGenerateModalProps['mode'];
  singleEmotionLabel: string;
  threeViewSlotLabel: string;
  useQwen: boolean;
  engineLabel: string;
  isQwenEngine: boolean;
  singleStage: SingleStage;
  singleError: string | null;
  generatedImage: string | null;
  generatedImages: string[];
  currentImageIndex: number;
  currentSentPrompt: string;
  currentSentSeed: number | undefined;
  seed: number;
  savingSeed: boolean;
  onPrevImage: () => void;
  onNextImage: () => void;
  onCopySentPrompt: () => void;
  onSaveSeed: () => void;
  onSingleSave: () => void;
  onRegenerate: () => void;
  onClose: () => void;
}

/**
 * 单次模式状态面板（右栏内容）
 * 根据 singleStage 互斥显示：idle 引导 / generating Spin / success 图片预览 / failed 错误
 * 由 Modal body 的右栏容器包裹
 */
const StatusColumn: React.FC<StatusColumnProps> = ({
  mode,
  singleEmotionLabel,
  threeViewSlotLabel,
  useQwen,
  engineLabel,
  isQwenEngine,
  singleStage,
  singleError,
  generatedImage,
  generatedImages,
  currentImageIndex,
  currentSentPrompt,
  currentSentSeed,
  seed,
  savingSeed,
  onPrevImage,
  onNextImage,
  onCopySentPrompt,
  onSaveSeed,
  onSingleSave,
  onRegenerate,
  onClose,
}) => {
  const successTitle =
    mode === 'single-expression'
      ? `已生成「${singleEmotionLabel}」表情`
      : mode === 'illustration'
      ? '已生成角色立绘'
      : mode === 'general'
      ? '已生成一般图像'
      : `已生成${threeViewSlotLabel}三视图`;

  // [2026-10-24] 4 步管线的前两步（分析参考图 + AI 融合提示词）的提示文案
  const preparationTip = singleStage === 'analyzing'
    ? '正在分析参考图并融合提示词...'
    : null;
  const generatingTip = preparationTip
    || (mode === 'single-expression'
      ? '正在生成表情图片...'
      : mode === 'illustration'
      ? '正在生成角色立绘...'
      : mode === 'general'
      ? '正在生成一般图像...'
      : `正在生成${threeViewSlotLabel}三视图...`);

  const isGenerating = singleStage === 'generating' || singleStage === 'analyzing';

  // 生成成功 - 展示结果预览
  if (singleStage === 'success' && generatedImage) {
    return (
      <>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            padding: 12,
            background:
              'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.5))',
            borderRadius: 8,
          }}
        >
          {/* 上一张按钮：第一张时禁用 */}
          <Button
            shape="circle"
            icon={<LeftOutlined />}
            disabled={currentImageIndex <= 0}
            onClick={onPrevImage}
            style={{ flexShrink: 0 }}
          />
          <Image
            src={generatedImage}
            alt={successTitle}
            width={384}
            height={384}
            style={{
              objectFit: 'cover',
              borderRadius: 8,
              border: '1px solid var(--color-primary, #6366f1)',
            }}
            preview={{ mask: '点击查看大图' }}
          />
          {/* 下一张按钮：最后一张时禁用 */}
          <Button
            shape="circle"
            icon={<RightOutlined />}
            disabled={currentImageIndex >= generatedImages.length - 1}
            onClick={onNextImage}
            style={{ flexShrink: 0 }}
          />
        </div>

        {/* 图片计数器：仅有多张时显示 */}
        {generatedImages.length > 1 && (
          <div
            style={{
              textAlign: 'center',
              fontSize: 12,
              color: 'var(--text-secondary, #94a3b8)',
            }}
          >
            {currentImageIndex + 1} / {generatedImages.length}
          </div>
        )}

        <Alert
          type="success"
          showIcon
          message={successTitle}
          description="点击「保存」将当前预览图片写入角色卡素材目录（保存后弹窗保持打开，可继续生成更多图像）；点击「重新生成」将追加一张新图到历史。可用左右按钮浏览本次会话已生成的所有图片。"
        />

        {/* [2026-10-24] 最终提示词回显（用户要求：生成完毕后可在图片下方核对实际发给引擎的提示词） */}
        {currentSentPrompt && (
          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: 'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.5))',
              border: '1px solid var(--border-color, #3f3f5a)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                marginBottom: 6,
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary, #e2e8f0)' }}>
                最终发给 {useQwen ? engineLabel : '出图引擎'} 的提示词
              </span>
              <Button size="small" icon={<CopyOutlined />} onClick={onCopySentPrompt}>
                复制
              </Button>
            </div>
            <div
              style={{
                maxHeight: 220,
                overflowY: 'auto',
                fontSize: 12,
                lineHeight: 1.6,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                color: 'var(--text-secondary, #cbd5e1)',
                fontFamily: 'Consolas, Menlo, monospace',
                userSelect: 'text',
              }}
            >
              {currentSentPrompt}
            </div>
          </div>
        )}

        {/* [2026-10-24] 本次实际 seed 回显 + 一键固定到本角色卡（固定后用同一 seed 可复现画风） */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: 10,
            borderRadius: 8,
            background: 'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.5))',
            border: '1px solid var(--border-color, #3f3f5a)',
          }}
        >
          <span style={{ fontSize: 12, color: 'var(--text-secondary, #cbd5e1)' }}>
            {currentSentSeed !== undefined ? (
              <>
                本次 Seed：
                <span
                  style={{
                    color: 'var(--text-primary, #e2e8f0)',
                    fontFamily: 'Consolas, Menlo, monospace',
                    fontWeight: 600,
                    userSelect: 'text',
                  }}
                >
                  {currentSentSeed}
                </span>
                {seed === currentSentSeed && (
                  <Tag color="green" style={{ marginLeft: 8 }}>已固定为本角色卡 seed</Tag>
                )}
              </>
            ) : (
              '本次生成未回传 seed（当前引擎/生成路径不支持回传）'
            )}
          </span>
          {currentSentSeed !== undefined && (
            <Button
              size="small"
              icon={<SaveOutlined />}
              onClick={onSaveSeed}
              loading={savingSeed}
              disabled={seed === currentSentSeed}
              title="把本次 seed 写入本角色卡生成设置，之后用同一 seed 出图以固定画风"
            >
              保存为固定 seed
            </Button>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Button
            type="primary"
            icon={<CheckCircleOutlined />}
            onClick={onSingleSave}
            style={{
              background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
              borderColor: 'transparent',
            }}
          >
            保存
          </Button>
          <Button icon={<RobotOutlined />} onClick={onRegenerate}>
            重新生成
          </Button>
          <Button onClick={onClose}>关闭</Button>
        </div>
      </>
    );
  }

  // 生成失败
  if (singleStage === 'failed') {
    return (
      <>
        <Alert
          type="error"
          showIcon
          message="生成失败"
          description={
            <div style={{ whiteSpace: 'pre-line' }}>
              {singleError || '未知错误'}
            </div>
          }
        />
        <div style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Button
            type="primary"
            icon={<RobotOutlined />}
            onClick={onRegenerate}
          >
            重新生成
          </Button>
          <Button onClick={onClose}>关闭</Button>
        </div>
      </>
    );
  }

  // 生成中
  if (isGenerating) {
    return (
      <>
        <Spin
          indicator={<LoadingOutlined style={{ fontSize: 48 }} />}
          tip={generatingTip}
        >
          <div style={{ width: 384, height: 384 }} />
        </Spin>
        <div style={{ color: 'var(--text-secondary, #94a3b8)', fontSize: 12, textAlign: 'center' }}>
          {useQwen
            ? `${engineLabel} 文生图生成中，请稍候${isQwenEngine ? '（首次生成需加载文本编码器，可能较慢）' : ''}...`
            : mode === 'single-expression'
              ? 'SD img2img 生成中，请稍候（通常 5-15 秒）...'
              : 'SD 文生图生成中，请稍候（通常 5-15 秒）...'}
        </div>
      </>
    );
  }

  // 待开始：右侧显示提示，等待用户点击左栏的「生成」按钮
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        padding: '24px 12px',
        color: 'var(--text-secondary, #94a3b8)',
        fontSize: 13,
        textAlign: 'center',
        flex: 1,
      }}
    >
      <RobotOutlined style={{ fontSize: 40, opacity: 0.4 }} />
      <div>点击左侧「生成」按钮开始</div>
      <div style={{ fontSize: 11, opacity: 0.7 }}>
        生成过程中参数面板始终可见，可随时查看与调整
      </div>
    </div>
  );
};

export default StatusColumn;
