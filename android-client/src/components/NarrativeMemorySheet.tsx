/**
 * 叙事记忆只读预览弹层（Spec: improve-mobile-chat-memory-parity）
 *
 * 展示 PC 端 SQLite 中的叙事记忆：分层摘要（arcs）、事件时间线（events）、事实档案（facts）。
 * 移动端只读：修改/删除/清空仍在 PC 端记忆面板操作（数据真源在 PC）。
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View, Text as RNText } from 'react-native';
import { Portal, Modal, Text, Button, ActivityIndicator } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, fetchNarrativeMemory } from '../api/client';
import { useAppStore } from '../store';
import { themeOf, type Palette } from '../theme';
import type { NarrativeMemoryData } from '../types';

interface Props {
  visible: boolean;
  onDismiss: () => void;
  baseUrl: string;
  characterId: string;
}

const IMPORTANCE_LABEL: Record<number, string> = {
  0: '日常',
  1: '重要',
  2: '关键',
};

export function NarrativeMemorySheet({ visible, onDismiss, baseUrl, characterId }: Props) {
  const insets = useSafeAreaInsets();
  const themeMode = useAppStore(s => s.themeMode);
  const { palette } = themeOf(themeMode);
  const styles = useMemo(() => createStyles(palette), [palette]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<NarrativeMemoryData | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchNarrativeMemory(baseUrl, characterId);
      if (!result.success && result.error) {
        setError(result.error);
        setData(result);
      } else {
        setData(result);
      }
    } catch (err) {
      const e = err instanceof ApiError ? err : null;
      setError(e ? e.message : `叙事记忆加载失败：${String(err)}`);
    } finally {
      setLoading(false);
    }
  }, [baseUrl, characterId]);

  useEffect(() => {
    if (visible) load();
  }, [visible, load]);

  const events = data?.events || [];
  const facts = data?.facts || [];
  const arcs = data?.arcs || [];
  const empty = events.length === 0 && facts.length === 0 && arcs.length === 0;

  return (
    <Portal>
      <Modal
        visible={visible}
        onDismiss={onDismiss}
        contentContainerStyle={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) }]}
      >
        <View style={styles.header}>
          <Text variant="titleLarge" style={styles.title}>
            叙事记忆
          </Text>
          <View style={styles.headerActions}>
            <Button mode="text" compact onPress={load} labelStyle={styles.actionLabel}>
              刷新
            </Button>
            <Button mode="text" compact onPress={onDismiss} labelStyle={styles.actionLabel}>
              关闭
            </Button>
          </View>
        </View>

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator animating />
            <Text style={styles.centerText}>正在读取 PC 端记忆…</Text>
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
            <View style={styles.statsRow}>
              <Stat label="事件" value={data?.stats.events ?? 0} styles={styles} />
              <Stat label="摘要" value={data?.stats.arcs ?? 0} styles={styles} />
              <Stat label="事实" value={data?.stats.facts ?? 0} styles={styles} />
            </View>

            {data?.memoryMode && data.memoryMode !== 'narrative' && (
              <RNText style={styles.modeHint}>
                当前记忆模式为「{data.memoryMode === 'table' ? '记忆表格' : '关闭'}」，叙事记忆不再更新；可在电脑端角色配置中切换为「叙事记忆」。
              </RNText>
            )}

            {empty ? (
              <View style={styles.center}>
                <Text style={styles.centerText}>
                  暂无叙事记忆{'\n'}请在 PC 端开启「叙事记忆 + 自动记录」，并完成至少一轮对话
                </Text>
              </View>
            ) : (
              <>
                {arcs.length > 0 && (
                  <>
                    <RNText style={styles.sectionTitle}>分层摘要</RNText>
                    {arcs.map((arc, i) => (
                      <View key={`arc-${arc.level}-${arc.fromSeq}-${i}`} style={styles.card}>
                        <RNText style={styles.cardMeta}>
                          第 {arc.fromSeq}-{arc.toSeq} 条事件 · L{arc.level}
                        </RNText>
                        <RNText style={styles.cardText}>{arc.summary}</RNText>
                      </View>
                    ))}
                  </>
                )}

                {events.length > 0 && (
                  <>
                    <RNText style={styles.sectionTitle}>事件时间线（{events.length}）</RNText>
                    {events.map(ev => (
                      <View key={`ev-${ev.seq}`} style={styles.card}>
                        <View style={styles.eventHeader}>
                          <RNText style={styles.cardMeta}>
                            #{ev.seq} · 第 {ev.turn} 轮
                          </RNText>
                          <RNText
                            style={[
                              styles.importanceTag,
                              ev.importance >= 2
                                ? { color: palette.error }
                                : ev.importance === 1
                                  ? { color: palette.primary }
                                  : { color: palette.onSurfaceVariant },
                            ]}
                          >
                            {IMPORTANCE_LABEL[ev.importance] || '日常'}
                          </RNText>
                        </View>
                        <RNText style={styles.cardText}>{ev.summary}</RNText>
                        {((ev.participants?.length ?? 0) > 0 || ev.location || ev.storyTime) && (
                          <RNText style={styles.cardSub}>
                            {[
                              ev.participants?.length ? `人物：${ev.participants.join('、')}` : '',
                              ev.location ? `地点：${ev.location}` : '',
                              ev.storyTime ? `时间：${ev.storyTime}` : '',
                            ]
                              .filter(Boolean)
                              .join('  ')}
                          </RNText>
                        )}
                      </View>
                    ))}
                  </>
                )}

                {facts.length > 0 && (
                  <>
                    <RNText style={styles.sectionTitle}>事实档案（{facts.length}）</RNText>
                    {facts.map((fact, i) => (
                      <View key={`fact-${fact.entity}-${fact.field}-${i}`} style={styles.factRow}>
                        <RNText style={styles.factKey}>
                          {fact.entity} · {fact.field}
                        </RNText>
                        <RNText style={styles.factValue}>{fact.value}</RNText>
                        <RNText style={styles.cardMeta}>更新于第 {fact.updatedTurn} 轮</RNText>
                      </View>
                    ))}
                  </>
                )}
              </>
            )}
          </ScrollView>
        )}
      </Modal>
    </Portal>
  );
}

function Stat({
  label,
  value,
  styles,
}: {
  label: string;
  value: number;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <View style={styles.stat}>
      <RNText style={styles.statValue}>{value}</RNText>
      <RNText style={styles.statLabel}>{label}</RNText>
    </View>
  );
}

function createStyles(p: Palette) {
  return StyleSheet.create({
    sheet: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      maxHeight: '80%',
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

    body: { flexShrink: 1, marginHorizontal: 12 },
    bodyContent: { paddingBottom: 16 },
    center: { alignItems: 'center', padding: 24, gap: 10 },
    centerText: { color: p.onSurfaceVariant, textAlign: 'center', lineHeight: 20 },
    errorText: { color: p.error, textAlign: 'center', lineHeight: 20 },

    statsRow: { flexDirection: 'row', gap: 8, marginBottom: 8 },
    stat: {
      flex: 1,
      backgroundColor: p.surfaceVariant,
      borderRadius: 12,
      paddingVertical: 10,
      alignItems: 'center',
    },
    statValue: { color: p.primary, fontSize: 18, fontWeight: '700' },
    statLabel: { color: p.onSurfaceVariant, fontSize: 12, marginTop: 2 },

    modeHint: { color: p.onSurfaceVariant, fontSize: 12, lineHeight: 18, marginBottom: 8 },
    sectionTitle: {
      color: p.primary,
      fontWeight: '700',
      marginTop: 10,
      marginBottom: 6,
    },

    card: {
      backgroundColor: p.surfaceVariant,
      borderRadius: 12,
      padding: 10,
      marginBottom: 8,
    },
    eventHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    cardMeta: { color: p.onSurfaceVariant, fontSize: 11 },
    cardText: { color: p.onSurface, fontSize: 14, lineHeight: 20, marginTop: 4 },
    cardSub: { color: p.onSurfaceVariant, fontSize: 12, marginTop: 6 },
    importanceTag: { fontSize: 11, fontWeight: '700' },

    factRow: {
      backgroundColor: p.surfaceVariant,
      borderRadius: 12,
      padding: 10,
      marginBottom: 8,
    },
    factKey: { color: p.primary, fontSize: 13, fontWeight: '600' },
    factValue: { color: p.onSurface, fontSize: 14, marginTop: 4, lineHeight: 20 },
  });
}
