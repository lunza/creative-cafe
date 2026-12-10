/**
 * 连接页（Spec: add-android-chat-client / R3）
 * Spec: redesign-mobile-minimal-chat-client / 自动发现优先
 *
 * 默认路径：挂载即自动发现——先试上次成功地址（1 次健康检查），
 * 未命中再扫描常见网段；单命中直接进入角色列表，多命中让用户点选，
 * 全部未命中才展示排查指引。手动输入地址折叠在「高级」里作为兜底。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { TextInput, Button, Text, ActivityIndicator, HelperText, Surface, IconButton, Chip } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError, checkHealth, normalizeServerAddress } from '../api/client';
import { DEFAULT_SCAN_PORT, buildScanFailureHint } from '../api/scan';
import { discoverServer } from '../api/discovery';
import { useAppStore } from '../store';
import { themeOf, type Palette } from '../theme';

/**
 * 连接页阶段：启动占位（读缓存 + 健康检查，不展示连接页控件）/
 * 发现中 / 发现失败 / 多命中待选择（单命中直接进入列表）
 */
type Phase = 'boot' | 'discovering' | 'failed' | 'choose';

export function ConnectScreen() {
  const setConnected = useAppStore(s => s.setConnected);
  const loadSavedAddress = useAppStore(s => s.loadSavedAddress);
  const setConnectionState = useAppStore(s => s.setConnectionState);
  const setDiscoveryProgress = useAppStore(s => s.setDiscoveryProgress);
  const discoveryProgress = useAppStore(s => s.discoveryProgress);
  const themeMode = useAppStore(s => s.themeMode);
  const toggleTheme = useAppStore(s => s.toggleTheme);
  const { palette } = themeOf(themeMode);

  const [phase, setPhase] = useState<Phase>('boot');
  const [found, setFound] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<string | null>(null);
  // 多命中列表里连接失败的错误：就地提示，不销毁列表
  const [connectError, setConnectError] = useState<string | null>(null);
  // 高级区默认收起：手动地址只在自动发现失败后作为兜底
  const [manualOpen, setManualOpen] = useState(false);
  const [manualAddress, setManualAddress] = useState('');
  const [manualBusy, setManualBusy] = useState(false);
  const [manualError, setManualError] = useState<{ kind: string; message: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // 仅挂载后的首轮发现可停留在启动占位；「重新扫描」应立即进入发现 UI
  const bootPendingRef = useRef(true);

  const styles = useMemo(() => createStyles(palette), [palette]);

  const connectAddress = useCallback(
    async (address: string, { fallbackToFailed }: { fallbackToFailed?: boolean } = {}) => {
      setConnectError(null);
      setFatalError(null);
      try {
        // setConnected 内部会记住地址并把 connectionState 置为 connected
        await setConnected(address);
      } catch (err) {
        setConnectionState('failed');
        const message = `连接 ${address} 失败：${err instanceof Error ? err.message : String(err)}`;
        if (fallbackToFailed) {
          // 单命中没有其它候选可选，只能回到失败态给排查指引
          setPhase('failed');
          setFatalError(message);
        } else {
          // 多命中时就地提示并保留列表，避免用户丢失其它可选地址
          setConnectError(message);
        }
      }
    },
    [setConnected, setConnectionState]
  );

  /** 进入正常发现 UI：boot 阶段不调用，避免未扫描就展示连接页控件/全局重连条 */
  const enterDiscovering = useCallback(() => {
    setPhase('discovering');
    setConnectionState('discovering');
    setDiscoveryProgress({ done: 0, total: 0 });
  }, [setConnectionState, setDiscoveryProgress]);

  const runDiscovery = useCallback(async () => {
    // 新一轮开始前取消旧的，避免两轮回调互相覆盖界面
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setFatalError(null);
    setConnectError(null);
    setNotice(null);
    setFound([]);
    setManualError(null);
    // 仅首轮挂载允许停留启动占位；「重新扫描」立即进入发现 UI
    const keepBoot = bootPendingRef.current;
    bootPendingRef.current = false;
    try {
      const last = await loadSavedAddress();
      // 首次使用（无历史地址）或重新扫描：立即进入发现 UI，不让用户干等
      const immediate = !last || !keepBoot;
      if (immediate) enterDiscovering();
      let scanning = immediate;
      const result = await discoverServer({
        lastAddress: last,
        signal: controller.signal,
        onProgress: info => {
          if (abortRef.current !== controller) return;
          // 首次进度回调 = 历史地址未命中、已转入网段扫描，此时才切到发现 UI
          if (!scanning) {
            scanning = true;
            enterDiscovering();
          }
          setDiscoveryProgress({ done: info.done, total: info.total });
        },
      });
      // 已被取消或被新一轮取代：交给取代者刷新界面
      if (abortRef.current !== controller) return;
      if (result.cancelled) {
        setDiscoveryProgress(null);
        setConnectionState('failed');
        setPhase('failed');
        setNotice('已取消自动发现');
        return;
      }
      if (result.fromCache) {
        // 历史地址健康检查命中：boot 占位直接切到列表，全程不进入 discovering 阶段
        setDiscoveryProgress(null);
        await connectAddress(result.addresses[0], { fallbackToFailed: true });
        return;
      }
      if (result.addresses.length === 0) {
        // 扫描无结果 = 发现失败，不回退上次地址
        setDiscoveryProgress(null);
        setConnectionState('failed');
        setPhase('failed');
        return;
      }
      if (result.addresses.length === 1) {
        // 单命中无需用户选择，直接进入列表；连接成功会切屏，失败则回落到失败态
        setDiscoveryProgress(null);
        await connectAddress(result.addresses[0], { fallbackToFailed: true });
        return;
      }
      setDiscoveryProgress(null);
      setFound(result.addresses);
      setPhase('choose');
    } catch (err) {
      if (abortRef.current !== controller) return;
      setDiscoveryProgress(null);
      setConnectionState('failed');
      setPhase('failed');
      setFatalError(`自动发现失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [connectAddress, enterDiscovering, loadSavedAddress, setConnectionState, setDiscoveryProgress]);

  // 挂载即自动发现，不等用户点按钮；卸载时 abort 避免请求残留
  useEffect(() => {
    void runDiscovery();
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [runDiscovery]);

  const cancelDiscovery = useCallback(() => {
    const controller = abortRef.current;
    abortRef.current = null;
    controller?.abort();
    setDiscoveryProgress(null);
    setConnectionState('failed');
    setPhase('failed');
    setNotice('已取消自动发现');
  }, [setConnectionState, setDiscoveryProgress]);

  const connectManual = useCallback(async () => {
    let normalized: string;
    try {
      normalized = normalizeServerAddress(manualAddress);
    } catch (err) {
      setManualError({ kind: 'parse', message: (err as Error).message });
      return;
    }
    setManualBusy(true);
    setManualError(null);
    try {
      const info = await checkHealth(normalized);
      if (info.status !== 'ok') {
        throw new ApiError('http', `服务端状态异常：${info.status}`);
      }
      await setConnected(normalized);
    } catch (err) {
      const e = err instanceof ApiError ? err : new ApiError('unreachable', String(err));
      setManualError({ kind: e.kind, message: e.message });
    } finally {
      setManualBusy(false);
    }
  }, [manualAddress, setConnected]);

  const progressText =
    discoveryProgress && discoveryProgress.total > 0
      ? `已扫描 ${discoveryProgress.done}/${discoveryProgress.total}`
      : '正在查找同一 WiFi 下的电脑…';

  const kindLabel: Record<string, string> = {
    unreachable: '[不可达]',
    timeout: '[超时]',
    http: '[服务端错误]',
    parse: '[地址无效]',
  };

  // 启动占位：读缓存 + 健康检查期间只铺品牌与转圈，不渲染连接页控件
  if (phase === 'boot') {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.bootWrap}>
          <Text variant="headlineSmall" style={styles.title}>
            创想咖啡厅
          </Text>
          <ActivityIndicator animating size="small" style={styles.spinner} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.themeBtnWrap}>
        <IconButton
          icon={themeMode === 'dark' ? 'white-balance-sunny' : 'weather-night'}
          onPress={toggleTheme}
          iconColor={palette.primary}
        />
      </View>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'android' ? undefined : 'padding'}>
        <Surface style={styles.card} elevation={2}>
          <Text variant="headlineSmall" style={styles.title}>
            创想咖啡厅
          </Text>
          <Text variant="bodyMedium" style={styles.subtitle}>
            局域网 AI 对话客户端{'\n'}自动连接同一 WiFi 下的电脑
          </Text>

          {phase === 'discovering' && (
            <View style={styles.stateBlock}>
              <IconButton icon="monitor" size={44} iconColor={palette.primary} />
              <Text variant="titleMedium" style={styles.stateTitle}>
                正在连接电脑…
              </Text>
              <Text variant="bodySmall" style={styles.stateHint}>
                {progressText}
              </Text>
              <ActivityIndicator animating size="small" style={styles.spinner} />
              <Button mode="outlined" onPress={cancelDiscovery} style={styles.button}>
                取消
              </Button>
            </View>
          )}

          {phase === 'failed' && (
            <View style={styles.stateBlock}>
              <IconButton icon="alert-circle-outline" size={44} iconColor={palette.error} />
              <Text variant="titleMedium" style={styles.stateTitle}>
                未找到电脑端服务
              </Text>
              {notice && (
                <Text variant="bodySmall" style={styles.stateHint}>
                  {notice}
                </Text>
              )}
              {fatalError && (
                <Text variant="bodySmall" style={[styles.stateHint, styles.errorColor]}>
                  {fatalError}
                </Text>
              )}
              <Text variant="bodySmall" style={styles.failureHint}>
                {buildScanFailureHint(DEFAULT_SCAN_PORT)}
              </Text>
              <Button mode="contained" icon="radar" onPress={() => void runDiscovery()} style={styles.button}>
                重新扫描
              </Button>

              {/* 手动输入是兜底，默认不出现，避免用户以为必须填 IP */}
              <Button
                mode="text"
                icon={manualOpen ? 'chevron-up' : 'chevron-down'}
                onPress={() => setManualOpen(v => !v)}
                style={styles.advancedToggle}
              >
                高级：手动输入地址
              </Button>

              {manualOpen && (
                <View style={styles.manualBlock}>
                  <TextInput
                    label="服务器地址（host:port）"
                    value={manualAddress}
                    onChangeText={t => {
                      setManualAddress(t);
                      setManualError(null);
                    }}
                    placeholder="例如 192.168.1.100:8787"
                    keyboardType="url"
                    autoCapitalize="none"
                    autoCorrect={false}
                    mode="outlined"
                    disabled={manualBusy}
                    style={styles.input}
                  />
                  {manualError && (
                    <HelperText type="error" visible style={styles.errorText}>
                      {kindLabel[manualError.kind] || ''} {manualError.message}
                    </HelperText>
                  )}
                  <Button
                    mode="contained"
                    onPress={() => void connectManual()}
                    loading={manualBusy}
                    disabled={manualBusy || !manualAddress.trim()}
                    style={styles.button}
                  >
                    连接
                  </Button>
                </View>
              )}
            </View>
          )}

          {phase === 'choose' && (
            <View style={styles.stateBlock}>
              <IconButton icon="server-network" size={44} iconColor={palette.primary} />
              <Text variant="titleMedium" style={styles.stateTitle}>
                发现 {found.length} 个服务
              </Text>
              <Text variant="bodySmall" style={styles.stateHint}>
                点选要连接的电脑
              </Text>
              {connectError && (
                <Text variant="bodySmall" style={[styles.stateHint, styles.errorColor]}>
                  {connectError}
                </Text>
              )}
              <ScrollView style={styles.foundList} nestedScrollEnabled>
                {found.map(item => (
                  <Chip
                    key={item}
                    icon="server-network"
                    style={styles.foundChip}
                    onPress={() => void connectAddress(item)}
                  >
                    {item}
                  </Chip>
                ))}
              </ScrollView>
              <Button mode="text" icon="radar" onPress={() => void runDiscovery()} style={styles.advancedToggle}>
                重新扫描
              </Button>
            </View>
          )}
        </Surface>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function createStyles(p: Palette) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: p.background },
    bootWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    flex: { flex: 1, justifyContent: 'center', padding: 20 },
    themeBtnWrap: { position: 'absolute', top: 8, right: 8, zIndex: 10 },
    card: {
      borderRadius: 24,
      padding: 28,
      backgroundColor: p.glassBg,
      shadowColor: '#000',
      shadowOpacity: 0.08,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 4 },
      elevation: 4,
    },
    title: { textAlign: 'center', fontWeight: '700', color: p.primary },
    subtitle: { textAlign: 'center', marginTop: 8, marginBottom: 16, color: p.onSurfaceVariant, lineHeight: 20 },
    stateBlock: { alignItems: 'center' },
    stateTitle: { color: p.onSurface, fontWeight: '600' },
    stateHint: { marginTop: 6, textAlign: 'center', color: p.onSurfaceVariant, lineHeight: 18 },
    spinner: { marginTop: 14 },
    errorColor: { color: p.error },
    failureHint: { marginTop: 12, color: p.onSurfaceVariant, lineHeight: 20 },
    input: { backgroundColor: p.surface, borderRadius: 14, alignSelf: 'stretch' },
    errorText: { marginBottom: 4 },
    button: { marginTop: 12, paddingVertical: 6, borderRadius: 20, alignSelf: 'stretch' },
    advancedToggle: { marginTop: 8, alignSelf: 'stretch' },
    manualBlock: { alignSelf: 'stretch', marginTop: 4 },
    foundList: { alignSelf: 'stretch', maxHeight: 180, marginTop: 10 },
    foundChip: { marginBottom: 6, backgroundColor: p.surfaceVariant },
  });
}
