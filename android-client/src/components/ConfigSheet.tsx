/**
 * 完整配置面板（对齐桌面端 ConfigPanel 六个页签）[2026-12-19 v2.7.0]
 *
 * 页签：AI 参数（人设/采样/语言/思考/停止序列）、记忆与知识库、Token 管理、
 *       图片生成、风格学习、素材管理（表情/特征/素材只读视图）。
 * 配置真源在 PC 主进程 sessionConfigStore，保存后通过 onSaved 回传最新 SessionConfig。
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View, Text as RNText } from 'react-native';
import { ActivityIndicator, Button, Modal, Portal, Switch, Text, TextInput } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ApiError,
  assetUrl,
  deleteCharacterStyle,
  fetchAIEngines,
  fetchCharacterAssetsInfo,
  fetchCharacterStyle,
  fetchKnowledgeScopes,
  fetchPersonas,
  getSessionConfig,
  learnCharacterStyle,
  switchActiveEngine,
  updateSessionConfig,
  type AIEnginesResponse,
  type CharacterAssetsInfo,
  type CharacterStyleResource,
  type KnowledgeScope,
} from '../api/client';
import type { PersonaSummary, SessionConfig, SessionCustomParameters } from '../types';
import { useAppStore } from '../store';
import { themeOf, type Palette } from '../theme';

interface Props {
  visible: boolean;
  onDismiss: () => void;
  baseUrl: string;
  characterId: string;
  onSaved: (config: SessionConfig) => void;
  onOpenNarrative?: () => void;
  onSnack?: (message: string) => void;
}

type TabKey = 'ai' | 'engine' | 'memory' | 'token' | 'image' | 'style' | 'assets';

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'ai', label: 'AI 参数' },
  { key: 'engine', label: 'AI 引擎' },
  { key: 'memory', label: '记忆与知识库' },
  { key: 'token', label: 'Token 管理' },
  { key: 'image', label: '图片生成' },
  { key: 'style', label: '风格学习' },
  { key: 'assets', label: '素材管理' },
];

const IMAGE_SIZE_PRESETS: Array<{ w: number; h: number; label: string }> = [
  { w: 512, h: 512, label: '512×512 方形' },
  { w: 768, h: 1024, label: '768×1024 竖图' },
  { w: 1024, h: 1024, label: '1024×1024 高清' },
  { w: 1024, h: 768, label: '1024×768 横图' },
];

const WRITE_LEVELS: Array<{ value: 'lite' | 'structured'; label: string }> = [
  { value: 'lite', label: '轻量（简摘要）' },
  { value: 'structured', label: '结构化（事件/事实/弧线）' },
];

const COMPACT_TURNS = [5, 10, 20, 50];

function OptionChips<T extends string>({
  options,
  value,
  onChange,
  styles,
  palette,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (v: T) => void;
  styles: ReturnType<typeof createStyles>;
  palette: Palette;
}) {
  return (
    <View style={styles.chipWrap}>
      {options.map(opt => {
        const active = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            onPress={() => onChange(opt.value)}
            style={[
              styles.chip,
              { borderColor: palette.outline },
              active && { backgroundColor: palette.primary, borderColor: palette.primary },
            ]}
          >
            <RNText style={[styles.chipText, { color: active ? palette.onPrimary : palette.onSurface }]}>
              {opt.label}
            </RNText>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ConfigSheet({
  visible,
  onDismiss,
  baseUrl,
  characterId,
  onSaved,
  onOpenNarrative,
  onSnack,
}: Props) {
  const insets = useSafeAreaInsets();
  const themeMode = useAppStore(s => s.themeMode);
  const { palette } = themeOf(themeMode);
  const styles = useMemo(() => createStyles(palette), [palette]);

  const [tab, setTab] = useState<TabKey>('ai');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cfg, setCfg] = useState<SessionConfig | null>(null);
  const [cp, setCp] = useState<SessionCustomParameters>({});
  const [stopEnabled, setStopEnabled] = useState(false);
  const [stopsText, setStopsText] = useState('');
  const [personas, setPersonas] = useState<PersonaSummary[]>([]);
  const [scopes, setScopes] = useState<KnowledgeScope[]>([]);
  const [style, setStyle] = useState<CharacterStyleResource | null>(null);
  const [styleBusy, setStyleBusy] = useState(false);
  const [assetsInfo, setAssetsInfo] = useState<CharacterAssetsInfo | null>(null);
  const [engineInfo, setEngineInfo] = useState<AIEnginesResponse | null>(null);
  const [engineBusyId, setEngineBusyId] = useState<string | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setEngineError(null);
    const [cfgRes, personasRes, scopesRes, styleRes, assetsRes, enginesRes] = await Promise.allSettled([
      getSessionConfig(baseUrl, characterId),
      fetchPersonas(baseUrl),
      fetchKnowledgeScopes(baseUrl),
      fetchCharacterStyle(baseUrl, characterId),
      fetchCharacterAssetsInfo(baseUrl, characterId),
      fetchAIEngines(baseUrl),
    ]);
    if (enginesRes.status === 'fulfilled') {
      setEngineInfo(enginesRes.value);
    } else {
      setEngineInfo(null);
      setEngineError(enginesRes.reason instanceof ApiError ? enginesRes.reason.message : 'AI 引擎列表加载失败');
    }
    if (cfgRes.status === 'fulfilled') {
      const c = cfgRes.value;
      setCfg(c);
      setCp({ ...(c.customParameters || {}) });
      setStopEnabled(c.customStopSequencesEnabled === true);
      setStopsText((c.customStopSequences || []).join('\n'));
    } else {
      setError(cfgRes.reason instanceof ApiError ? cfgRes.reason.message : '配置加载失败');
    }
    setPersonas(personasRes.status === 'fulfilled' ? personasRes.value : []);
    setScopes(scopesRes.status === 'fulfilled' ? scopesRes.value : []);
    setStyle(styleRes.status === 'fulfilled' ? styleRes.value.style : null);
    setAssetsInfo(assetsRes.status === 'fulfilled' ? assetsRes.value : null);
    setLoading(false);
  }, [baseUrl, characterId]);

  useEffect(() => {
    if (visible) {
      setTab('ai');
      load();
    }
  }, [visible, load]);

  const patchCfg = useCallback((patch: Partial<SessionConfig>) => {
    setCfg(prev => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const setCpNum = useCallback((key: keyof SessionCustomParameters, text: string) => {
    const cleaned = text.replace(/[^0-9.\-]/g, '');
    setCp(prev => ({
      ...prev,
      [key]: cleaned === '' || cleaned === '-' || cleaned === '.' ? undefined : Number(cleaned),
    }));
  }, []);

  const setCfgNum = useCallback((key: keyof SessionConfig, text: string) => {
    const cleaned = text.replace(/[^0-9]/g, '');
    patchCfg({ [key]: cleaned === '' ? undefined : Number(cleaned) } as Partial<SessionConfig>);
  }, [patchCfg]);

  const toggleScope = useCallback((id: string) => {
    setCfg(prev => {
      if (!prev) return prev;
      const list = prev.boundKnowledgeBaseIds || [];
      const next = list.includes(id) ? list.filter(x => x !== id) : [...list, id];
      return { ...prev, boundKnowledgeBaseIds: next };
    });
  }, []);

  const handleSave = useCallback(async () => {
    if (!cfg || saving) return;
    if (typeof cp.temperature === 'number' && (cp.temperature < 0 || cp.temperature > 2)) {
      setError('temperature 需在 0 ~ 2 之间');
      return;
    }
    if (typeof cp.top_p === 'number' && (cp.top_p < 0 || cp.top_p > 1)) {
      setError('top_p 需在 0 ~ 1 之间');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const stops = stopEnabled
        ? stopsText.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
        : [];
      const patch: Partial<SessionConfig> = {
        selectedPersonaId: cfg.selectedPersonaId ?? null,
        customParameters: cp,
        boundKnowledgeBaseIds: cfg.boundKnowledgeBaseIds || [],
        memoryMode: cfg.memoryMode || 'narrative',
        memoryTableAutoOrganize: cfg.memoryTableAutoOrganize !== false,
        memoryWriteLevel: cfg.memoryWriteLevel || 'structured',
        memoryCompactEveryTurns: Number(cfg.memoryCompactEveryTurns) || 10,
        customStopSequencesEnabled: stopEnabled,
        customStopSequences: stops,
        tokenManagementEnabled: cfg.tokenManagementEnabled === true,
        maxContextTokens: Number(cfg.maxContextTokens) || 256000,
        reservedForResponse: Number(cfg.reservedForResponse) || 4096,
        minMessagesToKeep: Number(cfg.minMessagesToKeep) || 3,
        maxMessagesToKeep: Number(cfg.maxMessagesToKeep) || 60,
      };
      const saved = await updateSessionConfig(baseUrl, characterId, patch);
      onSaved(saved);
      onSnack?.('配置已保存');
      onDismiss();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `保存失败：${String(err)}`);
    } finally {
      setSaving(false);
    }
  }, [cfg, saving, cp, stopEnabled, stopsText, baseUrl, characterId, onSaved, onSnack, onDismiss]);

  const handleLearnStyle = useCallback(async () => {
    if (styleBusy) return;
    setStyleBusy(true);
    setError(null);
    try {
      const res = await learnCharacterStyle(baseUrl, characterId);
      if (res.success) {
        setStyle(res.resource || null);
        onSnack?.('角色风格学习完成');
      } else {
        setError(res.error || res.resource?.error || '风格学习失败');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `风格学习失败：${String(err)}`);
    } finally {
      setStyleBusy(false);
    }
  }, [styleBusy, baseUrl, characterId, onSnack]);

  const handleDeleteStyle = useCallback(async () => {
    if (styleBusy) return;
    setStyleBusy(true);
    setError(null);
    try {
      await deleteCharacterStyle(baseUrl, characterId);
      setStyle(null);
      onSnack?.('已删除风格学习结果');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `删除失败：${String(err)}`);
    } finally {
      setStyleBusy(false);
    }
  }, [styleBusy, baseUrl, characterId, onSnack]);

  const handleSwitchEngine = useCallback(async (engineId: string) => {
    if (engineBusyId) return;
    if (engineInfo?.engines.find(e => e.id === engineId)?.isActive) return;
    setEngineBusyId(engineId);
    setEngineError(null);
    try {
      const res = await switchActiveEngine(baseUrl, engineId);
      setEngineInfo({ activeEngineId: res.activeEngineId, engines: res.engines });
      const hit = res.engines.find(e => e.id === res.activeEngineId);
      onSnack?.(`已切换 AI 引擎：${hit?.name || res.activeEngineId || engineId}`);
    } catch (err) {
      setEngineError(err instanceof ApiError ? err.message : `切换失败：${String(err)}`);
    } finally {
      setEngineBusyId(null);
    }
  }, [engineBusyId, engineInfo, baseUrl, onSnack]);

  const profile = style?.profile;

  return (
    <Portal>
      <Modal
        visible={visible}
        onDismiss={() => { if (!saving) onDismiss(); }}
        contentContainerStyle={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 10) }]}
      >
        <View style={styles.header}>
          <Text variant="titleLarge">对话配置</Text>
          <Button mode="text" compact onPress={onDismiss} disabled={saving}>关闭</Button>
        </View>
        <View style={styles.tabRowWrap}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabRow}>
            {TABS.map(t => {
              const active = t.key === tab;
              return (
                <Pressable
                  key={t.key}
                  onPress={() => setTab(t.key)}
                  style={[styles.tabChip, active && { backgroundColor: palette.primary }]}
                >
                  <RNText style={[styles.tabText, { color: active ? palette.onPrimary : palette.onSurfaceVariant }]}>
                    {t.label}
                  </RNText>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
        {!!error && <Text style={styles.error}>{error}</Text>}
        {loading || !cfg ? (
          <View style={styles.center}><ActivityIndicator animating /></View>
        ) : (
          <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
            {tab === 'ai' && (
              <>
                <RNText style={styles.sectionTitle}>用户人设</RNText>
                <View style={styles.chipWrap}>
                  <Pressable
                    onPress={() => patchCfg({ selectedPersonaId: null })}
                    style={[
                      styles.chip,
                      { borderColor: palette.outline },
                      !cfg.selectedPersonaId && { backgroundColor: palette.primary, borderColor: palette.primary },
                    ]}
                  >
                    <RNText style={[styles.chipText, { color: !cfg.selectedPersonaId ? palette.onPrimary : palette.onSurface }]}>
                      不使用人设
                    </RNText>
                  </Pressable>
                  {personas.map(p => {
                    const active = cfg.selectedPersonaId === p.id;
                    return (
                      <Pressable
                        key={p.id}
                        onPress={() => patchCfg({ selectedPersonaId: p.id })}
                        style={[
                          styles.chip,
                          { borderColor: palette.outline },
                          active && { backgroundColor: palette.primary, borderColor: palette.primary },
                        ]}
                      >
                        <RNText style={[styles.chipText, { color: active ? palette.onPrimary : palette.onSurface }]}>
                          {p.name || '未命名人设'}
                        </RNText>
                      </Pressable>
                    );
                  })}
                </View>

                <RNText style={styles.sectionTitle}>采样参数（留空沿用引擎默认）</RNText>
                <View style={styles.numGrid}>
                  <NumField
                    label="温度 temperature (0~2)"
                    value={cp.temperature}
                    onChange={t => setCpNum('temperature', t)}
                    styles={styles}
                  />
                  <NumField
                    label="top_p (0~1)"
                    value={cp.top_p}
                    onChange={t => setCpNum('top_p', t)}
                    styles={styles}
                  />
                  <NumField
                    label="最大回复 tokens"
                    value={cp.max_tokens}
                    onChange={t => setCpNum('max_tokens', t)}
                    styles={styles}
                  />
                  <NumField
                    label="最小回复字数"
                    value={cp.min_response_chars}
                    onChange={t => setCpNum('min_response_chars', t)}
                    styles={styles}
                  />
                  <NumField
                    label="频率惩罚 (-2~2)"
                    value={cp.frequency_penalty}
                    onChange={t => setCpNum('frequency_penalty', t)}
                    styles={styles}
                  />
                  <NumField
                    label="存在惩罚 (-2~2)"
                    value={cp.presence_penalty}
                    onChange={t => setCpNum('presence_penalty', t)}
                    styles={styles}
                  />
                  <NumField
                    label="DRY 乘数 (0~2)"
                    value={cp.dry_multiplier}
                    onChange={t => setCpNum('dry_multiplier', t)}
                    styles={styles}
                  />
                </View>

                <RNText style={styles.sectionTitle}>回复语言</RNText>
                <OptionChips
                  options={[
                    { value: 'zh', label: '中文' },
                    { value: 'en', label: 'English' },
                    { value: 'ja', label: '日本語' },
                  ]}
                  value={cp.language || 'zh'}
                  onChange={v => setCp(prev => ({ ...prev, language: v }))}
                  styles={styles}
                  palette={palette}
                />

                <RNText style={styles.sectionTitle}>思考标签处理</RNText>
                <OptionChips
                  options={[
                    { value: 'strip', label: '彻底剥离' },
                    { value: 'strip_render', label: '存储保留·渲染剥离' },
                    { value: 'fold', label: '折叠展示' },
                  ]}
                  value={cp.think_tag_mode || 'fold'}
                  onChange={v => setCp(prev => ({ ...prev, think_tag_mode: v }))}
                  styles={styles}
                  palette={palette}
                />

                <View style={styles.switchRow}>
                  <RNText style={styles.switchLabel}>表情显示（解析情绪与状态）</RNText>
                  <Switch
                    value={cp.expression_display !== false}
                    onValueChange={v => setCp(prev => ({ ...prev, expression_display: v }))}
                    color={palette.primary}
                  />
                </View>
                <View style={styles.switchRow}>
                  <RNText style={styles.switchLabel}>辅助模式（回复末尾给 3 个推荐选项）</RNText>
                  <Switch
                    value={cp.assist_mode === true}
                    onValueChange={v => setCp(prev => ({ ...prev, assist_mode: v }))}
                    color={palette.primary}
                  />
                </View>

                <View style={styles.switchRow}>
                  <RNText style={styles.switchLabel}>自定义停止序列</RNText>
                  <Switch value={stopEnabled} onValueChange={setStopEnabled} color={palette.primary} />
                </View>
                {stopEnabled && (
                  <TextInput
                    mode="outlined"
                    multiline
                    value={stopsText}
                    onChangeText={setStopsText}
                    placeholder="每行一个停止序列"
                    style={styles.textArea}
                    textColor={palette.onSurface}
                  />
                )}

                <Button mode="outlined" compact onPress={() => setCp({})} style={styles.subAction}>
                  重置采样参数（恢复引擎默认）
                </Button>
              </>
            )}

            {tab === 'engine' && (
              <>
                <RNText style={styles.sectionTitle}>当前 AI 引擎</RNText>
                <RNText style={styles.muted}>
                  仅可切换电脑端已配置的引擎，手机端不能编辑、新增或删除引擎配置。切换后立即对手机对话、续写、自驱等所有 AI 请求生效。
                </RNText>
                {!!engineError && <Text style={[styles.error, { paddingHorizontal: 0, marginTop: 6 }]}>{engineError}</Text>}
                {!engineInfo ? (
                  <RNText style={[styles.muted, { marginTop: 8 }]}>引擎列表加载中或不可用…</RNText>
                ) : engineInfo.engines.length === 0 ? (
                  <RNText style={[styles.muted, { marginTop: 8 }]}>电脑端尚未配置任何 AI 引擎</RNText>
                ) : (
                  <View style={{ marginTop: 8 }}>
                    {engineInfo.engines.map(engine => {
                      const busy = engineBusyId === engine.id;
                      return (
                        <Pressable
                          key={engine.id}
                          onPress={() => handleSwitchEngine(engine.id)}
                          disabled={!!engineBusyId || engine.isActive}
                          style={[
                            styles.scopeRow,
                            engine.isActive && { borderColor: palette.primary, backgroundColor: palette.surface },
                          ]}
                        >
                          <View style={{ flex: 1 }}>
                            <RNText style={styles.scopeLabel}>
                              {engine.name}
                              {engine.isActive ? '（当前）' : ''}
                            </RNText>
                            <RNText style={styles.scopeMeta}>
                              {engine.modelName || '未设置模型名'}
                              {engine.provider ? ` · ${engine.provider}` : ''}
                            </RNText>
                          </View>
                          {busy ? (
                            <ActivityIndicator size={16} color={palette.primary} />
                          ) : (
                            <RNText style={{ color: engine.isActive ? palette.primary : palette.onSurfaceVariant, fontWeight: '700' }}>
                              {engine.isActive ? '使用中' : '切换'}
                            </RNText>
                          )}
                        </Pressable>
                      );
                    })}
                  </View>
                )}
                <Button
                  mode="outlined"
                  compact
                  onPress={() => {
                    fetchAIEngines(baseUrl)
                      .then(info => { setEngineInfo(info); setEngineError(null); })
                      .catch(err => setEngineError(err instanceof ApiError ? err.message : '引擎列表刷新失败'));
                  }}
                  style={styles.subAction}
                >
                  刷新引擎列表
                </Button>
              </>
            )}

            {tab === 'memory' && (
              <>
                <RNText style={styles.sectionTitle}>叙事记忆</RNText>
                <OptionChips
                  options={[
                    { value: 'narrative', label: '叙事记忆（推荐）' },
                    { value: 'off', label: '关闭记忆' },
                  ]}
                  value={cfg.memoryMode || 'narrative'}
                  onChange={v => patchCfg({ memoryMode: v })}
                  styles={styles}
                  palette={palette}
                />
                <View style={styles.switchRow}>
                  <RNText style={styles.switchLabel}>自动记录（每轮提取记忆事件）</RNText>
                  <Switch
                    value={cfg.memoryTableAutoOrganize !== false}
                    onValueChange={v => patchCfg({ memoryTableAutoOrganize: v })}
                    color={palette.primary}
                  />
                </View>
                <RNText style={styles.sectionTitle}>写入档位</RNText>
                <OptionChips
                  options={WRITE_LEVELS}
                  value={cfg.memoryWriteLevel || 'structured'}
                  onChange={v => patchCfg({ memoryWriteLevel: v })}
                  styles={styles}
                  palette={palette}
                />
                <RNText style={styles.sectionTitle}>摘要整理间隔</RNText>
                <OptionChips
                  options={COMPACT_TURNS.map(n => ({ value: String(n), label: `每 ${n} 轮` }))}
                  value={String(cfg.memoryCompactEveryTurns || 10)}
                  onChange={v => patchCfg({ memoryCompactEveryTurns: Number(v) })}
                  styles={styles}
                  palette={palette}
                />
                {onOpenNarrative && (
                  <Button
                    mode="outlined"
                    compact
                    onPress={() => { onDismiss(); onOpenNarrative(); }}
                    style={styles.subAction}
                  >
                    打开叙事记忆预览
                  </Button>
                )}

                <RNText style={styles.sectionTitle}>知识库绑定（向量检索作用域）</RNText>
                {scopes.length === 0 ? (
                  <RNText style={styles.muted}>暂无可用知识库作用域（请先在 PC 端创建/索引知识库）</RNText>
                ) : (
                  scopes.map(scope => {
                    const checked = (cfg.boundKnowledgeBaseIds || []).includes(scope.id);
                    return (
                      <Pressable
                        key={scope.id}
                        onPress={() => toggleScope(scope.id)}
                        style={[styles.scopeRow, checked && { borderColor: palette.primary }]}
                      >
                        <View style={{ flex: 1 }}>
                          <RNText style={styles.scopeLabel}>{scope.label || scope.id}</RNText>
                          <RNText style={styles.scopeMeta}>
                            {scope.sourceName || scope.sourceType || ''}
                            {typeof scope.vectorCount === 'number' ? ` · ${scope.vectorCount} 向量` : ''}
                          </RNText>
                        </View>
                        <RNText style={{ color: checked ? palette.primary : palette.onSurfaceVariant, fontWeight: '700' }}>
                          {checked ? '已绑定' : '绑定'}
                        </RNText>
                      </Pressable>
                    );
                  })
                )}
              </>
            )}

            {tab === 'token' && (
              <>
                <View style={styles.switchRow}>
                  <RNText style={styles.switchLabel}>启用 Token 管理（超限时自动截断/摘要）</RNText>
                  <Switch
                    value={cfg.tokenManagementEnabled === true}
                    onValueChange={v => patchCfg({ tokenManagementEnabled: v })}
                    color={palette.primary}
                  />
                </View>
                <View style={styles.numGrid}>
                  <NumField
                    label="最大上下文 Token 数"
                    value={cfg.maxContextTokens}
                    onChange={t => setCfgNum('maxContextTokens', t)}
                    styles={styles}
                  />
                  <NumField
                    label="响应预留 Token 数"
                    value={cfg.reservedForResponse}
                    onChange={t => setCfgNum('reservedForResponse', t)}
                    styles={styles}
                  />
                  <NumField
                    label="最少保留对话轮数"
                    value={cfg.minMessagesToKeep}
                    onChange={t => setCfgNum('minMessagesToKeep', t)}
                    styles={styles}
                  />
                  <NumField
                    label="最多保留消息条数"
                    value={cfg.maxMessagesToKeep}
                    onChange={t => setCfgNum('maxMessagesToKeep', t)}
                    styles={styles}
                  />
                </View>
                <RNText style={styles.muted}>
                  输入坞上方会显示 Token 使用量与进度条；超过阈值（70%）时可点击「压缩」生成摘要并保留最近 10 轮。
                </RNText>
              </>
            )}

            {tab === 'image' && (
              <>
                <View style={styles.switchRow}>
                  <RNText style={styles.switchLabel}>启用对话图片生成</RNText>
                  <Switch
                    value={cp.image_gen_enabled === true}
                    onValueChange={v => setCp(prev => ({ ...prev, image_gen_enabled: v }))}
                    color={palette.primary}
                  />
                </View>
                <RNText style={styles.sectionTitle}>尺寸预设</RNText>
                <View style={styles.chipWrap}>
                  {IMAGE_SIZE_PRESETS.map(p => {
                    const active = cp.image_gen_width === p.w && cp.image_gen_height === p.h;
                    return (
                      <Pressable
                        key={p.label}
                        onPress={() => setCp(prev => ({ ...prev, image_gen_width: p.w, image_gen_height: p.h }))}
                        style={[
                          styles.chip,
                          { borderColor: palette.outline },
                          active && { backgroundColor: palette.primary, borderColor: palette.primary },
                        ]}
                      >
                        <RNText style={[styles.chipText, { color: active ? palette.onPrimary : palette.onSurface }]}>
                          {p.label}
                        </RNText>
                      </Pressable>
                    );
                  })}
                </View>
                <View style={styles.numGrid}>
                  <NumField
                    label="宽度 px (64~2048)"
                    value={cp.image_gen_width}
                    onChange={t => setCpNum('image_gen_width', t)}
                    styles={styles}
                  />
                  <NumField
                    label="高度 px (64~2048)"
                    value={cp.image_gen_height}
                    onChange={t => setCpNum('image_gen_height', t)}
                    styles={styles}
                  />
                  <NumField
                    label="互动元素权重 (1.0~2.0)"
                    value={cp.interaction_weight}
                    onChange={t => setCpNum('interaction_weight', t)}
                    styles={styles}
                  />
                </View>
                <View style={styles.switchRow}>
                  <RNText style={styles.switchLabel}>允许 AI 优化角色特征标签</RNText>
                  <Switch
                    value={cp.ai_optimize_traits === true}
                    onValueChange={v => setCp(prev => ({ ...prev, ai_optimize_traits: v }))}
                    color={palette.primary}
                  />
                </View>
              </>
            )}

            {tab === 'style' && (
              <>
                <RNText style={styles.sectionTitle}>角色风格学习（从当前对话提取角色语言风格）</RNText>
                {style?.status === 'completed' && profile ? (
                  <View style={styles.styleCard}>
                    {!!profile.speakingStyle && (
                      <RNText style={styles.styleLine}>语言风格：{profile.speakingStyle}</RNText>
                    )}
                    {!!profile.emotionalExpression && (
                      <RNText style={styles.styleLine}>情感表达：{profile.emotionalExpression}</RNText>
                    )}
                    {Array.isArray(profile.vocabulary) && profile.vocabulary!.length > 0 && (
                      <RNText style={styles.styleLine}>常用词汇：{profile.vocabulary!.join('、')}</RNText>
                    )}
                    {Array.isArray(profile.signaturePhrases) && profile.signaturePhrases!.length > 0 && (
                      <RNText style={styles.styleLine}>标志性表达：{profile.signaturePhrases!.join(' / ')}</RNText>
                    )}
                    {!!style.createdAt && (
                      <RNText style={styles.muted}>学习时间：{new Date(Number(style.createdAt)).toLocaleString()}</RNText>
                    )}
                  </View>
                ) : (
                  <RNText style={styles.muted}>尚未学习角色风格。学习后对话会参考角色语言习惯生成回复。</RNText>
                )}
                <View style={styles.styleActions}>
                  <Button
                    mode="contained"
                    compact
                    onPress={handleLearnStyle}
                    loading={styleBusy}
                    disabled={styleBusy}
                  >
                    {style?.status === 'completed' ? '重新学习' : '开始学习'}
                  </Button>
                  {!!style && (
                    <Button mode="text" compact textColor={palette.error} onPress={handleDeleteStyle} disabled={styleBusy}>
                      删除学习结果
                    </Button>
                  )}
                </View>
              </>
            )}

            {tab === 'assets' && (
              <>
                <RNText style={styles.sectionTitle}>表情立绘（{assetsInfo?.emotions?.length || 0}）</RNText>
                {!assetsInfo || assetsInfo.emotions.length === 0 ? (
                  <RNText style={styles.muted}>暂无表情立绘素材</RNText>
                ) : (
                  <View style={styles.assetGrid}>
                    {assetsInfo.emotions.map(e => (
                      <View key={e.key} style={styles.assetItem}>
                        <Image
                          source={{ uri: assetUrl(baseUrl, `/api/characters/${encodeURIComponent(characterId)}/expressions/${encodeURIComponent(e.key)}`) }}
                          style={styles.assetImage}
                        />
                        <RNText style={styles.assetLabel} numberOfLines={1}>{e.label}</RNText>
                      </View>
                    ))}
                  </View>
                )}

                <RNText style={styles.sectionTitle}>角色特征标签（{assetsInfo?.traits?.length || 0}）</RNText>
                {!assetsInfo || assetsInfo.traits.length === 0 ? (
                  <RNText style={styles.muted}>暂无角色特征标签</RNText>
                ) : (
                  <View style={styles.chipWrap}>
                    {assetsInfo.traits.map((tr, idx) => (
                      <View key={String(tr.id || idx)} style={[styles.traitChip, { borderColor: palette.outline }]}>
                        <RNText style={styles.chipText}>{String(tr.text || '')}</RNText>
                      </View>
                    ))}
                  </View>
                )}

                {(['illustration', 'three-view', 'general'] as const).map(type => {
                  const list = assetsInfo?.assets?.[type] || [];
                  const title = type === 'illustration' ? '插图素材' : type === 'three-view' ? '三视图素材' : '通用素材';
                  return (
                    <View key={type}>
                      <RNText style={styles.sectionTitle}>{title}（{list.length}）</RNText>
                      {list.length === 0 ? (
                        <RNText style={styles.muted}>暂无{title}</RNText>
                      ) : (
                        list.map(a => (
                          <RNText key={a.id} style={styles.assetRowText}>
                            {a.slot ? `[${a.slot}] ` : ''}{a.id}{a.createdAt ? ` · ${a.createdAt}` : ''}
                          </RNText>
                        ))
                      )}
                    </View>
                  );
                })}
                <Button mode="outlined" compact onPress={load} style={styles.subAction}>
                  刷新素材列表
                </Button>
              </>
            )}
            <View style={{ height: 12 }} />
          </ScrollView>
        )}
        <View style={styles.footer}>
          <Button mode="outlined" onPress={onDismiss} disabled={saving} style={styles.footerBtn}>
            取消
          </Button>
          <Button
            mode="contained"
            onPress={handleSave}
            loading={saving}
            disabled={saving || !cfg}
            style={styles.footerBtn}
          >
            保存配置
          </Button>
        </View>
      </Modal>
    </Portal>
  );
}

function NumField({
  label,
  value,
  onChange,
  styles,
}: {
  label: string;
  value: number | string | undefined | null;
  onChange: (text: string) => void;
  styles: ReturnType<typeof createStyles>;
}) {
  const text = value === undefined || value === null || Number.isNaN(Number(value)) ? '' : String(value);
  return (
    <View style={styles.numField}>
      <TextInput
        mode="outlined"
        dense
        label={label}
        value={text}
        onChangeText={onChange}
        keyboardType="numeric"
        style={styles.numInput}
      />
    </View>
  );
}

function createStyles(palette: Palette) {
  return StyleSheet.create({
    sheet: {
      marginTop: 'auto',
      marginHorizontal: 8,
      marginBottom: 8,
      borderRadius: 18,
      backgroundColor: palette.surface,
      maxHeight: '92%',
      overflow: 'hidden',
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingLeft: 16,
      paddingRight: 8,
      paddingTop: 10,
    },
    tabRowWrap: { paddingVertical: 6 },
    tabRow: { paddingHorizontal: 12, gap: 8 },
    tabChip: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 16,
      backgroundColor: palette.surfaceVariant,
    },
    tabText: { fontSize: 13, fontWeight: '600' },
    error: { color: palette.error, paddingHorizontal: 16, paddingVertical: 4, lineHeight: 18 },
    center: { paddingVertical: 40, alignItems: 'center' },
    body: { paddingHorizontal: 14, paddingTop: 4 },
    sectionTitle: { fontSize: 13, fontWeight: '700', color: palette.onSurface, marginTop: 12, marginBottom: 6 },
    muted: { fontSize: 12, color: palette.onSurfaceVariant, lineHeight: 18 },
    chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
    },
    chipText: { fontSize: 12 },
    traitChip: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      backgroundColor: palette.surfaceVariant,
    },
    numGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
    numField: { width: '47%' },
    numInput: { backgroundColor: palette.surface },
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 6,
      gap: 8,
    },
    switchLabel: { flex: 1, fontSize: 13, color: palette.onSurface },
    textArea: { minHeight: 80, backgroundColor: palette.surface },
    subAction: { alignSelf: 'flex-start', marginTop: 10 },
    scopeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: palette.outline,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
      marginBottom: 6,
      backgroundColor: palette.surfaceVariant,
    },
    scopeLabel: { fontSize: 13, fontWeight: '600', color: palette.onSurface },
    scopeMeta: { fontSize: 11, color: palette.onSurfaceVariant, marginTop: 2 },
    styleCard: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: palette.outline,
      borderRadius: 10,
      padding: 10,
      backgroundColor: palette.surfaceVariant,
      gap: 4,
    },
    styleLine: { fontSize: 12, color: palette.onSurface, lineHeight: 18 },
    styleActions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
    assetGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    assetItem: { width: 64, alignItems: 'center' },
    assetImage: { width: 56, height: 56, borderRadius: 8, backgroundColor: palette.surfaceVariant },
    assetLabel: { fontSize: 10, color: palette.onSurfaceVariant, marginTop: 2, textAlign: 'center' },
    assetRowText: { fontSize: 12, color: palette.onSurfaceVariant, paddingVertical: 2 },
    footer: {
      flexDirection: 'row',
      gap: 10,
      paddingHorizontal: 14,
      paddingTop: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: palette.outline,
    },
    footerBtn: { flex: 1 },
  });
}
