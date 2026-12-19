/**
 * 底部操作表（Spec: refactor-mobile-bedside-chat-ux / Task 5）
 * [2026-10-22] 新增：替代气泡下方 12sp 小按钮行，长按消息或点气泡"⋯"打开。
 *
 * 通用 ActionSheet 同时供对话页"⋯"菜单（阅读外观/清空）复用；
 * 表项高度 ≥52dp，底部安全区留白，禁用项降低透明度但仍显示（便于理解当前不可用）。
 */

import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Icon, Modal, Portal, Text } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppStore } from '../store';
import { themeOf, type Palette } from '../theme';
import type { ChatMessage } from '../types';
import { splitThink } from '../utils/think';

export interface ActionSheetItem {
  key: string;
  label: string;
  icon: string;
  onPress: () => void;
  disabled?: boolean;
  /** 危险操作（清空上下文）使用错误色 */
  destructive?: boolean;
  hint?: string;
}

interface ActionSheetProps {
  visible: boolean;
  title: string;
  subtitle?: string;
  items: ActionSheetItem[];
  onDismiss: () => void;
  /** 追加在表项之后的说明文字（如"正在生成，部分操作暂不可用"） */
  footer?: string;
}

/** 通用底部操作表 */
export function ActionSheet({ visible, title, subtitle, items, onDismiss, footer }: ActionSheetProps) {
  const insets = useSafeAreaInsets();
  const themeMode = useAppStore(s => s.themeMode);
  const { palette } = themeOf(themeMode);
  const styles = useMemo(() => createStyles(palette), [palette]);

  return (
    <Portal>
      <Modal
        visible={visible}
        onDismiss={onDismiss}
        contentContainerStyle={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) }]}
      >
        <View style={styles.header}>
          <Text variant="titleMedium" style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? (
            <Text style={styles.subtitle} numberOfLines={2}>
              {subtitle}
            </Text>
          ) : null}
        </View>

        <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
          {items.map(item => (
            <Pressable
              key={item.key}
              style={[styles.row, item.disabled && styles.rowDisabled]}
              disabled={item.disabled}
              android_ripple={{ color: palette.surfaceVariant }}
              onPress={() => {
                onDismiss();
                // 先关闭弹层再执行，避免 Modal 关闭动画与页面跳转冲突
                setTimeout(item.onPress, 0);
              }}
            >
              <View style={styles.rowIcon}>
                <Icon
                  source={item.icon}
                  size={22}
                  color={item.destructive ? palette.error : palette.onSurface}
                />
              </View>
              <View style={styles.rowText}>
                <Text
                  style={[
                    styles.rowLabel,
                    item.destructive && { color: palette.error },
                  ]}
                >
                  {item.label}
                </Text>
                {item.hint ? <Text style={styles.rowHint}>{item.hint}</Text> : null}
              </View>
            </Pressable>
          ))}
        </ScrollView>

        {footer ? <Text style={styles.footer}>{footer}</Text> : null}

        <Button mode="text" onPress={onDismiss} style={styles.cancel} labelStyle={styles.cancelLabel}>
          取消
        </Button>
      </Modal>
    </Portal>
  );
}

interface MessageActionSheetProps {
  visible: boolean;
  onDismiss: () => void;
  /** 目标消息（隐藏时可为 null） */
  message: ChatMessage | null;
  isUser: boolean;
  streaming: boolean;
  /** 该消息是否可生成图片（会话开启且无图） */
  canGenerateImage: boolean;
  generatingImage: boolean;
  onCopy: (content: string) => void;
  onRegenerate: (messageId: string) => void;
  onRollback: (messageId: string) => void;
  onGenerateImage: (messageId: string) => void;
  onViewPortrait: () => void;
  /** [2026-12-19 v2.7.0] 继续生成 / 编辑（对齐桌面端） */
  onContinue: (messageId: string) => void;
  canContinue: boolean;
  onEdit: (message: ChatMessage) => void;
}

/** 消息操作表：AI（复制/重新生成/查看立绘/生成图片）与用户（复制/卷回）两套项 */
export function MessageActionSheet({
  visible,
  onDismiss,
  message,
  isUser,
  streaming,
  canGenerateImage,
  generatingImage,
  onCopy,
  onRegenerate,
  onRollback,
  onGenerateImage,
  onViewPortrait,
  onContinue,
  canContinue,
  onEdit,
}: MessageActionSheetProps) {
  const body = message ? splitThink(message.content).body : '';
  const items: ActionSheetItem[] = message
    ? isUser
      ? [
          {
            key: 'copy',
            label: '复制',
            icon: 'content-copy',
            onPress: () => onCopy(message.content),
          },
          {
            key: 'edit',
            label: '编辑消息',
            icon: 'pencil-outline',
            hint: '修改后立即保存到电脑端对话记录',
            disabled: streaming,
            onPress: () => onEdit(message),
          },
          {
            key: 'rollback',
            label: '卷回到输入框',
            icon: 'undo-variant',
            hint: '删除这条消息及之后的对话，原文填回输入框',
            disabled: streaming,
            onPress: () => onRollback(message.id),
          },
        ]
      : [
          {
            key: 'copy',
            label: '复制',
            icon: 'content-copy',
            onPress: () => onCopy(body),
          },
          {
            key: 'regenerate',
            label: '重新生成',
            icon: 'refresh',
            disabled: streaming,
            onPress: () => onRegenerate(message.id),
          },
          ...(canContinue
            ? [{
                key: 'continue',
                label: '继续生成',
                icon: 'arrow-right-bold-box-outline',
                hint: '接着这条回复继续写（不新增用户消息）',
                disabled: streaming,
                onPress: () => onContinue(message.id),
              } as ActionSheetItem]
            : []),
          {
            key: 'edit',
            label: '编辑消息',
            icon: 'pencil-outline',
            hint: '修改后立即保存到电脑端对话记录',
            disabled: streaming,
            onPress: () => onEdit(message),
          },
          {
            key: 'portrait',
            label: '查看立绘',
            icon: 'image-outline',
            onPress: onViewPortrait,
          },
          ...(canGenerateImage
            ? [
                {
                  key: 'generate-image',
                  label: generatingImage ? '正在生成图片…' : '生成图片',
                  icon: 'image-plus',
                  disabled: generatingImage,
                  onPress: () => onGenerateImage(message.id),
                },
              ]
            : []),
        ]
    : [];

  return (
    <ActionSheet
      visible={visible}
      onDismiss={onDismiss}
      title={isUser ? '你的消息' : '角色消息'}
      subtitle={body ? body.slice(0, 60) : undefined}
      items={items}
      footer={streaming ? '正在生成回复，重新生成与卷回暂不可用' : undefined}
    />
  );
}

function createStyles(p: Palette) {
  return StyleSheet.create({
    sheet: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      maxHeight: '70%',
      backgroundColor: p.surface,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      paddingTop: 12,
    },
    header: { paddingHorizontal: 20, paddingBottom: 10 },
    title: { color: p.onSurface, fontWeight: '700' },
    subtitle: { color: p.onSurfaceVariant, fontSize: 12, marginTop: 4, lineHeight: 17 },
    body: { paddingHorizontal: 8 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 52,
      paddingHorizontal: 12,
      borderRadius: 12,
    },
    rowDisabled: { opacity: 0.4 },
    rowIcon: { width: 40, alignItems: 'center' },
    rowText: { flex: 1, paddingVertical: 10 },
    rowLabel: { color: p.onSurface, fontSize: 15, fontWeight: '600' },
    rowHint: { color: p.onSurfaceVariant, fontSize: 12, marginTop: 2 },
    footer: {
      color: p.onSurfaceVariant,
      fontSize: 12,
      paddingHorizontal: 20,
      paddingTop: 6,
      paddingBottom: 2,
    },
    cancel: { marginHorizontal: 12, marginTop: 4 },
    cancelLabel: { color: p.onSurfaceVariant },
  });
}
