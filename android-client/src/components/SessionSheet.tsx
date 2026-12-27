/**
 * 对话会话管理弹层（移动端）[2026-12-27]
 *
 * 与桌面端 DialogueSessionModal 行为对齐：
 * - 列出角色卡全部会话（标题 / 当前 / 默认 / 消息数 / 更新时间 / 最近一句摘要）
 * - 切换、新建（新建后自动切换）、重命名、删除（默认会话不可删）
 * - 会话索引与聊天记录都存放在 PC 主进程，手机端只通过 LAN API 操作，不在本地留存
 *
 * 切换 / 新建 / 删除成功后通过 onChanged 通知父级重新加载聊天历史与角色状态。
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, Text as RNText } from 'react-native';
import {
  ActivityIndicator,
  Button,
  Dialog,
  Modal,
  Portal,
  Text,
  TextInput,
} from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ApiError,
  activateDialogueSession,
  createDialogueSession,
  deleteDialogueSession,
  fetchDialogueSessions,
  renameDialogueSession,
  type DialogueSessionList,
  type DialogueSessionMetaView,
} from '../api/client';
import { useAppStore } from '../store';
import { themeOf, type Palette } from '../theme';

interface Props {
  visible: boolean;
  onDismiss: () => void;
  baseUrl: string;
  characterId: string;
  /** 流式生成中禁止切换 / 新建 / 删除（与桌面端一致） */
  streaming?: boolean;
  /** 会话发生变更（切换 / 新建 / 删除）后回调，父级据此重载历史与状态 */
  onChanged: (message: string) => void;
  onSnack?: (message: string) => void;
}

function formatUpdatedAt(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

export function SessionSheet({
  visible,
  onDismiss,
  baseUrl,
  characterId,
  streaming,
  onChanged,
  onSnack,
}: Props) {
  const insets = useSafeAreaInsets();
  const themeMode = useAppStore(s => s.themeMode);
  const { palette } = themeOf(themeMode);
  const styles = useMemo(() => createStyles(palette), [palette]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<DialogueSessionList | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [renameTarget, setRenameTarget] = useState<DialogueSessionMetaView | null>(null);
  const [renameText, setRenameText] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<DialogueSessionMetaView | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetchDialogueSessions(baseUrl, characterId));
    } catch (err) {
      const e = err instanceof ApiError ? err : null;
      setError(e ? e.message : `会话列表加载失败：${String(err)}`);
    } finally {
      setLoading(false);
    }
  }, [baseUrl, characterId]);

  useEffect(() => {
    if (visible) load();
  }, [visible, load]);

  const sessions = data?.sessions || [];
  const activeId = data?.activeSessionId || '';

  const handleSwitch = useCallback(
    async (session: DialogueSessionMetaView) => {
      if (streaming) {
        onSnack?.('正在生成回复，请先停止再切换会话');
        return;
      }
      if (session.id === activeId) return;
      setBusyId(session.id);
      try {
        const next = await activateDialogueSession(baseUrl, characterId, session.id);
        setData(next);
        onChanged(`已切换到「${session.title}」`);
      } catch (err) {
        const e = err instanceof ApiError ? err : null;
        onSnack?.(e ? e.message : `切换会话失败：${String(err)}`);
      } finally {
        setBusyId(null);
      }
    },
    [activeId, baseUrl, characterId, onChanged, onSnack, streaming]
  );

  const handleCreate = useCallback(async () => {
    if (streaming) {
      onSnack?.('正在生成回复，请先停止再新建会话');
      return;
    }
    setCreating(true);
    try {
      const next = await createDialogueSession(baseUrl, characterId);
      setData(next);
      onChanged('已新建会话');
    } catch (err) {
      const e = err instanceof ApiError ? err : null;
      onSnack?.(e ? e.message : `新建会话失败：${String(err)}`);
    } finally {
      setCreating(false);
    }
  }, [baseUrl, characterId, onChanged, onSnack, streaming]);

  const openRename = useCallback((session: DialogueSessionMetaView) => {
    setRenameTarget(session);
    setRenameText(session.title);
  }, []);

  const submitRename = useCallback(async () => {
    const target = renameTarget;
    const title = renameText.trim();
    if (!target) return;
    if (!title) {
      onSnack?.('会话标题不能为空');
      return;
    }
    setBusyId(target.id);
    try {
      setData(await renameDialogueSession(baseUrl, characterId, target.id, title));
      setRenameTarget(null);
      onSnack?.('会话已重命名');
    } catch (err) {
      const e = err instanceof ApiError ? err : null;
      onSnack?.(e ? e.message : `重命名失败：${String(err)}`);
    } finally {
      setBusyId(null);
    }
  }, [baseUrl, characterId, onSnack, renameTarget, renameText]);

  const confirmDelete = useCallback(async () => {
    const target = deleteTarget;
    if (!target) return;
    setBusyId(target.id);
    try {
      const next = await deleteDialogueSession(baseUrl, characterId, target.id);
      setData(next);
      setDeleteTarget(null);
      if (next.activeSessionId !== activeId) {
        onChanged('会话已删除');
      } else {
        onSnack?.('会话已删除');
      }
    } catch (err) {
      const e = err instanceof ApiError ? err : null;
      onSnack?.(e ? e.message : `删除失败：${String(err)}`);
    } finally {
      setBusyId(null);
    }
  }, [activeId, baseUrl, characterId, deleteTarget, onChanged, onSnack]);

  return (
    <Portal>
      <Modal
        visible={visible}
        onDismiss={onDismiss}
        contentContainerStyle={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) }]}
      >
        <View style={styles.header}>
          <Text variant="titleLarge" style={styles.title}>
            对话会话
          </Text>
          <View style={styles.headerActions}>
            <Button mode="text" compact onPress={load} labelStyle={styles.actionLabel} disabled={loading}>
              刷新
            </Button>
            <Button mode="text" compact onPress={onDismiss} labelStyle={styles.actionLabel}>
              关闭
            </Button>
          </View>
        </View>

        <View style={styles.toolbar}>
          <Button
            mode="contained-tonal"
            icon="plus"
            compact
            loading={creating}
            disabled={streaming || creating}
            onPress={handleCreate}
          >
            新建会话
          </Button>
          <RNText style={styles.hint}>
            会话与聊天记录保存在电脑端，切换后自动载入该会话的状态与记忆
          </RNText>
        </View>

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator animating />
            <Text style={styles.centerText}>正在读取会话列表…</Text>
          </View>
        ) : error ? (
          <View style={styles.center}>
            <Text style={styles.errorText}>{error}</Text>
            <Button mode="contained-tonal" onPress={load}>
              重新加载
            </Button>
          </View>
        ) : (
          <ScrollView
            style={styles.body}
            contentContainerStyle={styles.bodyContent}
            nestedScrollEnabled
            showsVerticalScrollIndicator
          >
            {sessions.map(session => {
              const active = session.id === activeId;
              const busy = busyId === session.id;
              return (
                <Pressable
                  key={session.id}
                  onPress={() => handleSwitch(session)}
                  style={[
                    styles.card,
                    active && { borderColor: palette.primary, borderWidth: 1 },
                  ]}
                >
                  <View style={styles.cardHeader}>
                    <RNText style={[styles.cardTitle, active && { color: palette.primary }]} numberOfLines={1}>
                      {session.title}
                    </RNText>
                    <View style={styles.tags}>
                      {active && <RNText style={styles.tagActive}>当前</RNText>}
                      {session.isDefault && <RNText style={styles.tagDefault}>默认</RNText>}
                      {busy && <ActivityIndicator animating size={14} />}
                    </View>
                  </View>
                  <RNText style={styles.cardMeta}>
                    {session.messageCount} 条消息
                    {session.updatedAt ? ` · ${formatUpdatedAt(session.updatedAt)}` : ''}
                  </RNText>
                  {!!session.preview && (
                    <RNText style={styles.cardPreview} numberOfLines={2}>
                      {session.preview}
                    </RNText>
                  )}
                  <View style={styles.rowActions}>
                    <Button
                      mode="text"
                      compact
                      labelStyle={styles.actionLabel}
                      disabled={busy || streaming}
                      onPress={() => openRename(session)}
                    >
                      重命名
                    </Button>
                    <Button
                      mode="text"
                      compact
                      labelStyle={[styles.actionLabel, { color: palette.error }]}
                      disabled={busy || streaming || session.isDefault}
                      onPress={() => setDeleteTarget(session)}
                    >
                      删除
                    </Button>
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {/* 重命名弹窗 */}
        <Portal>
          <Dialog visible={renameTarget !== null} onDismiss={() => setRenameTarget(null)}>
            <Dialog.Title>重命名会话</Dialog.Title>
            <Dialog.Content>
              <TextInput
                mode="outlined"
                label="会话标题"
                value={renameText}
                onChangeText={setRenameText}
                maxLength={40}
                autoFocus
              />
            </Dialog.Content>
            <Dialog.Actions>
              <Button onPress={() => setRenameTarget(null)}>取消</Button>
              <Button onPress={submitRename} disabled={!!busyId}>
                保存
              </Button>
            </Dialog.Actions>
          </Dialog>
        </Portal>

        {/* 删除确认 */}
        <Portal>
          <Dialog visible={deleteTarget !== null} onDismiss={() => setDeleteTarget(null)}>
            <Dialog.Title>删除会话</Dialog.Title>
            <Dialog.Content>
              <Text>
                确定删除「{deleteTarget?.title}」？该会话的聊天记录、角色状态、状态版本与叙事记忆将一并清除，且无法恢复。
              </Text>
            </Dialog.Content>
            <Dialog.Actions>
              <Button onPress={() => setDeleteTarget(null)}>取消</Button>
              <Button onPress={confirmDelete} disabled={!!busyId} textColor={palette.error}>
                删除
              </Button>
            </Dialog.Actions>
          </Dialog>
        </Portal>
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
      maxHeight: '82%',
      backgroundColor: p.surface,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingTop: 8,
      shadowColor: '#000',
      shadowOpacity: 0.12,
      shadowRadius: 20,
      shadowOffset: { width: 0, height: -4 },
      elevation: 8,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    headerActions: { flexDirection: 'row', alignItems: 'center' },
    title: { fontWeight: '700', color: p.onSurface },
    actionLabel: { color: p.primary },

    toolbar: {
      paddingHorizontal: 16,
      paddingBottom: 8,
      gap: 6,
    },
    hint: { color: p.onSurfaceVariant, fontSize: 11, lineHeight: 16 },

    body: { flexShrink: 1, marginHorizontal: 12 },
    bodyContent: { paddingBottom: 16 },
    center: { alignItems: 'center', padding: 24, gap: 10 },
    centerText: { color: p.onSurfaceVariant, textAlign: 'center', lineHeight: 20 },
    errorText: { color: p.error, textAlign: 'center', lineHeight: 20 },

    card: {
      backgroundColor: p.surfaceVariant,
      borderRadius: 12,
      padding: 12,
      marginBottom: 8,
    },
    cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    cardTitle: { color: p.onSurface, fontSize: 15, fontWeight: '700', flexShrink: 1 },
    tags: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    tagActive: {
      color: p.primary,
      fontSize: 11,
      fontWeight: '700',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: p.primary,
      borderRadius: 6,
      paddingHorizontal: 4,
      paddingVertical: 1,
    },
    tagDefault: { color: p.onSurfaceVariant, fontSize: 11 },
    cardMeta: { color: p.onSurfaceVariant, fontSize: 11, marginTop: 4 },
    cardPreview: { color: p.onSurface, fontSize: 13, lineHeight: 18, marginTop: 6 },
    rowActions: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 4 },
  });
}
