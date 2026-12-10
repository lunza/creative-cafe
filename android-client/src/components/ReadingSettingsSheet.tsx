/**
 * 阅读外观弹层（Spec: refactor-mobile-bedside-chat-ux / Task 3）
 * [2026-10-22] 新增：字号 / 行距 / 段距 / 行宽 / 字体 / 阅读主题 / 调暗 / 语义高亮 + 实时预览。
 *
 * 交互约束（躺床单手）：所有控件触控高度 ≥48dp；弹层底部圆角 + 安全区留白；
 * 任一改动立即写入 readingStore（即时作用于已渲染消息并持久化）。
 */

import React, { useMemo } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import {
  Button,
  Divider,
  Icon,
  Modal,
  Portal,
  SegmentedButtons,
  Switch,
  Text,
} from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppStore } from '../store';
import { themeOf, type Palette } from '../theme';
import { useReadingStore } from '../readingStore';
import { readingPaletteOf, type ReadingPalette } from '../readingTheme';
import {
  DIM_MAX,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  LINE_HEIGHT_MAX,
  LINE_HEIGHT_MIN,
  type ReadingSettings,
} from '../readingSettings';
import { RichMessageText } from './RichMessageText';

interface Props {
  visible: boolean;
  onDismiss: () => void;
}

const PREVIEW_TEXT = [
  '*她抬眼看向你，指尖还停在杯沿上。*',
  '',
  '「你回来得正好。」',
  '',
  '- 热牛奶',
  '- 半块蜂蜜蛋糕',
].join('\n');

/** 步进器：− 数值 + ，按钮 48dp，长按不重复（够用即可） */
function Stepper({
  label,
  value,
  onChange,
  min,
  max,
  step,
  format,
  palette,
  styles,
}: {
  label: string;
  value: number;
  onChange: (next: number) => void;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  palette: Palette;
  styles: ReturnType<typeof createStyles>;
}) {
  const dec = () => onChange(Math.max(min, Math.round((value - step) * 100) / 100));
  const inc = () => onChange(Math.min(max, Math.round((value + step) * 100) / 100));
  return (
    <View style={styles.stepperRow}>
      <Text style={styles.rowLabel}>{label}</Text>
      <View style={styles.stepper}>
        <Pressable
          style={[styles.stepBtn, value <= min && styles.stepBtnDisabled]}
          onPress={dec}
          disabled={value <= min}
          android_ripple={{ color: palette.surfaceVariant, borderless: true }}
        >
          <Icon source="minus" size={20} color={palette.onSurface} />
        </Pressable>
        <Text style={styles.stepValue}>{format(value)}</Text>
        <Pressable
          style={[styles.stepBtn, value >= max && styles.stepBtnDisabled]}
          onPress={inc}
          disabled={value >= max}
          android_ripple={{ color: palette.surfaceVariant, borderless: true }}
        >
          <Icon source="plus" size={20} color={palette.onSurface} />
        </Pressable>
      </View>
    </View>
  );
}

export function ReadingSettingsSheet({ visible, onDismiss }: Props) {
  const insets = useSafeAreaInsets();
  const themeMode = useAppStore(s => s.themeMode);
  const { palette } = themeOf(themeMode);
  const styles = useMemo(() => createStyles(palette), [palette]);

  const settings = useReadingStore(s => s.settings);
  const update = useReadingStore(s => s.update);
  const reset = useReadingStore(s => s.reset);

  const previewPalette: ReadingPalette = useMemo(
    () => readingPaletteOf(settings.theme, palette),
    [settings.theme, palette],
  );

  const patch = (p: Partial<ReadingSettings>) => update(p);

  return (
    <Portal>
      <Modal
        visible={visible}
        onDismiss={onDismiss}
        contentContainerStyle={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) }]}
      >
        <View style={styles.header}>
          <Text variant="titleLarge" style={styles.title}>
            阅读外观
          </Text>
          <Button mode="text" compact onPress={onDismiss} labelStyle={styles.closeLabel}>
            关闭
          </Button>
        </View>

        <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
          <Stepper
            label="字号"
            value={settings.fontSize}
            onChange={v => patch({ fontSize: v })}
            min={FONT_SIZE_MIN}
            max={FONT_SIZE_MAX}
            step={1}
            format={v => `${Math.round(v)}`}
            palette={palette}
            styles={styles}
          />

          <Stepper
            label="行距"
            value={settings.lineHeight}
            onChange={v => patch({ lineHeight: v })}
            min={LINE_HEIGHT_MIN}
            max={LINE_HEIGHT_MAX}
            step={0.05}
            format={v => v.toFixed(2)}
            palette={palette}
            styles={styles}
          />

          <Stepper
            label="调暗"
            value={settings.dim}
            onChange={v => patch({ dim: v })}
            min={0}
            max={DIM_MAX}
            step={5}
            format={v => `${Math.round(v)}%`}
            palette={palette}
            styles={styles}
          />

          <Divider style={styles.divider} />

          <Text style={styles.sectionTitle}>段距</Text>
          <SegmentedButtons
            value={settings.paragraphSpacing}
            onValueChange={v => patch({ paragraphSpacing: v as ReadingSettings['paragraphSpacing'] })}
            buttons={[
              { value: 'compact', label: '紧凑' },
              { value: 'normal', label: '标准' },
              { value: 'relaxed', label: '宽松' },
            ]}
            density="small"
            style={styles.segmented}
          />

          <Text style={styles.sectionTitle}>行宽</Text>
          <SegmentedButtons
            value={settings.width}
            onValueChange={v => patch({ width: v as ReadingSettings['width'] })}
            buttons={[
              { value: 'comfortable', label: '舒适' },
              { value: 'full', label: '全宽' },
            ]}
            density="small"
            style={styles.segmented}
          />

          <Text style={styles.sectionTitle}>字体</Text>
          <SegmentedButtons
            value={settings.font}
            onValueChange={v => patch({ font: v as ReadingSettings['font'] })}
            buttons={[
              { value: 'sans', label: '系统' },
              { value: 'serif', label: '衬线' },
            ]}
            density="small"
            style={styles.segmented}
          />

          <Text style={styles.sectionTitle}>阅读主题</Text>
          <SegmentedButtons
            value={settings.theme}
            onValueChange={v => patch({ theme: v as ReadingSettings['theme'] })}
            buttons={[
              { value: 'follow', label: '跟随' },
              { value: 'paper', label: '暖纸' },
              { value: 'night', label: '夜间纯黑' },
            ]}
            density="small"
            style={styles.segmented}
          />

          <Divider style={styles.divider} />

          <Pressable
            style={styles.switchRow}
            onPress={() => patch({ highlightDialogue: !settings.highlightDialogue })}
          >
            <View style={styles.switchTextWrap}>
              <Text style={styles.rowLabel}>对白高亮</Text>
              <Text style={styles.rowHint}>「…」与“…”使用强调色</Text>
            </View>
            <Switch
              value={settings.highlightDialogue}
              onValueChange={v => patch({ highlightDialogue: v })}
            />
          </Pressable>

          <Pressable
            style={styles.switchRow}
            onPress={() => patch({ highlightAction: !settings.highlightAction })}
          >
            <View style={styles.switchTextWrap}>
              <Text style={styles.rowLabel}>动作高亮</Text>
              <Text style={styles.rowHint}>（…）与 *…* 使用弱化斜体</Text>
            </View>
            <Switch
              value={settings.highlightAction}
              onValueChange={v => patch({ highlightAction: v })}
            />
          </Pressable>

          <Divider style={styles.divider} />

          <Text style={styles.sectionTitle}>预览</Text>
          <View
            style={[
              styles.preview,
              { backgroundColor: previewPalette.background, borderColor: previewPalette.divider },
            ]}
          >
            <RichMessageText
              content={PREVIEW_TEXT}
              settings={settings}
              palette={previewPalette}
              color={previewPalette.text}
            />
          </View>

          <Button mode="outlined" onPress={reset} style={styles.resetBtn} icon="restore">
            恢复默认
          </Button>
        </ScrollView>
      </Modal>
    </Portal>
  );
}

function createStyles(p: Palette) {
  return StyleSheet.create({
    sheet: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      maxHeight: '88%',
      backgroundColor: p.surface,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      paddingTop: 8,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 4,
    },
    title: { color: p.onSurface, fontWeight: '700' },
    closeLabel: { color: p.primary },
    // [2026-10-22] flexShrink=1：弹层 maxHeight 88% 时让 ScrollView 被压缩而不是溢出，
    // 否则底部「恢复默认」按钮被裁到屏幕外且无法滚动到（实测 uiautomator bounds 越界）
    body: { paddingHorizontal: 16, flexShrink: 1 },

    stepperRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 56,
    },
    rowLabel: { color: p.onSurface, fontSize: 15, fontWeight: '600' },
    rowHint: { color: p.onSurfaceVariant, fontSize: 12, marginTop: 2 },
    stepper: { flexDirection: 'row', alignItems: 'center' },
    stepBtn: {
      width: 48,
      height: 48,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 24,
    },
    stepBtnDisabled: { opacity: 0.35 },
    stepValue: {
      color: p.onSurface,
      fontSize: 15,
      fontWeight: '700',
      minWidth: 52,
      textAlign: 'center',
    },

    divider: { marginVertical: 8, backgroundColor: p.outline },
    sectionTitle: {
      color: p.onSurfaceVariant,
      fontSize: 13,
      fontWeight: '600',
      marginTop: 10,
      marginBottom: 8,
    },
    segmented: { marginBottom: 4 },

    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 56,
      paddingVertical: 4,
    },
    switchTextWrap: { flex: 1, marginRight: 12 },

    preview: {
      borderWidth: 1,
      borderRadius: 14,
      padding: 16,
      marginBottom: 12,
    },
    resetBtn: { marginBottom: 8, borderRadius: 12 },
  });
}
