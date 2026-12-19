/**
 * 角色状态面板（[2026-12-19 v2.6.0] 对齐桌面端 StatePanel）
 *
 * 展示数值状态 / 当前阶段 / 阶段行为描述；支持 ± 快速调整并保存、重置为角色卡默认值。
 * 数据真源在 PC 主进程（characterStateService，per-chatId 持久化）。
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, Text as RNText } from 'react-native';
import { Portal, Modal, Text, Button, ActivityIndicator } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ApiError,
  fetchCharacterState,
  updateCharacterState,
  resetCharacterState,
  type StateDefView,
  type StateSnapshot,
} from '../api/client';
import { useAppStore } from '../store';
import { themeOf, type Palette } from '../theme';

interface Props {
  visible: boolean;
  onDismiss: () => void;
  baseUrl: string;
  characterId: string;
  onSnack?: (message: string) => void;
}

function stageNameOf(def: StateDefView, value: number): string {
  const stages = def.stages || [];
  if (stages.length === 0) return '';
  let chosen = stages[0];
  for (const st of stages) {
    if (value >= st.anchorValue) chosen = st;
  }
  return chosen?.name || '';
}

function clampOf(def: StateDefView, value: number): number {
  return Math.max(def.min, Math.min(def.max, value));
}

const ADJUST_STEPS = [-10, -5, 5, 10];

export function StateSheet({ visible, onDismiss, baseUrl, characterId, onSnack }: Props) {
  const insets = useSafeAreaInsets();
  const themeMode = useAppStore(s => s.themeMode);
  const { palette } = themeOf(themeMode);
  const styles = useMemo(() => createStyles(palette), [palette]);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<StateSnapshot | null>(null);
  const [draft, setDraft] = useState<Record<string, number>>({});

  const applySnapshot = useCallback((snap: StateSnapshot) => {
    setSnapshot(snap);
    setDraft({ ...snap.runtime.values });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const snap = await fetchCharacterState(baseUrl, characterId);
      applySnapshot(snap);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `角色状态加载失败：${String(err)}`);
    } finally {
      setLoading(false);
    }
  }, [baseUrl, characterId, applySnapshot]);

  useEffect(() => {
    if (visible) load();
  }, [visible, load]);

  const dirty = useMemo(() => {
    if (!snapshot) return false;
    return snapshot.defs.some(def => {
      const next = draft[def.key];
      const prev = snapshot.runtime.values[def.key] ?? def.defaultValue;
      return typeof next === 'number' && Math.abs(next - prev) > 1e-6;
    });
  }, [snapshot, draft]);

  const adjust = useCallback((def: StateDefView, delta: number) => {
    setDraft(prev => {
      const current = prev[def.key] ?? snapshot?.runtime.values[def.key] ?? def.defaultValue;
      return { ...prev, [def.key]: clampOf(def, current + delta) };
    });
  }, [snapshot]);

  const save = useCallback(async () => {
    if (!snapshot || !dirty || saving) return;
    setSaving(true);
    setError(null);
    try {
      const snap = await updateCharacterState(baseUrl, characterId, draft);
      applySnapshot(snap);
      onSnack?.('角色状态已保存');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : `保存失败：${String(err)}`;
      setError(msg);
      onSnack?.(msg);
    } finally {
      setSaving(false);
    }
  }, [snapshot, dirty, saving, baseUrl, characterId, draft, applySnapshot, onSnack]);

  const reset = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const snap = await resetCharacterState(baseUrl, characterId);
      applySnapshot(snap);
      onSnack?.('已重置为角色卡默认值');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : `重置失败：${String(err)}`;
      setError(msg);
      onSnack?.(msg);
    } finally {
      setSaving(false);
    }
  }, [saving, baseUrl, characterId, applySnapshot, onSnack]);

  const defs = snapshot?.defs || [];

  return (
    <Portal>
      <Modal
        visible={visible}
        onDismiss={onDismiss}
        contentContainerStyle={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) }]}
      >
        <View style={styles.header}>
          <Text variant="titleLarge" style={styles.title}>
            角色状态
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
          </View>
        ) : error && defs.length === 0 ? (
          <View style={styles.center}>
            <RNText style={styles.errorText}>{error}</RNText>
            <Button mode="outlined" onPress={load}>
              重试
            </Button>
          </View>
        ) : defs.length === 0 ? (
          <View style={styles.center}>
            <RNText style={styles.mutedText}>该角色暂未配置状态</RNText>
          </View>
        ) : (
          <>
            <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
              {defs.map(def => {
                const value = draft[def.key] ?? snapshot?.runtime.values[def.key] ?? def.defaultValue;
                const stageName = stageNameOf(def, value);
                const behavior = snapshot?.stages?.[def.key]?.behavior || '';
                const ratio = Math.max(0, Math.min(1, (value - def.min) / Math.max(1, def.max - def.min)));
                return (
                  <View key={def.key} style={styles.card}>
                    <View style={styles.cardHeader}>
                      <RNText style={styles.label}>{def.label}</RNText>
                      <RNText style={styles.value}>{value}</RNText>
                    </View>
                    <View style={styles.stageRow}>
                      <RNText style={styles.stageName}>{stageName}</RNText>
                      <RNText style={styles.rangeText}>
                        {def.min} ~ {def.max}
                      </RNText>
                    </View>
                    <View style={styles.barTrack}>
                      <View style={[styles.barFill, { width: `${Math.round(ratio * 100)}%` }]} />
                    </View>
                    {!!behavior && <RNText style={styles.behavior}>{behavior}</RNText>}
                    <View style={styles.adjustRow}>
                      {ADJUST_STEPS.map(step => (
                        <Pressable
                          key={step}
                          style={styles.adjustBtn}
                          onPress={() => adjust(def, step)}
                          disabled={saving}
                        >
                          <RNText style={styles.adjustText}>
                            {step > 0 ? `+${step}` : `${step}`}
                          </RNText>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                );
              })}
              {!!error && <RNText style={[styles.errorText, { marginTop: 4 }]}>{error}</RNText>}
            </ScrollView>
            <View style={styles.footer}>
              <Button
                mode="outlined"
                onPress={reset}
                loading={saving}
                disabled={saving}
                style={styles.footerBtn}
              >
                重置默认
              </Button>
              <Button
                mode="contained"
                onPress={save}
                loading={saving}
                disabled={!dirty || saving}
                style={styles.footerBtn}
              >
                保存调整
              </Button>
            </View>
          </>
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
    title: { flex: 1 },
    headerActions: { flexDirection: 'row', alignItems: 'center' },
    actionLabel: { fontSize: 13 },
    center: { paddingVertical: 36, alignItems: 'center', gap: 10 },
    errorText: { color: palette.error, textAlign: 'center', lineHeight: 20 },
    mutedText: { color: palette.onSurfaceVariant },
    body: { paddingHorizontal: 14, paddingTop: 8 },
    card: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: palette.outline,
      borderRadius: 12,
      padding: 12,
      marginBottom: 10,
      backgroundColor: palette.surfaceVariant,
    },
    cardHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
    label: { fontSize: 15, fontWeight: '600', color: palette.onSurface },
    value: { fontSize: 20, fontWeight: '700', color: palette.onSurface },
    stageRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
    stageName: { fontSize: 13, fontWeight: '600', color: palette.primary },
    rangeText: { fontSize: 11, color: palette.onSurfaceVariant },
    barTrack: {
      height: 6,
      borderRadius: 3,
      backgroundColor: palette.outline,
      overflow: 'hidden',
      marginTop: 6,
    },
    barFill: { height: 6, borderRadius: 3, backgroundColor: palette.primary },
    behavior: { fontSize: 12, color: palette.onSurfaceVariant, lineHeight: 18, marginTop: 8 },
    adjustRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
    adjustBtn: {
      flex: 1,
      paddingVertical: 8,
      borderRadius: 8,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: palette.outline,
      alignItems: 'center',
      backgroundColor: palette.surface,
    },
    adjustText: { fontSize: 13, fontWeight: '600', color: palette.onSurface },
    footer: {
      flexDirection: 'row',
      gap: 10,
      paddingHorizontal: 14,
      paddingTop: 10,
    },
    footerBtn: { flex: 1 },
  });
}
