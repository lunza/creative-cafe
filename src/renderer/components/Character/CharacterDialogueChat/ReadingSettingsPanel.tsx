/**
 * [2026-10-20] 对话模式「阅读外观」设置面板
 *
 * 背景：对话模式功能已完善，但日常使用中「读起来累」。根因是多方面的排印问题——
 *  中文字体栈缺失（浏览器兜底）、14px/1.6 紧排印、行宽过长、
 *  背景噪声压低正文对比度、旁白/对白/动作同质化。
 *
 * 本面板把上述排印参数交给用户按自己的屏幕与视力调节，
 * 数据源为 stores/readingSettingsStore.ts（持久化到 localStorage），
 * 渲染侧通过 ChatMessageArea 的 --chat-reading-* 变量生效，无需重载页面。
 *
 * 详情见 .trae/documents/对话模式阅读体验优化建议.md
 */
import React, { useMemo } from 'react';
import { Slider, Select, Switch, Segmented, Button, Input, Tooltip } from 'antd';
import { UndoOutlined } from '@ant-design/icons';
import {
  useReadingSettingsStore,
  DEFAULT_READING_SETTINGS,
  READING_FONT_PRESETS,
  READING_WIDTH_LABELS,
  READING_WIDTH_MAP,
  resolveReadingFontFamily,
  type ReadingFontPreset,
  type ReadingParagraphStyle,
  type ReadingSurfaceTheme,
  type ReadingWidth,
} from '../../../stores/readingSettingsStore';
// [2026-10-20] 对话配色（整片切换对话模式全部 UI 配色，与顶栏入口共用同一 store）
import ChatPaletteSwitcher from './ChatPaletteSwitcher';
import './ReadingSettingsPanel.css';

const SURFACE_THEME_OPTIONS: { value: ReadingSurfaceTheme; label: string }[] = [
  { value: 'follow', label: '跟随全局主题' },
  { value: 'paper', label: '纸感暖白' },
  { value: 'night', label: '夜间低亮' },
  { value: 'contrast', label: '高对比' },
];

const PANEL_BG: Record<ReadingSurfaceTheme, string> = {
  follow: 'var(--chat-bubble-assistant-bg, #ffffff)',
  paper: '#faf7f0',
  night: '#15181d',
  contrast: '#ffffff',
};

const PANEL_TEXT: Record<ReadingSurfaceTheme, string> = {
  follow: 'var(--chat-bubble-assistant-color, #1a1a2e)',
  paper: '#332e26',
  night: '#c9d1db',
  contrast: '#000000',
};

const ReadingSettingsPanel: React.FC = () => {
  const settings = useReadingSettingsStore((s) => s);
  const setSetting = useReadingSettingsStore((s) => s.set);
  const resetSettings = useReadingSettingsStore((s) => s.reset);

  const fontFamily = useMemo(() => resolveReadingFontFamily(settings), [settings]);
  const widthValue = READING_WIDTH_MAP[settings.readingWidth] || READING_WIDTH_MAP.standard;

  const dialogueColor = settings.dialogueHighlight ? 'var(--chat-dialogue-color, #B45309)' : 'inherit';
  const dialogueBg = settings.dialogueHighlight ? 'var(--chat-dialogue-bg, rgba(217, 119, 6, 0.1))' : 'transparent';
  const actionColor = settings.actionHighlight ? 'var(--chat-action-color, #6d28d9)' : 'inherit';
  const actionBg = settings.actionHighlight ? 'var(--chat-action-bg, rgba(124, 58, 237, 0.07))' : 'transparent';

  return (
    <div className="reading-panel">
      <div className="reading-panel-desc">
        调整正文字体、字号、行距与行宽。以下设置仅作用于对话模式的角色回复，实时生效并自动保存。
      </div>

      {/* 实时预览：直接复用设置值，关闭面板前即可判断效果 */}
      <div className="reading-preview" style={{ background: PANEL_BG[settings.surfaceTheme] }}>
        <div className="reading-preview-label">预览</div>
        <div
          className="reading-preview-body"
          style={{
            color: PANEL_TEXT[settings.surfaceTheme],
            fontFamily,
            fontSize: `${settings.fontSize}px`,
            lineHeight: settings.lineHeight,
            letterSpacing: `${settings.letterSpacing}em`,
            maxWidth: widthValue === '100%' ? '100%' : widthValue,
          }}
        >
          <p
            style={{
              margin: `0 0 ${settings.paragraphStyle === 'spaced' ? '0.85em' : '0.3em'}`,
              textIndent: settings.paragraphStyle === 'indent' ? '2em' : 0,
              fontWeight: 600,
            }}
          >
            窗外雨声渐密，他把手中的书合上，抬眼看向推门而入的人。
          </p>
          <p
            style={{
              margin: `0 0 ${settings.paragraphStyle === 'spaced' ? '0.85em' : '0.3em'}`,
              textIndent: settings.paragraphStyle === 'indent' ? '2em' : 0,
            }}
          >
            <span
              style={{
                color: dialogueColor,
                background: dialogueBg,
                padding: settings.dialogueHighlight ? '0 4px' : 0,
                borderRadius: '0 4px 4px 0',
                boxShadow: settings.dialogueHighlight
                  ? 'inset 3px 0 0 0 var(--chat-dialogue-color, #B45309)'
                  : 'none',
              }}
            >
              「你来得比约定的早。」
            </span>
            <span
              style={{
                color: actionColor,
                background: actionBg,
                padding: settings.actionHighlight ? '0 4px' : 0,
                marginLeft: '0.25em',
                borderRadius: '4px',
                fontStyle: 'italic',
              }}
            >
              （指尖在书脊上轻轻敲了两下）
            </span>
          </p>
        </div>
      </div>

      {/* ---- 对话配色（整片切换，含顶栏/气泡/输入框/配置侧栏） ---- */}
      <div className="reading-group-title">对话配色</div>
      <div className="reading-item">
        <div className="reading-item-label">
          配色预设
          <span className="reading-item-hint">统一切换对话模式下全部界面配色，不影响对话之外</span>
        </div>
      </div>
      <ChatPaletteSwitcher variant="inline" />

      {/* ---- 字体与字号 ---- */}
      <div className="reading-group-title">字体</div>

      <div className="reading-item">
        <div className="reading-item-label">字体预设</div>
        <Select
          size="small"
          className="reading-control"
          value={settings.fontPreset}
          onChange={(v: ReadingFontPreset) => setSetting('fontPreset', v)}
          options={READING_FONT_PRESETS.map((p) => ({ value: p.value, label: p.label }))}
        />
      </div>

      {settings.fontPreset === 'custom' && (
        <div className="reading-item">
          <div className="reading-item-label">
            <Tooltip title="按 CSS font-family 语法填写，例如 'LXGW WenKai', 'Source Han Serif SC', serif">
              <span>自定义字体族</span>
            </Tooltip>
          </div>
          <Input
            size="small"
            className="reading-control"
            placeholder="'LXGW WenKai', serif"
            value={settings.customFontFamily}
            onChange={(e) => setSetting('customFontFamily', e.target.value)}
          />
        </div>
      )}

      <div className="reading-item">
        <div className="reading-item-label">
          正文字号 <span className="reading-item-value">{settings.fontSize}px</span>
        </div>
        <Slider
          className="reading-slider"
          min={13}
          max={20}
          step={1}
          value={settings.fontSize}
          onChange={(v: number) => setSetting('fontSize', v)}
          marks={{ 13: '13', 16: '16', 20: '20' }}
        />
      </div>

      <div className="reading-group-title">排版</div>

      <div className="reading-item">
        <div className="reading-item-label">
          行距 <span className="reading-item-value">{settings.lineHeight.toFixed(2)}</span>
        </div>
        <Slider
          className="reading-slider"
          min={1.5}
          max={2.2}
          step={0.05}
          value={settings.lineHeight}
          onChange={(v: number) => setSetting('lineHeight', v)}
          marks={{ 1.5: '紧', 1.85: '舒适', 2.2: '松' }}
        />
      </div>

      <div className="reading-item">
        <div className="reading-item-label">
          字距 <span className="reading-item-value">{settings.letterSpacing.toFixed(3)}em</span>
        </div>
        <Slider
          className="reading-slider"
          min={0}
          max={0.05}
          step={0.005}
          value={settings.letterSpacing}
          onChange={(v: number) => setSetting('letterSpacing', v)}
        />
      </div>

      <div className="reading-item">
        <div className="reading-item-label">行宽</div>
        <Select
          size="small"
          className="reading-control"
          value={settings.readingWidth}
          onChange={(v: ReadingWidth) => setSetting('readingWidth', v)}
          options={(Object.keys(READING_WIDTH_LABELS) as ReadingWidth[]).map((k) => ({
            value: k,
            label: READING_WIDTH_LABELS[k],
          }))}
        />
      </div>

      <div className="reading-item">
        <div className="reading-item-label">段落样式</div>
        <Segmented
          size="small"
          className="reading-control"
          value={settings.paragraphStyle}
          onChange={(v) => setSetting('paragraphStyle', v as ReadingParagraphStyle)}
          options={[
            { value: 'spaced', label: '段间留白' },
            { value: 'indent', label: '首行缩进' },
          ]}
        />
      </div>

      <div className="reading-group-title">语义高亮</div>

      <div className="reading-item is-inline">
        <div className="reading-item-label">
          对白高亮
          <span className="reading-item-hint">「」"" 内容加底色与侧边条</span>
        </div>
        <Switch
          size="small"
          checked={settings.dialogueHighlight}
          onChange={(v) => setSetting('dialogueHighlight', v)}
        />
      </div>

      <div className="reading-item is-inline">
        <div className="reading-item-label">
          动作描写高亮
          <span className="reading-item-hint">（）与 *…* 内容加淡底</span>
        </div>
        <Switch
          size="small"
          checked={settings.actionHighlight}
          onChange={(v) => setSetting('actionHighlight', v)}
        />
      </div>

      <div className="reading-group-title">阅读环境</div>

      <div className="reading-item">
        <div className="reading-item-label">阅读主题</div>
        <Select
          size="small"
          className="reading-control"
          value={settings.surfaceTheme}
          onChange={(v: ReadingSurfaceTheme) => setSetting('surfaceTheme', v)}
          options={SURFACE_THEME_OPTIONS}
        />
      </div>

      <div className="reading-item is-inline">
        <div className="reading-item-label">
          背景降噪
          <span className="reading-item-hint">移除点阵网格与模糊光斑，气泡改实色底</span>
        </div>
        <Switch size="small" checked={settings.reduceNoise} onChange={(v) => setSetting('reduceNoise', v)} />
      </div>

      <div className="reading-item is-inline">
        <div className="reading-item-label">
          沉浸阅读
          <span className="reading-item-hint">隐藏头像、立绘、序号徽章与思考折叠块</span>
        </div>
        <Switch size="small" checked={settings.immersive} onChange={(v) => setSetting('immersive', v)} />
      </div>

      <div className="reading-panel-actions">
        <Button size="small" icon={<UndoOutlined />} onClick={resetSettings} block>
          恢复推荐默认（{DEFAULT_READING_SETTINGS.fontSize}px / 行高{' '}
          {DEFAULT_READING_SETTINGS.lineHeight}）
        </Button>
      </div>
    </div>
  );
};

export default ReadingSettingsPanel;
