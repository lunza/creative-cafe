import React from 'react';
import { Button, Checkbox, Switch, message } from 'antd';
import { PictureOutlined } from '@ant-design/icons';
import { QWEN_REFERENCE_LIMIT } from '../qwenReferenceSelection';

export interface QwenReferencePanelProps {
  useQwen: boolean;
  engineLabel: string;
  referenceCount: number;
  referenceEnabled: boolean;
  onReferenceEnabledChange: (enabled: boolean) => void;
  useAvatarAsReference: boolean;
  onUseAvatarAsReferenceChange: (checked: boolean) => void;
  useUploadedAssetsAsReference: boolean;
  onUseUploadedAssetsAsReferenceChange: (checked: boolean) => void;
  useThreeViewAsReference: boolean;
  onUseThreeViewAsReferenceChange: (checked: boolean) => void;
  useGeneralAsReference: boolean;
  onUseGeneralAsReferenceChange: (checked: boolean) => void;
  manualReferences: string[];
  onManualReferencesChange: React.Dispatch<React.SetStateAction<string[]>>;
}

/**
 * [2026-10-23] Qwen-Image 2.1 参考图面板（Spec: qwen-image-2-1-… 续）。
 *
 * 与 SDXL 的关键差异在这里可见：SDXL 的表情生成本质是「对角色卡图做 img2img 重绘」，
 * 没有参考图概念；Qwen 则可以**任意组合多张参考图**来锁定角色身份，
 * 因此需要让用户明确看到并控制「这次生成参考了哪些图」。
 * 该面板仅在 useQwen 为真时渲染，SDXL 界面完全不受影响。
 */
const QwenReferencePanel: React.FC<QwenReferencePanelProps> = ({
  useQwen,
  engineLabel,
  referenceCount,
  referenceEnabled,
  onReferenceEnabledChange,
  useAvatarAsReference,
  onUseAvatarAsReferenceChange,
  useUploadedAssetsAsReference,
  onUseUploadedAssetsAsReferenceChange,
  useThreeViewAsReference,
  onUseThreeViewAsReferenceChange,
  useGeneralAsReference,
  onUseGeneralAsReferenceChange,
  manualReferences,
  onManualReferencesChange,
}) => {
  if (!useQwen) return null;

  return (
    <div
      style={{
        marginTop: 12,
        padding: '10px 12px',
        borderRadius: 6,
        border: '1px solid rgba(139, 92, 246, 0.35)',
        background: 'rgba(139, 92, 246, 0.08)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ color: '#c4b5fd', fontSize: 12, fontWeight: 600 }}>
          角色参考图（原生参考，用于保持角色一致性）
        </div>
        <Switch
          size="small"
          checked={referenceEnabled}
          onChange={onReferenceEnabledChange}
          checkedChildren="启用"
          unCheckedChildren="关闭"
        />
      </div>

      <div style={{ color: 'var(--text-tertiary, #6b7280)', fontSize: 11, marginTop: 4 }}>
        {referenceEnabled
          ? `${engineLabel} 会把参考图编码进提示词条件来锁定角色外观，而不是像 SDXL 那样重绘原图。当前将使用 ${referenceCount}/${QWEN_REFERENCE_LIMIT} 张参考图（来源优先级：角色卡图片 → 立绘 → 三视图 → 一般图像 → 手动追加，超出 ${QWEN_REFERENCE_LIMIT} 张从尾部截断）。`
          : '已关闭参考图：本次仅用自然语言描述生成，角色外观可能与角色卡不完全一致。'}
      </div>
      {/* [2026-10-23] 成本提示：**生产参数**（1024×1024 / steps=32）串行实测——
          0 张 16.0s、1 张 35.2s、3 张 85.5s、5 张 145.5s，即约 +23 秒/张。
          参考图条件是**每步注入**的，所以成本随步数放大：
          早先写的 +6.5s/张 是 steps=6 的玩具配置数据，对生产不成立，已更正。 */}
      {referenceEnabled && referenceCount >= 2 && (
        <div style={{ color: '#fbbf24', fontSize: 11, marginTop: 2 }}>
          参考图越多越慢（32 步实测约 +23 秒/张，5 张约 2.5 分钟）：{referenceCount} 张预计{' '}
          {Math.round(16 + referenceCount * 23)} 秒左右。如无必要可关闭部分来源。
        </div>
      )}

      {referenceEnabled && (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
            <Checkbox
              checked={useAvatarAsReference}
              onChange={(e) => onUseAvatarAsReferenceChange(e.target.checked)}
            >
              <span style={{ fontSize: 12 }}>角色卡图片（推荐，最能锁定身份）</span>
            </Checkbox>
            <Checkbox
              checked={useUploadedAssetsAsReference}
              onChange={(e) => onUseUploadedAssetsAsReferenceChange(e.target.checked)}
            >
              <span style={{ fontSize: 12 }}>已上传的立绘素材（补充全身/服装信息）</span>
            </Checkbox>
            {/* [2026-10-23] 新增两类来源：用户要求参考图不应只有立绘 */}
            <Checkbox
              checked={useThreeViewAsReference}
              onChange={(e) => onUseThreeViewAsReferenceChange(e.target.checked)}
            >
              <span style={{ fontSize: 12 }}>
                已上传的三视图（正视/侧视/背视，按本次裸体状态自动取舍槽位）
              </span>
            </Checkbox>
            <Checkbox
              checked={useGeneralAsReference}
              onChange={(e) => onUseGeneralAsReferenceChange(e.target.checked)}
            >
              <span style={{ fontSize: 12 }}>已上传的一般图像（补充场景与造型）</span>
            </Checkbox>
          </div>

          {/* 手动参考图 */}
          <div style={{ marginTop: 8 }}>
            <Button
              size="small"
              icon={<PictureOutlined />}
              onClick={() => {
                const input = document.createElement('input');
                input.type = 'file';
                input.accept = 'image/*';
                input.multiple = true;
                input.onchange = async () => {
                  const files = Array.from(input.files || []);
                  const remain = 3 - manualReferences.length;
                  const picked = files.slice(0, Math.max(0, remain));
                  if (files.length > picked.length) {
                    message.warning(`最多再追加 ${Math.max(0, remain)} 张参考图`);
                  }
                  const urls: string[] = [];
                  for (const f of picked) {
                    const url = await new Promise<string>((resolve) => {
                      const reader = new FileReader();
                      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
                      reader.onerror = () => resolve('');
                      reader.readAsDataURL(f);
                    });
                    if (url) urls.push(url);
                  }
                  if (urls.length) onManualReferencesChange((prev) => [...prev, ...urls].slice(0, 3));
                };
                input.click();
              }}
              disabled={manualReferences.length >= 3}
            >
              追加参考图
            </Button>
            <span style={{ marginLeft: 8, color: 'var(--text-tertiary, #6b7280)', fontSize: 11 }}>
              已追加 {manualReferences.length}/3 张
            </span>
            {manualReferences.length > 0 && (
              <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                {manualReferences.map((url, idx) => (
                  <div key={idx} style={{ position: 'relative' }}>
                    <img
                      src={url}
                      alt={`参考图 ${idx + 1}`}
                      style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 4, border: '1px solid rgba(255,255,255,0.15)' }}
                    />
                    <Button
                      size="small"
                      type="text"
                      danger
                      style={{ position: 'absolute', top: -6, right: -6, minWidth: 18, width: 18, height: 18, padding: 0 }}
                      onClick={() => onManualReferencesChange((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      ×
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default QwenReferencePanel;
