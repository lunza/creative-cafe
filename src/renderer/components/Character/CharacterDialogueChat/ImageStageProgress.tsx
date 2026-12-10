/**
 * 【Phase 2 / M2 - conversation-mode-optimization-report】图片生成阶段进度条。
 *
 * 在消息气泡的图片占位区显示"标签生成 → 标签审计 → 图片生成"三阶段流水线，
 * 参考 V2ShardPipelinePanel 的逐项状态模式（完成=对勾 / 进行中=旋转 / 未开始=空心点）。
 * 活跃阶段额外显示实时已耗秒数与基于历史统计（imagePhaseTracker）的预计耗时，
 * 减少用户"卡死"误判（报告 U2 / I2）。
 *
 * 注：后端当前未推送独立的 'ai-optimizing' 阶段事件（AI 标签优化在
 * tag-auditing → image-generating 窗口内执行），阶段列表为可扩展设计，
 * 后端补齐该事件后在此追加第四阶段即可。
 */
import React, { useEffect, useState } from 'react';
import { CheckOutlined, LoadingOutlined } from '@ant-design/icons';
import type { TraitPromptPhase } from '../../../services/characterChatService';
import { getPhaseEstimateSeconds } from './imagePhaseTracker';
// [2026-11-13] 四引擎接线（Spec: integrate-minimax-h3-and-anima-image-models Task 4.3）：
// 自然语言阶段判断走 isNaturalLanguageEngine（Qwen ∪ MiniMax 共用「画面描述 → 图片生成」两段）
import { isNaturalLanguageEngine } from './imageEngine';

/**
 * 标签路径的阶段流水线（SDXL）。
 * 三段都是「标签」语义：生成 tag → L0-L5 审计 tag → 按 tag 出图。
 */
const TAG_STAGES: { key: TraitPromptPhase; label: string }[] = [
  { key: 'tag-generating', label: '标签生成' },
  { key: 'tag-auditing', label: '标签审计' },
  { key: 'image-generating', label: '图片生成' },
];

/**
 * [2026-10-23] 自然语言路径的阶段流水线（Qwen-Image 2.1）。
 *
 * Spec: qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75（Task 9 / AC-6）
 * 该引擎不生成也不审计标签，若继续显示「标签生成 / 标签审计」就是在 Qwen 形态下
 * 残留标签式交互（AC-10 明确禁止）。改为「画面描述 → 图片生成」两段。
 */
const NATURAL_LANGUAGE_STAGES: { key: TraitPromptPhase; label: string }[] = [
  { key: 'scene-rewriting', label: '画面描述' },
  { key: 'image-generating', label: '图片生成' },
];

interface ImageStageProgressProps {
  /** 当前生成阶段（status='generating' 时有效；'error'/undefined 时组件不会被渲染） */
  phase?: TraitPromptPhase | 'error';
  /**
   * [2026-10-23] 当前生成引擎，决定展示哪套阶段文案。
   * 缺省 'sdxl'：保持改造前的「标签生成 → 标签审计 → 图片生成」不变（AC-8）。
   */
  engine?: 'sdxl' | 'qwen-image-2.1' | 'anima' | 'minimax-h3';
}

const ImageStageProgress: React.FC<ImageStageProgressProps> = ({ phase, engine = 'sdxl' }) => {
  // [2026-10-23] 按引擎选择阶段列表；同时把旧的标签阶段映射到自然语言阶段，
  // 避免主进程推送的存量 tag-generating 事件在新形态下让进度条「无活跃阶段」。
  const STAGES = isNaturalLanguageEngine(engine) ? NATURAL_LANGUAGE_STAGES : TAG_STAGES;
  // 实时已耗秒数：阶段激活时每秒 tick 一次
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    setElapsed(0);
    if (!phase) return;
    const timer = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [phase]);

  const activeIndex = STAGES.findIndex((s) => s.key === phase);
  // phase 可能为 'error'（非生成阶段），需收窄后再查预计耗时
  const estimate = phase && phase !== 'error' ? getPhaseEstimateSeconds(phase) : null;

  return (
    <div className="chat-msg-image-stage-progress">
      {STAGES.map((stage, i) => {
        const stageState = i < activeIndex ? 'done' : i === activeIndex ? 'active' : 'pending';
        return (
          <div key={stage.key} className={`chat-msg-image-stage ${stageState}`}>
            <span className="stage-icon">
              {stageState === 'done' ? (
                <CheckOutlined />
              ) : stageState === 'active' ? (
                <LoadingOutlined spin />
              ) : (
                <span className="stage-dot" />
              )}
            </span>
            <span className="stage-label">{stage.label}</span>
          </div>
        );
      })}
      {activeIndex >= 0 && (
        <span className="stage-elapsed">
          {elapsed}s{estimate != null ? ` · 预计≈${estimate}s` : ''}
        </span>
      )}
    </div>
  );
};

export default ImageStageProgress;
