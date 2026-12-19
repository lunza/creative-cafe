import React from 'react';
import { Alert, Button, Input, InputNumber, Select, Slider, Switch, Tooltip, Upload } from 'antd';
import { ThunderboltOutlined, ExperimentOutlined, PictureOutlined } from '@ant-design/icons';
import ParamsOverview, { type ParamsOverviewProps } from './ParamsOverview';
import { CONSISTENCY_PRESET_OPTIONS, CONSISTENCY_BUILTIN_MODEL_LIST } from './assetGenerateModel';
import type { AssetGenerateModalProps, SdStatus, SingleStage } from './assetGenerateModel';

export interface ParamsColumnProps {
  mode: AssetGenerateModalProps['mode'];
  singleEmotionLabel: string;
  threeViewSlotLabel: string;
  useQwen: boolean;
  engineLabel: string;
  consistencyEnabled: boolean;
  setConsistencyEnabled: (enabled: boolean) => void;
  consistencyRefSource: 'avatar' | 'last-generated' | 'manual';
  setConsistencyRefSource: (source: 'avatar' | 'last-generated' | 'manual') => void;
  consistencyPresetId: string;
  setConsistencyPresetId: (presetId: string) => void;
  consistencyWeight: number;
  setConsistencyWeight: (weight: number) => void;
  consistencyManualRef: string;
  setConsistencyManualRef: (ref: string) => void;
  seed: number;
  setSeed: (seed: number) => void;
  currentSentSeed: number | undefined;
  sdConditioning: { sdxlIpAdapterModels: string[]; fallbackReason?: string; missingSdxlModels: string[] } | null;
  singleStage: SingleStage;
  positivePrompt: string;
  setPositivePrompt: (value: string) => void;
  negativePrompt: string;
  setNegativePrompt: (value: string) => void;
  qwenExtraDescription: string;
  setQwenExtraDescription: (value: string) => void;
  onResetSeed: () => void;
  sdStatus: SdStatus;
  initializing: boolean;
  onSingleGenerate: () => void;
  onMinimalGenerate: () => void;
  overviewProps: ParamsOverviewProps;
}

/**
 * 单次模式参数面板（左栏内容）
 * 包含 Alert + 参数概览 + 正/负面提示词 + 生成按钮
 * 由 Modal body 的左栏容器包裹（与 HeaderBar / TraitsPanel / SizeSelector 等并列）
 */
const ParamsColumn: React.FC<ParamsColumnProps> = ({
  mode,
  singleEmotionLabel,
  threeViewSlotLabel,
  useQwen,
  engineLabel,
  consistencyEnabled,
  setConsistencyEnabled,
  consistencyRefSource,
  setConsistencyRefSource,
  consistencyPresetId,
  setConsistencyPresetId,
  consistencyWeight,
  setConsistencyWeight,
  consistencyManualRef,
  setConsistencyManualRef,
  seed,
  setSeed,
  currentSentSeed,
  sdConditioning,
  singleStage,
  positivePrompt,
  setPositivePrompt,
  negativePrompt,
  setNegativePrompt,
  qwenExtraDescription,
  setQwenExtraDescription,
  onResetSeed,
  sdStatus,
  initializing,
  onSingleGenerate,
  onMinimalGenerate,
  overviewProps,
}) => {
  const idleTitle =
    mode === 'single-expression'
      ? `生成「${singleEmotionLabel}」表情`
      : mode === 'illustration'
      ? '生成角色立绘'
      : mode === 'general'
      ? '生成一般图像'
      : `生成${threeViewSlotLabel}三视图`;

  /**
   * [2026-10-30] SDXL 且角色一致性开启时，把「不使用图像参考」改写为正向表述
   * （Spec: implement-sdxl-character-consistency-pipeline / Task 5）。Qwen 文案保持原样。
   */
  const referenceHint = !useQwen && consistencyEnabled
    ? '参考图将作为 IP-Adapter 条件注入以锁定角色身份'
    : '不使用图像参考';

  const idleDesc =
    mode === 'single-expression'
      ? useQwen
        ? `点击「生成」按钮，将用一段描述神态与构图的自然语言描述，由 ${engineLabel} 文生图生成该情绪表情。`
        : '点击「生成」按钮，将通过 SD img2img 基于角色卡基底图片生成该情绪表情。'
      : mode === 'illustration'
  ? useQwen
    ? `点击「生成」按钮，将以「全身立绘」的自然语言描述交给 ${engineLabel} 文生图生成角色立绘（不再使用视角镜头标签）。`
    : `点击「生成」按钮，将通过 SD 文生图（提示词 + 角色 LoRA）生成角色立绘（{camera} 默认 full body，可在上方视角镜头下拉调整），${referenceHint}。`
      : mode === 'general'
      ? useQwen
        ? `点击「生成」按钮，将以一段场景插画描述交给 ${engineLabel} 文生图生成一般图像。`
        : `点击「生成」按钮，将通过 SD 文生图（提示词 + 角色 LoRA）生成一般场景图像，${referenceHint}。`
      : useQwen
        ? `点击「生成」按钮，将以「${threeViewSlotLabel}单角色设定图」的自然语言描述交给 ${engineLabel} 生成（视角直接写进描述，不使用 view 标签）。`
        : `点击「生成」按钮，将通过 SD 文生图（提示词 + 角色 LoRA）生成${threeViewSlotLabel}三视图（solo 单角色 + white background），${referenceHint}。`;

  // [2026-10-24] 分析 / 融合阶段（4 步管线前两步，同一次 IPC 内完成）同样视为忙碌：按钮禁用、提示词不可编辑
  const isGenerating = singleStage === 'generating' || singleStage === 'analyzing';

  return (
    <>
      <Alert type="info" showIcon message={idleTitle} description={idleDesc} />

      {/* 参数概览 */}
      <ParamsOverview {...overviewProps} />

      {/* [2026-10-30] 角色一致性卡片（仅 SDXL 非 Qwen 路径）
          Spec: implement-sdxl-character-consistency-pipeline / Task 5
          参考图经 IP-Adapter Plus（CLIP 图像嵌入）注入；不使用 InsightFace 系人脸检测。 */}
      {!useQwen && (
        <div
          style={{
            padding: 12,
            background: 'rgba(99,102,241,0.08)',
            border: '1px solid rgba(99,102,241,0.2)',
            borderRadius: 8,
            marginBottom: 16,
            fontSize: 12,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 8,
            }}
          >
            <span style={{ fontWeight: 600, color: 'var(--text-primary, #e2e8f0)' }}>
              角色一致性（SDXL）
            </span>
            <Switch
              size="small"
              checked={consistencyEnabled}
              onChange={(v) => setConsistencyEnabled(v)}
              disabled={isGenerating}
            />
          </div>

          <div style={{ color: 'var(--text-secondary, #94a3b8)', marginBottom: 4 }}>
            参考图来源
          </div>
          <Select
            size="small"
            value={consistencyRefSource}
            onChange={(v) => setConsistencyRefSource(v)}
            disabled={isGenerating || !consistencyEnabled}
            style={{ width: '100%', marginBottom: 8 }}
            options={[
              { label: '角色卡图片', value: 'avatar' },
              { label: '上次生成图', value: 'last-generated' },
              { label: '手动上传', value: 'manual' },
            ]}
          />

          <div style={{ color: 'var(--text-secondary, #94a3b8)', marginBottom: 4 }}>
            场景预设
          </div>
          <Select
            size="small"
            value={consistencyPresetId}
            onChange={(v) => setConsistencyPresetId(v)}
            disabled={isGenerating || !consistencyEnabled}
            style={{ width: '100%', marginBottom: 8 }}
            options={CONSISTENCY_PRESET_OPTIONS}
          />

          <div style={{ color: 'var(--text-secondary, #94a3b8)', marginBottom: 4 }}>
            IP-Adapter 权重：{consistencyWeight.toFixed(2)}
          </div>
          <Slider
            min={0.3}
            max={1.0}
            step={0.05}
            value={consistencyWeight}
            onChange={(v) => setConsistencyWeight(v)}
            disabled={isGenerating || !consistencyEnabled}
            style={{ margin: '0 0 8px' }}
          />

          {/* 手动来源：上传参考图（读成 data URI 存入 consistencyManualRef） */}
          {consistencyRefSource === 'manual' && (
            <div style={{ marginBottom: 8 }}>
              <Upload
                accept="image/*"
                showUploadList={false}
                beforeUpload={(file) => {
                  const reader = new FileReader();
                  reader.onload = () => {
                    if (typeof reader.result === 'string') {
                      setConsistencyManualRef(reader.result);
                    }
                  };
                  reader.readAsDataURL(file as File);
                  // 阻止 antd 自动上传：本地只保存 data URI
                  return false;
                }}
              >
                <Button
                  size="small"
                  icon={<PictureOutlined />}
                  disabled={isGenerating || !consistencyEnabled}
                >
                  上传参考图
                </Button>
              </Upload>
              {consistencyManualRef && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
                  <img
                    src={consistencyManualRef}
                    alt="一致性参考图"
                    style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 6 }}
                  />
                  <Button
                    size="small"
                    onClick={() => setConsistencyManualRef('')}
                    disabled={isGenerating}
                  >
                    清除
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* 固定 Seed（-1 = 随机）：固定 seed 稳定画风，姿势仍需参考图 / ControlNet 复用 */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <span style={{ color: 'var(--text-secondary, #94a3b8)' }}>固定 Seed</span>
            <Switch
              size="small"
              checked={seed !== -1}
              disabled={isGenerating}
              onChange={(checked) =>
                setSeed(
                  checked
                    ? seed > 0
                      ? seed
                      : typeof currentSentSeed === 'number'
                        ? currentSentSeed
                        : 20261030
                    : -1,
                )
              }
            />
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-tertiary, #6b7280)', marginBottom: 8 }}>
            固定 seed 可稳定画风，但姿势需配合参考图/ControlNet 才能复用
          </div>

          {/* 降级提示：本机缺 SDXL 版 IP-Adapter 模型（不阻断生成） */}
          {consistencyEnabled &&
            sdConditioning &&
            sdConditioning.sdxlIpAdapterModels.length === 0 && (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 0 }}
                message="未检测到 SDXL 版 IP-Adapter 模型，已降级为固定 seed + 特征 tag"
                description={
                  <div style={{ fontSize: 11 }}>
                    {sdConditioning.fallbackReason && (
                      <div>降级原因：{sdConditioning.fallbackReason}</div>
                    )}
                    <div>
                      缺失模型：
                      {(sdConditioning.missingSdxlModels.length > 0
                        ? sdConditioning.missingSdxlModels
                        : CONSISTENCY_BUILTIN_MODEL_LIST
                      ).join('、')}
                    </div>
                    <div>
                      生成仍可正常进行；模型放置到 Forge 的 models/ipadapter 与 models/ControlNet
                      后重启 Forge。
                    </div>
                  </div>
                }
              />
            )}
        </div>
      )}

      {/* 正面提示词（可编辑，生成中 disabled） */}
      <div>
        <div
          style={{
            color: 'var(--text-secondary, #94a3b8)',
            fontSize: 12,
            marginBottom: 6,
          }}
        >
          {/* [2026-10-23] Qwen 自然语言形态：标题与说明都改为「画面描述」语义（AC-4） */}
          {useQwen ? '画面描述（自然语言，可自由修改）：' : '正面提示词（可编辑）：'}
        </div>
        <Input.TextArea
          value={positivePrompt}
          onChange={(e) => setPositivePrompt(e.target.value)}
          autoSize={{ minRows: useQwen ? 5 : 3, maxRows: useQwen ? 10 : 6 }}
          disabled={isGenerating}
          placeholder={useQwen ? '用完整的句子描述你想要的画面…' : undefined}
          style={{
            background: 'rgba(15, 15, 26, 0.6)',
            color: 'var(--text-primary, #e2e8f0)',
            borderColor: 'rgba(255, 255, 255, 0.1)',
            lineHeight: useQwen ? 1.7 : undefined,
          }}
        />
        {useQwen && (
          <div
            style={{
              marginTop: 4,
              fontSize: 11,
              color: 'var(--text-tertiary, #6b7280)',
            }}
          >
            这段描述由角色特征、情绪与画面类型自动组织成完整句子后直接提交给 {engineLabel}，
            不需要写成 tag。
          </div>
        )}
      </div>

      {/* [2026-10-23] 画面补充描述（仅 Qwen 自然语言形态）
          与上面的「画面描述」以句子的方式合并：上面是自动生成的主体描述，这里是用户追加的自由描述。 */}
      {useQwen && (
        <div>
          <div
            style={{
              color: 'var(--text-secondary, #94a3b8)',
              fontSize: 12,
              marginBottom: 6,
            }}
          >
            画面补充描述（可选，会追加到画面描述之后）：
          </div>
          <Input.TextArea
            value={qwenExtraDescription}
            onChange={(e) => setQwenExtraDescription(e.target.value)}
            autoSize={{ minRows: 2, maxRows: 4 }}
            disabled={isGenerating}
            placeholder="例如：她站在雨夜的街口，霓虹灯把湿地面映成红色，镜头是低角度仰拍。"
            style={{
              background: 'rgba(15, 15, 26, 0.6)',
              color: 'var(--text-primary, #e2e8f0)',
              borderColor: 'rgba(139, 92, 246, 0.25)',
            }}
          />
        </div>
      )}

      {/* 负面提示词（可编辑，生成中 disabled） */}
      <div>
        <div
          style={{
            color: 'var(--text-secondary, #94a3b8)',
            fontSize: 12,
            marginBottom: 6,
          }}
        >
          {/* [2026-10-23] Qwen 下负面内容同样是自然语言否定句，不是 tag 串（AC-4 / NFR-3） */}
          {useQwen ? '不要出现的画面内容（自然语言否定句）：' : '负面提示词（可编辑）：'}
        </div>
        <Input.TextArea
          value={negativePrompt}
          onChange={(e) => setNegativePrompt(e.target.value)}
          autoSize={{ minRows: 2, maxRows: 4 }}
          disabled={isGenerating}
          style={{
            background: 'rgba(15, 15, 26, 0.6)',
            color: 'var(--text-primary, #e2e8f0)',
            borderColor: 'rgba(255, 255, 255, 0.1)',
          }}
        />
      </div>

      {/* [2026-10-24] Seed 输入（-1 = 随机）：固定 seed 可稳定画风，挑到满意值后可保存 */}
      <div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 6,
          }}
        >
          <span
            style={{
              color: 'var(--text-secondary, #94a3b8)',
              fontSize: 12,
            }}
          >
            Seed（-1 = 随机）：
          </span>
          <Button
            size="small"
            onClick={onResetSeed}
            disabled={isGenerating}
            title="恢复随机（-1）并写入本角色卡设置"
          >
            恢复随机
          </Button>
        </div>
        <InputNumber
          value={seed}
          onChange={(v) => setSeed(typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : -1)}
          disabled={isGenerating}
          min={-1}
          precision={0}
          style={{ width: '100%' }}
          placeholder="-1 表示每次随机"
        />
      </div>

      <div style={{ display: 'flex', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Button
          type="primary"
          size="large"
          icon={<ThunderboltOutlined />}
          onClick={onSingleGenerate}
          disabled={sdStatus !== 'available' || isGenerating}
          loading={isGenerating || initializing}
          style={{
            background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
            borderColor: 'transparent',
          }}
        >
          {isGenerating ? '生成中...' : '生成'}
        </Button>
        {/* [2026-10-24] 极简生成：只发一句「将图中角色替换为…」+ 参考图，用于对照四步管线的效果 */}
        {useQwen && (
          <Tooltip title="极简对照：只发一句「参考图中角色 → 重新绘制…」+ 单张参考图；不注入角色特征/性格/画风锁，不跑 AI 分析融合，也不发负面提示词（Qwen 参考图模式下负面词无效）">
            <Button
              size="large"
              icon={<ExperimentOutlined />}
              onClick={onMinimalGenerate}
              disabled={sdStatus !== 'available' || isGenerating}
            >
              极简生成
            </Button>
          </Tooltip>
        )}
      </div>
    </>
  );
};

export default ParamsColumn;
