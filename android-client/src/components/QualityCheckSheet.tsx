/**
 * 对话质量检查与人设一致性检查（对齐桌面端 DialogueQualityCheckPanel）[2026-12-19 v2.7.0]
 *
 * 功能：一键检查（三维度评分 + 问题清单）/ AI 修正预览与采纳 / 检查历史趋势 / 清空历史。
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View, Text as RNText } from 'react-native';
import { ActivityIndicator, Button, Modal, Portal, Text, TextInput } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ApiError,
  clearQualityHistory,
  editMessage,
  fetchQualityHistory,
  fixQualityIssue,
  runQualityCheck,
  type DialogueQualityHistoryEntry,
  type DialogueQualityIssue,
  type DialogueQualityReport,
} from '../api/client';
import { useAppStore } from '../store';
import { themeOf, type Palette } from '../theme';

interface Props {
  visible: boolean;
  onDismiss: () => void;
  baseUrl: string;
  characterId: string;
  onMessageUpdated: (messageId: string, content: string) => void;
  onSnack?: (message: string) => void;
}

const DIM_LABELS: Record<string, string> = {
  personality: '人设一致性',
  personality_consistency: '人设一致性',
  consistency: '人设一致性',
  coherence: '对话连贯性',
  dialogue_coherence: '对话连贯性',
  continuity: '对话连贯性',
  emotion: '情感表达合理性',
  emotional_expression: '情感表达合理性',
  emotion_expression: '情感表达合理性',
};

const SEV_LABELS: Record<string, string> = { high: '严重', medium: '中等', low: '轻微' };

function dimLabel(key: string): string {
  return DIM_LABELS[key] || key;
}

function sevColor(sev: string, palette: Palette): string {
  if (sev === 'high') return palette.error;
  if (sev === 'medium') return '#d97706';
  return palette.primary;
}

function normalizeDimensions(report: DialogueQualityReport): Array<{ key: string; score: number; comment?: string }> {
  const d: any = report?.dimensions;
  if (Array.isArray(d)) {
    return d.map((item: any) => ({
      key: String(item?.dimension || item?.key || item?.name || ''),
      score: Number(item?.score) || 0,
      ...(item?.comment ? { comment: String(item.comment) } : {}),
    }));
  }
  if (d && typeof d === 'object') {
    return Object.entries(d).map(([key, value]: [string, any]) => ({
      key,
      score: typeof value === 'number' ? value : Number(value?.score) || 0,
      ...(value?.comment ? { comment: String(value.comment) } : {}),
    }));
  }
  return [];
}

export function QualityCheckSheet({ visible, onDismiss, baseUrl, characterId, onMessageUpdated, onSnack }: Props) {
  const insets = useSafeAreaInsets();
  const themeMode = useAppStore(s => s.themeMode);
  const { palette } = themeOf(themeMode);
  const styles = useMemo(() => createStyles(palette), [palette]);

  const [checking, setChecking] = useState(false);
  const [report, setReport] = useState<DialogueQualityReport | null>(null);
  const [history, setHistory] = useState<DialogueQualityHistoryEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [fixingId, setFixingId] = useState<string | null>(null);
  const [fixPreview, setFixPreview] = useState<{ issue: DialogueQualityIssue; fixedContent: string } | null>(null);
  const [applying, setApplying] = useState(false);

  const loadHistory = useCallback(async () => {
    try {
      setHistory(await fetchQualityHistory(baseUrl, characterId));
    } catch {
      setHistory([]);
    }
  }, [baseUrl, characterId]);

  useEffect(() => {
    if (visible) {
      setReport(null);
      setError(null);
      setFixPreview(null);
      setFixingId(null);
      loadHistory();
    }
  }, [visible, loadHistory]);

  const handleCheck = useCallback(async () => {
    if (checking) return;
    setChecking(true);
    setError(null);
    try {
      const res = await runQualityCheck(baseUrl, characterId);
      if (res.success && res.report) {
        setReport(res.report);
        loadHistory();
      } else {
        setError(res.error || '对话质量检查失败');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `对话质量检查失败：${String(err)}`);
    } finally {
      setChecking(false);
    }
  }, [checking, baseUrl, characterId, loadHistory]);

  const handleFix = useCallback(async (issue: DialogueQualityIssue) => {
    if (!issue.fixable || !issue.messageIds?.length) return;
    setFixingId(issue.id);
    setError(null);
    setFixPreview(null);
    try {
      const res = await fixQualityIssue(baseUrl, characterId, issue, issue.messageIds[0]);
      if (res.success && typeof res.fixedContent === 'string') {
        setFixPreview({ issue, fixedContent: res.fixedContent });
      } else {
        setError(res.error || '自动修正失败');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `自动修正失败：${String(err)}`);
    } finally {
      setFixingId(null);
    }
  }, [baseUrl, characterId]);

  const handleApplyFix = useCallback(async () => {
    if (!fixPreview || applying) return;
    const targetId = fixPreview.issue.messageIds?.[0];
    if (!targetId) return;
    setApplying(true);
    setError(null);
    try {
      await editMessage(baseUrl, characterId, targetId, fixPreview.fixedContent);
      onMessageUpdated(targetId, fixPreview.fixedContent);
      setFixPreview(null);
      onSnack?.('已采纳修正，消息已更新');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `采纳修正失败：${String(err)}`);
    } finally {
      setApplying(false);
    }
  }, [fixPreview, applying, baseUrl, characterId, onMessageUpdated, onSnack]);

  const handleClearHistory = useCallback(async () => {
    try {
      await clearQualityHistory(baseUrl, characterId);
      setHistory([]);
      onSnack?.('检查历史已清空');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `清空失败：${String(err)}`);
    }
  }, [baseUrl, characterId, onSnack]);

  const dims = report ? normalizeDimensions(report) : [];
  const overall = report ? Number(report.overallScore ?? (report as any)?.score ?? 0) : 0;
  const issues = report?.issues || [];

  return (
    <Portal>
      <Modal
        visible={visible}
        onDismiss={onDismiss}
        contentContainerStyle={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) }]}
      >
        <View style={styles.header}>
          <Text variant="titleLarge">检查本次对话</Text>
          <Button mode="text" compact onPress={onDismiss}>关闭</Button>
        </View>
        <View style={styles.topRow}>
          <Button
            mode="contained"
            compact
            onPress={handleCheck}
            loading={checking}
            disabled={checking}
          >
            开始检查
          </Button>
          <RNText style={styles.hint}>三维度评分：人设一致性 / 对话连贯性 / 情感表达合理性</RNText>
        </View>
        {!!error && <Text style={styles.error}>{error}</Text>}
        {checking ? (
          <View style={styles.center}>
            <ActivityIndicator animating />
            <RNText style={styles.muted}>AI 正在检查本次对话…</RNText>
          </View>
        ) : report ? (
          <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
            <View style={styles.scoreCard}>
              <RNText style={styles.scoreLabel}>综合评分</RNText>
              <RNText style={styles.scoreValue}>{overall}<RNText style={styles.scoreUnit}> / 100</RNText></RNText>
              {!!report.summary && <RNText style={styles.summary}>{String(report.summary)}</RNText>}
            </View>
            {dims.length > 0 && (
              <View style={styles.dimWrap}>
                {dims.map(dim => (
                  <View key={dim.key} style={styles.dimCard}>
                    <RNText style={styles.dimLabel}>{dimLabel(dim.key)}</RNText>
                    <RNText style={styles.dimScore}>{dim.score}</RNText>
                    {!!dim.comment && <RNText style={styles.dimComment}>{dim.comment}</RNText>}
                  </View>
                ))}
              </View>
            )}
            <RNText style={styles.sectionTitle}>问题清单（{issues.length}）</RNText>
            {issues.length === 0 ? (
              <RNText style={styles.muted}>本次对话未发现明显问题</RNText>
            ) : issues.map(issue => {
              const targetId = issue.messageIds?.[0];
              const isFixing = fixingId === issue.id;
              const previewing = fixPreview?.issue.id === issue.id;
              return (
                <View key={issue.id} style={styles.issueCard}>
                  <View style={styles.issueHead}>
                    <View style={[styles.sevBadge, { borderColor: sevColor(issue.severity, palette) }]}>
                      <RNText style={[styles.sevText, { color: sevColor(issue.severity, palette) }]}>
                        {SEV_LABELS[issue.severity] || issue.severity}
                      </RNText>
                    </View>
                    <RNText style={styles.issueDim}>{dimLabel(issue.dimension)}</RNText>
                  </View>
                  <RNText style={styles.issueTitle}>{issue.title}</RNText>
                  {!!issue.quote && <RNText style={styles.quote}>“{issue.quote}”</RNText>}
                  {!!issue.description && <RNText style={styles.issueDesc}>{issue.description}</RNText>}
                  {!!issue.suggestion && <RNText style={styles.suggestion}>建议：{issue.suggestion}</RNText>}
                  {previewing && fixPreview ? (
                    <View style={styles.fixPreview}>
                      <RNText style={styles.fixPreviewLabel}>AI 修正预览（可编辑后采纳）：</RNText>
                      <TextInput
                        mode="outlined"
                        multiline
                        value={fixPreview.fixedContent}
                        onChangeText={text => setFixPreview({ issue, fixedContent: text })}
                        style={styles.fixInput}
                        textColor={palette.onSurface}
                      />
                      <View style={styles.fixActions}>
                        <Button mode="text" compact onPress={() => setFixPreview(null)} disabled={applying}>
                          取消
                        </Button>
                        <Button mode="contained" compact onPress={handleApplyFix} loading={applying} disabled={applying}>
                          采纳修正
                        </Button>
                      </View>
                    </View>
                  ) : issue.fixable && targetId ? (
                    <Button
                      mode="outlined"
                      compact
                      onPress={() => handleFix(issue)}
                      loading={isFixing}
                      disabled={!!fixingId}
                      style={styles.fixBtn}
                    >
                      AI 修正
                    </Button>
                  ) : null}
                </View>
              );
            })}
            {history.length > 0 && (
              <>
                <View style={styles.historyHead}>
                  <RNText style={styles.sectionTitle}>检查历史（{history.length}）</RNText>
                  <Button mode="text" compact onPress={handleClearHistory}>清空历史</Button>
                </View>
                {history.slice(-8).reverse().map((entry, i) => {
                  const score = Number(entry.overallScore ?? entry.score ?? 0);
                  const ts = Number(entry.timestamp) || 0;
                  return (
                    <RNText key={`${ts}-${i}`} style={styles.historyItem}>
                      {ts ? new Date(ts).toLocaleString() : `第 ${history.length - i} 次记录`} · 综合 {score} 分
                    </RNText>
                  );
                })}
              </>
            )}
          </ScrollView>
        ) : (
          <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
            <RNText style={styles.muted}>
              点击上方「开始检查」，AI 将按人设一致性、对话连贯性、情感表达合理性三个维度评估当前对话，并给出可一键修正的问题清单。
            </RNText>
            {history.length > 0 && (
              <>
                <RNText style={styles.sectionTitle}>历史评分</RNText>
                {history.slice(-8).reverse().map((entry, i) => {
                  const score = Number(entry.overallScore ?? entry.score ?? 0);
                  const ts = Number(entry.timestamp) || 0;
                  return (
                    <RNText key={`${ts}-${i}`} style={styles.historyItem}>
                      {ts ? new Date(ts).toLocaleString() : `记录 ${i + 1}`} · 综合 {score} 分
                    </RNText>
                  );
                })}
              </>
            )}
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
      maxHeight: '88%',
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
    topRow: { paddingHorizontal: 16, paddingVertical: 8, gap: 6 },
    hint: { fontSize: 12, color: palette.onSurfaceVariant },
    error: { color: palette.error, paddingHorizontal: 16, paddingVertical: 4 },
    center: { paddingVertical: 36, alignItems: 'center', gap: 8 },
    muted: { color: palette.onSurfaceVariant, lineHeight: 20 },
    body: { paddingHorizontal: 14, paddingTop: 4 },
    scoreCard: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 8,
      padding: 12,
      borderRadius: 12,
      backgroundColor: palette.surfaceVariant,
      marginBottom: 10,
    },
    scoreLabel: { fontSize: 13, color: palette.onSurfaceVariant },
    scoreValue: { fontSize: 26, fontWeight: '700', color: palette.primary },
    scoreUnit: { fontSize: 13, fontWeight: '400', color: palette.onSurfaceVariant },
    summary: { width: '100%', fontSize: 13, color: palette.onSurface, lineHeight: 19 },
    dimWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
    dimCard: {
      flexGrow: 1,
      minWidth: '30%',
      padding: 10,
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: palette.outline,
      backgroundColor: palette.surface,
    },
    dimLabel: { fontSize: 12, color: palette.onSurfaceVariant },
    dimScore: { fontSize: 20, fontWeight: '700', color: palette.onSurface, marginTop: 2 },
    dimComment: { fontSize: 11, color: palette.onSurfaceVariant, marginTop: 2 },
    sectionTitle: { fontSize: 14, fontWeight: '700', color: palette.onSurface, marginTop: 8, marginBottom: 6 },
    issueCard: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: palette.outline,
      borderRadius: 12,
      padding: 10,
      marginBottom: 8,
      backgroundColor: palette.surfaceVariant,
    },
    issueHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
    sevBadge: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
    sevText: { fontSize: 11, fontWeight: '600' },
    issueDim: { fontSize: 12, color: palette.onSurfaceVariant },
    issueTitle: { fontSize: 14, fontWeight: '600', color: palette.onSurface, lineHeight: 20 },
    quote: { fontSize: 12, color: palette.onSurfaceVariant, fontStyle: 'italic', marginTop: 4, lineHeight: 18 },
    issueDesc: { fontSize: 12, color: palette.onSurface, marginTop: 4, lineHeight: 18 },
    suggestion: { fontSize: 12, color: palette.primary, marginTop: 4, lineHeight: 18 },
    fixBtn: { alignSelf: 'flex-start', marginTop: 8 },
    fixPreview: { marginTop: 8 },
    fixPreviewLabel: { fontSize: 12, color: palette.onSurfaceVariant, marginBottom: 4 },
    fixInput: { minHeight: 96, backgroundColor: palette.surface },
    fixActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 6, marginTop: 6 },
    historyHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    historyItem: { fontSize: 12, color: palette.onSurfaceVariant, paddingVertical: 3 },
  });
}
