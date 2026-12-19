/**
 * 消息版本历史与快照（对齐桌面端 VersionHistoryModal）[2026-12-19 v2.7.0]
 *
 * 能力：版本列表 / 手动快照（备注）/ 恢复整段对话 / 删除版本。
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View, Text as RNText } from 'react-native';
import { ActivityIndicator, Button, Modal, Portal, Text, TextInput } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ApiError,
  createChatVersion,
  deleteChatVersion,
  fetchChatVersions,
  restoreChatVersion,
  type ChatVersionView,
} from '../api/client';
import type { ChatMessage } from '../types';
import { useAppStore } from '../store';
import { themeOf, type Palette } from '../theme';

interface Props {
  visible: boolean;
  onDismiss: () => void;
  baseUrl: string;
  characterId: string;
  onRestored: (messages: ChatMessage[]) => void;
  onSnack?: (message: string) => void;
}

function formatDate(ts: number): string {
  if (!ts) return '—';
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function VersionHistorySheet({ visible, onDismiss, baseUrl, characterId, onRestored, onSnack }: Props) {
  const insets = useSafeAreaInsets();
  const themeMode = useAppStore(s => s.themeMode);
  const { palette } = themeOf(themeMode);
  const styles = useMemo(() => createStyles(palette), [palette]);

  const [versions, setVersions] = useState<ChatVersionView[]>([]);
  const [loading, setLoading] = useState(false);
  const [snapshotting, setSnapshotting] = useState(false);
  const [remark, setRemark] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setVersions(await fetchChatVersions(baseUrl, characterId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `版本列表加载失败：${String(err)}`);
    } finally {
      setLoading(false);
    }
  }, [baseUrl, characterId]);

  useEffect(() => {
    if (visible) {
      setRemark('');
      load();
    }
  }, [visible, load]);

  const handleSnapshot = useCallback(async () => {
    if (snapshotting) return;
    setSnapshotting(true);
    setError(null);
    try {
      await createChatVersion(baseUrl, characterId, remark.trim() || undefined);
      setRemark('');
      onSnack?.('快照已创建');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `快照创建失败：${String(err)}`);
    } finally {
      setSnapshotting(false);
    }
  }, [snapshotting, baseUrl, characterId, remark, onSnack, load]);

  const confirmRestore = useCallback((entry: ChatVersionView) => {
    Alert.alert(
      '恢复到该版本？',
      `将把当前对话替换为版本 #${entry.sequenceNumber}（${entry.messageCount} 条消息），此操作不可撤销。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '恢复',
          style: 'destructive',
          onPress: async () => {
            setBusyId(entry.id);
            setError(null);
            try {
              const res = await restoreChatVersion(baseUrl, characterId, entry.id);
              onSnack?.(`已恢复到版本 #${entry.sequenceNumber}（${res.messageCount} 条消息）`);
              onRestored(res.messages);
              onDismiss();
            } catch (err) {
              setError(err instanceof ApiError ? err.message : `版本恢复失败：${String(err)}`);
            } finally {
              setBusyId(null);
            }
          },
        },
      ]
    );
  }, [baseUrl, characterId, onSnack, onRestored, onDismiss]);

  const confirmDelete = useCallback((entry: ChatVersionView) => {
    Alert.alert('删除该版本？', `版本 #${entry.sequenceNumber} 删除后不可恢复。`, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: async () => {
          setBusyId(entry.id);
          setError(null);
          try {
            await deleteChatVersion(baseUrl, characterId, entry.id);
            onSnack?.('版本已删除');
            await load();
          } catch (err) {
            setError(err instanceof ApiError ? err.message : `版本删除失败：${String(err)}`);
          } finally {
            setBusyId(null);
          }
        },
      },
    ]);
  }, [baseUrl, characterId, onSnack, load]);

  return (
    <Portal>
      <Modal
        visible={visible}
        onDismiss={onDismiss}
        contentContainerStyle={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) }]}
      >
        <View style={styles.header}>
          <Text variant="titleLarge">消息版本历史</Text>
          <Button mode="text" compact onPress={onDismiss}>关闭</Button>
        </View>
        <View style={styles.snapshotRow}>
          <TextInput
            mode="outlined"
            dense
            value={remark}
            onChangeText={setRemark}
            placeholder="快照备注（可选，如：剧情转折点）"
            style={styles.remarkInput}
            disabled={snapshotting}
          />
          <Button
            mode="contained"
            compact
            onPress={handleSnapshot}
            loading={snapshotting}
            disabled={snapshotting}
          >
            创建快照
          </Button>
        </View>
        {!!error && <Text style={styles.error}>{error}</Text>}
        {loading ? (
          <View style={styles.center}><ActivityIndicator animating /></View>
        ) : versions.length === 0 ? (
          <View style={styles.center}>
            <RNText style={styles.muted}>暂无历史版本（手动快照会出现在这里）</RNText>
          </View>
        ) : (
          <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
            {versions.map(v => {
              const busy = busyId === v.id;
              return (
                <View key={v.id} style={styles.card}>
                  <View style={styles.cardTop}>
                    <RNText style={styles.seq}>#{v.sequenceNumber}</RNText>
                    <RNText style={styles.time}>{formatDate(v.timestamp)}</RNText>
                  </View>
                  <RNText style={styles.meta}>
                    {v.messageCount} 条消息{v.description ? ` · ${v.description}` : ''}
                  </RNText>
                  <View style={styles.actions}>
                    <Button
                      mode="outlined"
                      compact
                      onPress={() => confirmRestore(v)}
                      loading={busy}
                      disabled={!!busyId}
                    >
                      恢复
                    </Button>
                    <Button
                      mode="text"
                      compact
                      textColor={palette.error}
                      onPress={() => confirmDelete(v)}
                      disabled={!!busyId}
                    >
                      删除
                    </Button>
                  </View>
                </View>
              );
            })}
          </ScrollView>
        )}
      </Modal>
    </Portal>
  );
}

function createStyles(palette: Palette) {
  return StyleSheet.create({
    sheet: {
      marginTop: 'auto',
      marginHorizontal: 10,
      marginBottom: 10,
      borderRadius: 18,
      backgroundColor: palette.surface,
      maxHeight: '86%',
      overflow: 'hidden',
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingLeft: 16,
      paddingRight: 8,
      paddingTop: 12,
    },
    snapshotRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 14,
      paddingTop: 8,
      paddingBottom: 6,
    },
    remarkInput: { flex: 1, backgroundColor: palette.surface },
    error: { color: palette.error, paddingHorizontal: 16, paddingVertical: 4 },
    center: { paddingVertical: 36, alignItems: 'center' },
    muted: { color: palette.onSurfaceVariant },
    list: { paddingHorizontal: 14, paddingTop: 4 },
    card: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: palette.outline,
      borderRadius: 12,
      padding: 12,
      marginBottom: 8,
      backgroundColor: palette.surfaceVariant,
    },
    cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    seq: { fontSize: 15, fontWeight: '700', color: palette.primary },
    time: { fontSize: 12, color: palette.onSurfaceVariant },
    meta: { fontSize: 13, color: palette.onSurface, marginTop: 4 },
    actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 6 },
  });
}
