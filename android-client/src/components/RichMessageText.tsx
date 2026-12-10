/**
 * 语义化正文渲染（Spec: refactor-mobile-bedside-chat-ux / Task 2）
 * [2026-10-22] 新增：按块（段落/标题/列表/引用/代码/分隔线）+ 行内片段渲染消息正文。
 *
 * 约束：
 * - 所有排印参数来自 readingStore（字号/行距/段距/字体），禁止在渲染处内联覆盖；
 * - 解析为纯函数结果，消息内容不变时不重复解析（React.memo + useMemo）；
 * - 代码块与行内代码不参与二次解析；
 * - RN 的 Text 只能嵌套 Text，因此块级容器统一用 View，文本样式由 baseText 下发。
 */

import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View, type TextStyle } from 'react-native';
import type { ReadingPalette } from '../readingTheme';
import {
  lineHeightOf,
  paragraphGapOf,
  READING_FONT_FAMILY,
  type ReadingSettings,
} from '../readingSettings';
import {
  parseMessageMarkup,
  type InlineSegment,
  type MessageBlock,
} from '../utils/messageMarkup';

interface Props {
  content: string;
  settings: ReadingSettings;
  palette: ReadingPalette;
  /** 正文主色（用户气泡需要传白字） */
  color: string;
  selectable?: boolean;
}

export const RichMessageText = React.memo(function RichMessageText({
  content,
  settings,
  palette,
  color,
  selectable = false,
}: Props) {
  const blocks = useMemo(() => parseMessageMarkup(content), [content]);

  const fontSize = settings.fontSize;
  const lineHeight = lineHeightOf(settings);
  const gap = paragraphGapOf(settings);
  const fontFamily = READING_FONT_FAMILY[settings.font];

  const dialogueColor = settings.highlightDialogue ? palette.dialogue : color;
  const actionColor = settings.highlightAction ? palette.action : color;

  const baseText: TextStyle = {
    fontSize,
    lineHeight,
    color,
    fontFamily,
    flexShrink: 1,
    minWidth: 0,
  };

  const renderInline = (segments: InlineSegment[], keyPrefix: string) =>
    segments.map((seg, i) => {
      const key = `${keyPrefix}-${i}`;
      switch (seg.kind) {
        case 'dialogue':
          return (
            <Text key={key} style={{ color: dialogueColor }}>
              {seg.text}
            </Text>
          );
        case 'action':
          return (
            <Text
              key={key}
              style={{
                color: actionColor,
                fontStyle: settings.highlightAction ? 'italic' : 'normal',
              }}
            >
              {seg.text}
            </Text>
          );
        case 'bold':
          return (
            <Text key={key} style={{ fontWeight: '700' }}>
              {seg.text}
            </Text>
          );
        case 'code':
          return (
            <Text
              key={key}
              style={{
                fontFamily: 'monospace',
                backgroundColor: palette.surface,
                color: palette.text,
              }}
            >
              {seg.text}
            </Text>
          );
        default:
          return <Text key={key}>{seg.text}</Text>;
      }
    });

  const renderBlock = (block: MessageBlock, index: number, isLast: boolean) => {
    const key = `block-${index}`;
    const margin = isLast ? 0 : gap;
    switch (block.type) {
      case 'paragraph':
        return (
          <Text
            key={key}
            style={[baseText, { marginBottom: margin }]}
            selectable={selectable}
            textBreakStrategy="highQuality"
          >
            {renderInline(block.segments, key)}
          </Text>
        );
      case 'heading':
        return (
          <Text
            key={key}
            style={[
              baseText,
              {
                marginBottom: margin,
                fontWeight: '700',
                fontSize: Math.min(22, fontSize + (4 - Math.min(block.level, 4))),
              },
            ]}
            selectable={selectable}
            textBreakStrategy="highQuality"
          >
            {renderInline(block.segments, key)}
          </Text>
        );
      case 'list':
        return (
          <View key={key} style={{ marginBottom: margin }}>
            {block.items.map((item, i) => (
              <View key={`${key}-i-${i}`} style={styles.listRow}>
                <Text style={[baseText, { width: 22, color: palette.textSecondary }]}>
                  {block.ordered ? `${i + 1}.` : '•'}
                </Text>
                <Text
                  style={[baseText, styles.listText]}
                  selectable={selectable}
                  textBreakStrategy="highQuality"
                >
                  {renderInline(item, `${key}-i-${i}`)}
                </Text>
              </View>
            ))}
          </View>
        );
      case 'quote':
        return (
          <View
            key={key}
            style={{
              marginBottom: margin,
              borderLeftWidth: 3,
              borderLeftColor: palette.divider,
              paddingLeft: 10,
            }}
          >
            <Text
              style={[baseText, { color: palette.textSecondary }]}
              selectable={selectable}
              textBreakStrategy="highQuality"
            >
              {renderInline(block.segments, key)}
            </Text>
          </View>
        );
      case 'code':
        return (
          <View
            key={key}
            style={{
              marginBottom: margin,
              backgroundColor: palette.surface,
              borderRadius: 8,
              padding: 10,
            }}
          >
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <Text
                style={{
                  fontFamily: 'monospace',
                  fontSize: Math.max(12, fontSize - 2),
                  lineHeight: Math.max(16, lineHeight - 4),
                  color: palette.text,
                }}
                selectable
              >
                {block.text}
              </Text>
            </ScrollView>
          </View>
        );
      case 'divider':
        return (
          <View
            key={key}
            style={{ height: 1, backgroundColor: palette.divider, marginBottom: margin }}
          />
        );
      default:
        return null;
    }
  };

  if (blocks.length === 0) {
    return (
      <Text style={baseText} textBreakStrategy="highQuality" selectable={selectable}>
        {content}
      </Text>
    );
  }

  return (
    <View style={styles.root}>
      {blocks.map((block, i) => renderBlock(block, i, i === blocks.length - 1))}
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flexShrink: 1, minWidth: 0 },
  listRow: { flexDirection: 'row', alignItems: 'flex-start' },
  listText: { flex: 1, minWidth: 0 },
});
