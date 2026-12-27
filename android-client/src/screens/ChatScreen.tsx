/**
 * 对话页（Spec: add-android-chat-client / R5 + fix-android-chat-feature-parity / Task 7-9）
 *
 * 历史加载、SSE 流式逐字更新、情绪立绘切换（失败回退头像）、清空上下文、失败重试；
 * V2 新增：配置弹层（已移除）、图片气泡（生成/重生成/历史切换/全屏）；
 * [2026-12-08] 配置弹层已移除（Spec: redesign-mobile-minimal-chat-client）：
 *         手机端不再写入任何配置，只读取 PC 端配置驱动渲染（思考三态 / 图片开关 / 人设名 / 记忆模式）；
 *         "⋯" 菜单收敛为纯阅读操作（阅读外观 / 记忆预览 / 清空上下文 / 断开连接），断开需二次确认。
 * V3 新增：思考内容三态渲染（不显示/仅保留/折叠查看 + 流式思考面板）、
 *         辅助模式推荐选项（点击填入输入框，可编辑后发送）、亮暗主题适配；
 * V5（fix-android-chat-interaction-parity）：气泡样式对齐 PC 端 CSS 基准、
 *         头像点击全屏查看（AvatarViewer 捏合缩放）、消息操作按钮行。
 *
 * [2026-10-22] 躺读重构（Spec: refactor-mobile-bedside-chat-ux）：
 * - 顶栏滚动 >120dp 收起为 48dp 悬浮胶囊（返回 + 角色名 + ⋯），次级入口迁入 "⋯" 底部菜单；
 * - 输入坞固定在拇指区，流式期间保持可编辑，发送按钮切换为停止（服务端真中止）；
 * - 语义化正文（RichMessageText）+ 阅读外观（字号/行距/段距/行宽/字体/主题/调暗）；
 * - 长按 400ms 或点气泡右下 "⋯" 打开消息操作表，移除气泡下方常驻按钮行；
 * - 阅读进度按角色记忆与恢复；离开底部 >80dp 显示"回到最新"浮条。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  FlatList,
  StyleSheet,
  Platform,
  Image,
  Text as RNText,
  Keyboard,
  useWindowDimensions,
  Pressable,
  Animated,
  ScrollView,
  StatusBar,
  Share,
  Alert,
  type NativeSyntheticEvent,
  type NativeScrollEvent,
} from 'react-native';
import {
  TextInput,
  ActivityIndicator,
  Button,
  Dialog,
  Portal,
  Text,
  Snackbar,
  Icon,
} from 'react-native-paper';
import Clipboard from '@react-native-clipboard/clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ApiError,
  assetUrl,
  checkHealth,
  clearChat,
  compressContext,
  editMessage,
  exportChat,
  fetchChatHistory,
  fetchExpressions,
  fetchPersonas,
  fetchTokenUsage,
  generateImage,
  generateUserReply,
  getSessionConfig,
  initFirstRound,
  polishInput,
  rollbackChat,
  type TokenUsageView,
} from '../api/client';
import { continueMessageStream, selfDriveStream, sendMessageStream, type StreamHandle } from '../api/sse';
import { useAppStore } from '../store';
import { themeOf, type Palette } from '../theme';
import type { ChatMessage, ExpressionEntry, ImageAttachment, PersonaSummary, SessionConfig } from '../types';
import { emotionLabel } from '../types';
import { NarrativeMemorySheet } from '../components/NarrativeMemorySheet';
import { ImageBubble } from '../components/ImageBubble';
import { AvatarViewer } from '../components/AvatarViewer';
import { RichMessageText } from '../components/RichMessageText';
import { ReadingSettingsSheet } from '../components/ReadingSettingsSheet';
import { StateSheet } from '../components/StateSheet';
import { ConfigSheet } from '../components/ConfigSheet';
import { SessionSheet } from '../components/SessionSheet';
import { VersionHistorySheet } from '../components/VersionHistorySheet';
import { QualityCheckSheet } from '../components/QualityCheckSheet';
import { ActionSheet, MessageActionSheet, type ActionSheetItem } from '../components/MessageActionSheet';
import { useReadingStore, loadReadingProgress, saveReadingProgress } from '../readingStore';
import { readingPaletteOf, type ReadingPalette } from '../readingTheme';
import { lineHeightOf } from '../readingSettings';
import { touchRecentChat } from '../recentChatsStore';
import { splitThink, stripResidualProtocolTags } from '../utils/think';

const LONG_PRESS_TIP_KEY = '@creative_cafe/longpress_tip_v1';

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

let localIdSeed = 0;
function localId(prefix: string): string {
  localIdSeed += 1;
  return `local-${prefix}-${Date.now()}-${localIdSeed}`;
}

/** 思考折叠面板：流式期间默认展开并滚动显示，完成后收起，可点击切换 */
function ThinkingPanel({
  text,
  streamingThink,
  color,
  styles,
}: {
  text: string;
  streamingThink: boolean;
  color: string;
  styles: ReturnType<typeof createStyles>;
}) {
  const [expanded, setExpanded] = useState(streamingThink);
  useEffect(() => {
    if (!streamingThink) setExpanded(false);
  }, [streamingThink]);
  return (
    <View style={styles.thinkWrap}>
      <Pressable style={styles.thinkHeader} onPress={() => setExpanded(v => !v)}>
        <RNText style={styles.thinkToggle}>{expanded ? '▾' : '▸'}</RNText>
        <RNText style={styles.thinkLabel}>
          思考过程{streamingThink ? '（思考中…）' : ''}
        </RNText>
        {streamingThink && <ActivityIndicator animating size="small" color={color} />}
      </Pressable>
      {expanded && text.length > 0 && (
        <RNText style={styles.thinkBody} selectable>
          {text}
        </RNText>
      )}
    </View>
  );
}

export function ChatScreen() {
  const baseUrl = useAppStore(s => s.baseUrl)!;
  const character = useAppStore(s => s.activeCharacter)!;
  const backToList = useAppStore(s => s.backToList);
  const disconnect = useAppStore(s => s.disconnect);
  const connectionState = useAppStore(s => s.connectionState);
  const setConnectionState = useAppStore(s => s.setConnectionState);
  const themeMode = useAppStore(s => s.themeMode);
  const { palette } = themeOf(themeMode);

  const insets = useSafeAreaInsets();
  const readingSettings = useReadingStore(s => s.settings);
  const readingPalette = useMemo(
    () => readingPaletteOf(readingSettings.theme, palette),
    [readingSettings.theme, palette],
  );

  const { width: screenW, height: screenH } = useWindowDimensions();
  const isLandscape = screenW > screenH;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [emotion, setEmotion] = useState<string>('default');
  const [expressionFailed, setExpressionFailed] = useState(false);
  const [clearDialogVisible, setClearDialogVisible] = useState(false);
  const [clearing, setClearing] = useState(false);
  // Spec: redesign-mobile-minimal-chat-client —— 断开连接二次确认
  const [disconnectDialogVisible, setDisconnectDialogVisible] = useState(false);

  // Spec: improve-mobile-chat-memory-parity —— 叙事记忆只读预览 + 记忆模式（来自 PC 配置）
  const [narrativeSheetVisible, setNarrativeSheetVisible] = useState(false);
  const [memoryMode, setMemoryMode] = useState<'narrative' | 'off'>('off');
  const [readingSheetVisible, setReadingSheetVisible] = useState(false);
  const [menuVisible, setMenuVisible] = useState(false);
  const [snack, setSnack] = useState<string | null>(null);
  // [2026-12-08] 断线状态条重试中（健康检查在途时禁用按钮并转圈）
  const [retrying, setRetrying] = useState(false);
  const [imageGenEnabled, setImageGenEnabled] = useState(false);
  /** 正在生成图片的消息 id 集合（客户端 pending 态） */
  const [generatingImageIds, setGeneratingImageIds] = useState<Set<string>>(new Set());

  // V3：思考内容处理模式（从服务端配置读取；渲染时按模式折叠或剥离思考块）
  const [thinkTagMode, setThinkTagMode] = useState<'strip' | 'strip_render' | 'fold'>('strip');

  // V5：persona（用户名显示 + 用户头像）；头像全屏查看器
  const [personaName, setPersonaName] = useState<string>('User');
  const [personaAvatar, setPersonaAvatar] = useState<string | null>(null);
  const [avatarViewerUrl, setAvatarViewerUrl] = useState<string | null>(null);

  // [2026-12-19 v2.5.0] 首轮初始化（对齐桌面端）：空对话 / 清空后强制选择开局人设
  const [firstRoundVisible, setFirstRoundVisible] = useState(false);
  const [firstRoundLoading, setFirstRoundLoading] = useState(false);
  const [firstRoundBusy, setFirstRoundBusy] = useState(false);
  const [firstRoundPersonas, setFirstRoundPersonas] = useState<PersonaSummary[]>([]);
  const [firstRoundSelectedId, setFirstRoundSelectedId] = useState<string | null>(null);
  const [firstRoundError, setFirstRoundError] = useState<string | null>(null);

  // [2026-12-19 v2.6.0] PC 对话模式对齐：角色状态面板 / AI 辅助（代写·润色）/ 导出 / 斜杠命令帮助
  const [stateSheetVisible, setStateSheetVisible] = useState(false);
  const [assistMode, setAssistMode] = useState<'reply' | 'polish' | null>(null);
  const [assistPerson, setAssistPerson] = useState<'first' | 'second' | 'third'>('first');
  const [assistBusy, setAssistBusy] = useState(false);
  const [assistError, setAssistError] = useState<string | null>(null);
  const [exportVisible, setExportVisible] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [helpVisible, setHelpVisible] = useState(false);

  // [2026-12-19 v2.7.0] 对话模式全量对齐桌面端：Token 条 / 压缩 / 续写 / 自驱 / 编辑 / 版本 / 质检 / 配置面板
  const [tokenUsage, setTokenUsage] = useState<TokenUsageView | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [configSheetVisible, setConfigSheetVisible] = useState(false);
  // [2026-12-27] 对话多会话：切换 / 新建 / 重命名 / 删除
  const [sessionSheetVisible, setSessionSheetVisible] = useState(false);
  const [versionSheetVisible, setVersionSheetVisible] = useState(false);
  const [qualitySheetVisible, setQualitySheetVisible] = useState(false);
  const [editTarget, setEditTarget] = useState<ChatMessage | null>(null);
  const [editText, setEditText] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [selfDriveVisible, setSelfDriveVisible] = useState(false);
  const [selfDriveHours, setSelfDriveHours] = useState('6');
  const [selfDriveSegments, setSelfDriveSegments] = useState(1);
  const [selfDriveFromTime, setSelfDriveFromTime] = useState('');
  const [selfDriveBusy, setSelfDriveBusy] = useState(false);
  const selfDriveAbortRef = useRef(false);
  // [2026-12-20 v2.8.3] 自驱重生成时保存原气泡内容，停止时原地恢复（不再删除气泡或卷回前置消息）
  const selfDriveTurnRef = useRef<{
    placeholderId: string;
    restore?: { content: string; reasoning?: string; suggestedOptions?: string[] };
  } | null>(null);
  const selfDriveResolveRef = useRef<(() => void) | null>(null);
  const continueRef = useRef<{ messageId: string; originalContent: string } | null>(null);

  // L2：edge-to-edge 下手动键盘避让（RN 0.87 默认开启 edge-to-edge，adjustResize 失效）
  const [kbHeight, setKbHeight] = useState(0);

  // [2026-10-22] 躺读布局：顶栏收起 / 回到最新 / 输入坞高度
  const [headerCollapsed, setHeaderCollapsed] = useState(false);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [dockHeight, setDockHeight] = useState(88);

  // [2026-10-22] 消息操作表目标
  const [actionTarget, setActionTarget] = useState<ChatMessage | null>(null);

  const streamRef = useRef<StreamHandle | null>(null);
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const messagesRef = useRef<ChatMessage[]>([]);

  // 表情清单（判断情绪是否有对应立绘）
  const expressionKeys = useRef<Set<string>>(new Set());

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', e =>
      setKbHeight(e.endCoordinates.height),
    );
    const hide = Keyboard.addListener('keyboardDidHide', () => setKbHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // L4：滚动到底节流（200ms），流式逐字输出不再高频跳动
  // L7（滚动强制跟底修复）：onContentSizeChange 在任何内容尺寸变化时触发，
  // 若无条件 scrollToBottom 会把正在上滑查看历史的用户强行拉回底部。
  // 对策（三层防护）：
  //   1) onContentSizeChange 仅在流式输出期间跟随（静态浏览历史时不滚）；
  //   2) isNearBottomRef：用户上滑离开底部（>80px）即暂停跟随，滚回底部恢复；
  //      注：Android Fabric 上 onScroll 的 contentSize.height 可能为 0（平台差异），
  //      用 lastContentHRef 缓存最近一次有效内容高度作回退；
  //   3) 主动调用（发送消息/历史加载完成）用 immediate=true 强制恢复跟随。
  const isNearBottomRef = useRef(true);
  const lastContentHRef = useRef(0);
  const lastScrollYRef = useRef(0);
  const lastOffsetRef = useRef(0);
  const NEAR_BOTTOM_THRESHOLD = 80;

  // [2026-10-22] 阅读进度：最后可见消息（按 id 记录，索引仅作偏移参考）
  const visibleItemRef = useRef<{ messageId: string; index: number } | null>(null);
  const restoringRef = useRef(false);
  const scrollRetryRef = useRef(0);

  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 20 }).current;
  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: Array<{ item: any; index?: number | null }> }) => {
      const first = viewableItems[0];
      const item = first?.item as ChatMessage | undefined;
      if (item && typeof item.id === 'string') {
        visibleItemRef.current = {
          messageId: item.id,
          index: typeof first.index === 'number' ? first.index : 0,
        };
      }
    },
  ).current;

  const onListScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
    const contentH = contentSize?.height || lastContentHRef.current;
    if (contentH > 0) lastContentHRef.current = contentH;
    lastOffsetRef.current = contentOffset.y;

    const y = contentOffset.y;
    const dy = y - lastScrollYRef.current;
    lastScrollYRef.current = y;
    if (y <= 24) {
      setHeaderCollapsed(v => (v ? false : v));
    } else if (dy > 3 && y > 120) {
      setHeaderCollapsed(v => (v ? v : true));
    } else if (dy < -6) {
      setHeaderCollapsed(v => (v ? false : v));
    }

    if (contentH <= 0 || layoutMeasurement.height <= 0) return;
    // [2026-12-20 v2.8.1] 强制回底窗口内：即使虚拟化导致中间态距离暂时变大，也不显示"最新"浮条
    if (Date.now() < forceBottomUntilRef.current) {
      isNearBottomRef.current = true;
      setShowJumpToLatest(false);
      return;
    }
    const distanceFromBottom = contentH - layoutMeasurement.height - contentOffset.y;
    const near = distanceFromBottom <= NEAR_BOTTOM_THRESHOLD;
    if (near !== isNearBottomRef.current) {
      isNearBottomRef.current = near;
      setShowJumpToLatest(!near);
    }
  }, []);

  const scrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // [2026-12-20 v2.8.1] 回底追补：FlatList 虚拟化长列表首次 scrollToEnd 只能到"已渲染内容"末尾，
  // 后续批次挂载后还需继续贴底；用强制窗口 + 多次追补 + onContentSizeChange 追补，避免用户连点"最新"。
  const forceBottomUntilRef = useRef(0);
  const forceTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const clearForceTimers = useCallback(() => {
    forceTimersRef.current.forEach(t => clearTimeout(t));
    forceTimersRef.current = [];
  }, []);
  const cancelForceBottom = useCallback(() => {
    forceBottomUntilRef.current = 0;
    clearForceTimers();
  }, [clearForceTimers]);

  const scrollToBottom = useCallback(
    (immediate = false) => {
      const scrollNow = () => requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: false }));
      if (immediate) {
        // 主动调用（发送消息/历史加载完成/点击"最新"）：强制跟随并恢复底部状态
        isNearBottomRef.current = true;
        setShowJumpToLatest(false);
        if (scrollTimer.current) {
          clearTimeout(scrollTimer.current);
          scrollTimer.current = null;
        }
        clearForceTimers();
        forceBottomUntilRef.current = Date.now() + 2000;
        scrollNow();
        // 分多个时间点追补：等待虚拟化后续批次渲染完成后再贴底
        [60, 140, 260, 420, 650, 900, 1250, 1600].forEach(ms => {
          const timer = setTimeout(() => {
            if (Date.now() > forceBottomUntilRef.current) return;
            scrollNow();
          }, ms);
          forceTimersRef.current.push(timer);
        });
        return;
      }
      // 内容变化触发的跟随：仅当流式期间用户仍在底部附近时执行
      if (!isNearBottomRef.current) return;
      if (scrollTimer.current) return;
      scrollTimer.current = setTimeout(() => {
        scrollTimer.current = null;
        if (!isNearBottomRef.current) return;
        scrollNow();
      }, 200);
    },
    [clearForceTimers],
  );

  /** 保存当前阅读位置（索引失效时回退到最后一条） */
  const persistProgress = useCallback(() => {
    if (restoringRef.current) return;
    const list = messagesRef.current;
    if (list.length === 0) return;
    const visible = visibleItemRef.current;
    let index = visible ? list.findIndex(m => m.id === visible.messageId) : -1;
    if (index < 0) index = list.length - 1;
    const target = list[index];
    if (!target) return;
    saveReadingProgress(character.id, {
      messageId: target.id,
      index,
      offset: lastOffsetRef.current,
      // [2026-10-22] 以「是否停在底部」为准，替代易漂移的索引阈值判断
      atBottom: isNearBottomRef.current,
      updatedAt: Date.now(),
    });
  }, [character.id]);

  // 退出页面时兜底保存一次阅读位置
  useEffect(() => {
    return () => persistProgress();
  }, [persistProgress]);

  /** [2026-12-19 v2.5.0] 打开「选择开局人设」强制弹层并加载人设清单 */
  const openFirstRound = useCallback(async () => {
    setFirstRoundVisible(true);
    setFirstRoundLoading(true);
    setFirstRoundError(null);
    setFirstRoundSelectedId(null);
    try {
      const list = await fetchPersonas(baseUrl);
      setFirstRoundPersonas(list);
    } catch (err) {
      setFirstRoundPersonas([]);
      setFirstRoundError(err instanceof ApiError ? err.message : '人设清单加载失败，请重试');
    } finally {
      setFirstRoundLoading(false);
    }
  }, [baseUrl]);

  /** [2026-12-19 v2.7.0] Token 使用量刷新（Token 使用条 / 压缩判定） */
  const refreshTokenUsage = useCallback(async () => {
    try {
      setTokenUsage(await fetchTokenUsage(baseUrl, character.id));
    } catch {
      /* Token 统计失败不阻塞对话 */
    }
  }, [baseUrl, character.id]);

  /** [2026-12-19 v2.7.0] 读取/刷新 PC 端会话配置（图片开关 / 思考模式 / 记忆模式 / persona） */
  const refreshSessionConfig = useCallback(async () => {
    try {
      const c = await getSessionConfig(baseUrl, character.id);
      setImageGenEnabled(c.customParameters?.image_gen_enabled === true);
      setMemoryMode(c.memoryMode === 'narrative' ? 'narrative' : 'off');
      const mode = c.customParameters?.think_tag_mode;
      if (mode === 'strip_render' || mode === 'fold' || mode === 'strip') {
        setThinkTagMode(mode);
      }
      if (c.selectedPersonaId) {
        try {
          const personas = await fetchPersonas(baseUrl);
          const hit = personas.find(p => p.id === c.selectedPersonaId);
          if (hit) {
            setPersonaName(hit.name || 'User');
            setPersonaAvatar(hit.avatarUrl ? assetUrl(baseUrl, hit.avatarUrl) : null);
          }
        } catch {
          /* persona 加载失败不阻塞对话 */
        }
      } else {
        setPersonaName('User');
        setPersonaAvatar(null);
      }
    } catch {
      setImageGenEnabled(false);
    }
  }, [baseUrl, character.id]);

  const handleConfigSaved = useCallback((saved: SessionConfig) => {
    setImageGenEnabled(saved.customParameters?.image_gen_enabled === true);
    setMemoryMode(saved.memoryMode === 'narrative' ? 'narrative' : 'off');
    const mode = saved.customParameters?.think_tag_mode;
    if (mode === 'strip_render' || mode === 'fold' || mode === 'strip') {
      setThinkTagMode(mode);
    }
    refreshSessionConfig();
    refreshTokenUsage();
  }, [refreshSessionConfig, refreshTokenUsage]);

  const loadHistory = useCallback(async (openFirstRoundIfEmpty = true) => {
    setLoading(true);
    setLoadError(null);
    scrollRetryRef.current = 0;
    try {
      const [msgs, exprs] = await Promise.all([
        fetchChatHistory(baseUrl, character.id),
        fetchExpressions(baseUrl, character.id).catch(() => [] as ExpressionEntry[]),
      ]);
      expressionKeys.current = new Set(exprs.map(e => e.key));
      // 回放最后一条带情绪的 AI 消息
      const lastEmotion = [...msgs].reverse().find(m => m.role === 'assistant' && m.emotion);
      setEmotion(lastEmotion?.emotion || 'default');
      setExpressionFailed(false);
      setMessages(msgs);
      refreshTokenUsage();
      // 空对话（首次进入或刚清空）→ 与桌面端一致：先选开局人设再初始化状态/开场白
      if (openFirstRoundIfEmpty && msgs.length === 0) {
        openFirstRound();
      }

      // [2026-10-22] 阅读进度优先：上次不在底部附近且该消息仍在历史中则恢复，
      // 否则定位底部（atBottom 由退出/滚动结束时写入，旧记录无该字段时按"非底部"处理）
      const progress = await loadReadingProgress(character.id).catch(() => null);
      const index = progress ? msgs.findIndex(m => m.id === progress.messageId) : -1;
      const canRestore = !!progress && progress.atBottom !== true && index >= 0 && index < msgs.length;
      if (canRestore) {
        restoringRef.current = true;
        isNearBottomRef.current = false;
        setShowJumpToLatest(true);
        setTimeout(() => {
          listRef.current?.scrollToIndex({ index, viewPosition: 0, animated: false });
          setTimeout(() => {
            restoringRef.current = false;
          }, 400);
        }, 120);
      } else {
        // L7：无进度记录/在底部附近时，加载完成后主动定位到底部
        isNearBottomRef.current = true;
        requestAnimationFrame(() => scrollToBottom(true));
      }
    } catch (err) {
      const e = err instanceof ApiError ? err : null;
      setLoadError(e ? e.message : `历史加载失败：${String(err)}`);
    } finally {
      setLoading(false);
    }
  }, [baseUrl, character.id, scrollToBottom, openFirstRound, refreshTokenUsage]);

  // [2026-12-27] 会话切换 / 新建 / 删除后：关闭会话面板并重载该会话的历史与状态
  //（空会话会像桌面端一样进入首轮人设初始化流程）
  const handleSessionChanged = useCallback((message: string) => {
    setSessionSheetVisible(false);
    setSnack(message);
    loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    loadHistory();
    refreshSessionConfig();
    return () => {
      streamRef.current?.cancel();
      clearForceTimers();
    };
  }, [loadHistory, refreshSessionConfig, baseUrl, character.id, clearForceTimers]);

  // [2026-10-22] 首次使用提示：长按消息可打开操作表（仅一次）
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    AsyncStorage.getItem(LONG_PRESS_TIP_KEY)
      .then(v => {
        if (!alive || v === '1') return;
        timer = setTimeout(() => {
          setSnack('长按消息可复制 / 重新生成');
          AsyncStorage.setItem(LONG_PRESS_TIP_KEY, '1').catch(() => {});
        }, 1200);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  // [2026-10-22] 最近会话：进入对话或完成回复后更新列表页"继续上次对话"
  const lastRecentIdRef = useRef('');
  useEffect(() => {
    if (streaming) return;
    const last = messages.length > 0 ? messages[messages.length - 1] : null;
    if (!last || last.role !== 'assistant' || !last.content.trim()) return;
    if (last.id === lastRecentIdRef.current) return;
    lastRecentIdRef.current = last.id;
    // [2026-12-18] B-02：本地只记录最近会话的角色 id，名称/头像/摘要由列表页从电脑端实时拉取
    touchRecentChat(character.id).catch(() => {});
  }, [messages, streaming, character]);

  // 当前立绘 URL：优先情绪立绘，失败或无立绘时回退角色头像
  const portraitUrl = useMemo(() => {
    if (emotion !== 'default' && !expressionFailed && expressionKeys.current.has(emotion)) {
      return assetUrl(
        baseUrl,
        `/api/characters/${encodeURIComponent(character.id)}/expressions/${emotion}`
      );
    }
    return assetUrl(baseUrl, character.avatarUrl);
  }, [baseUrl, character.id, character.avatarUrl, emotion, expressionFailed]);

  // V4：AI 头像呼吸动画（流式输出期间 opacity 脉冲）
  const breatheAnim = useRef(new Animated.Value(1)).current;
  const breatheLoop = useRef<Animated.CompositeAnimation | null>(null);
  useEffect(() => {
    if (streaming) {
      breatheLoop.current = Animated.loop(
        Animated.sequence([
          Animated.timing(breatheAnim, { toValue: 0.6, duration: 600, useNativeDriver: true }),
          Animated.timing(breatheAnim, { toValue: 1, duration: 600, useNativeDriver: true }),
        ])
      );
      breatheLoop.current.start();
    } else {
      breatheLoop.current?.stop();
      breatheAnim.setValue(1);
    }
    return () => breatheLoop.current?.stop();
  }, [streaming, breatheAnim]);

  /** 头像尺寸按屏宽分档（窄屏更小释放消息区） */
  const avatarSize = isLandscape ? 36 : screenW < 380 ? 34 : 40;
  /** 气泡内容可用宽度（含图片限宽用） */
  const bubbleContentWidth = useMemo(() => {
    if (screenW < 380) return screenW * 0.82;
    if (screenW < 600) return screenW * 0.78;
    return screenW * 0.5; // 横屏/平板收窄
  }, [screenW]);

  /** 本轮发送上下文（停止生成时用于移除气泡 + 回填 + 对账） */
  const activeTurnRef = useRef<{
    userId: string;
    assistantId: string;
    content: string;
    baseline: number;
  } | null>(null);
  const stopRequestedRef = useRef(false);

  const doSend = useCallback(
    (content: string) => {
      const trimmed = content.trim();
      if (!trimmed || streaming) return;

      const now = Date.now();
      const userId = localId('user');
      const assistantLocalId = localId('assistant');
      activeTurnRef.current = {
        userId,
        assistantId: assistantLocalId,
        content: trimmed,
        baseline: messagesRef.current.length,
      };
      stopRequestedRef.current = false;

      setMessages(prev => [
        ...prev,
        { id: userId, role: 'user', content: trimmed, timestamp: now },
        { id: assistantLocalId, role: 'assistant', content: '', timestamp: now, streaming: true },
      ]);
      setInput('');
      setStreaming(true);
      scrollToBottom(true);

      const patchAssistant = (patch: Partial<ChatMessage>) => {
        setMessages(prev =>
          prev.map(m => (m.id === assistantLocalId ? { ...m, ...patch } : m))
        );
      };
      const appendDelta = (delta: string) => {
        setMessages(prev =>
          prev.map(m => (m.id === assistantLocalId ? { ...m, content: m.content + delta } : m))
        );
      };
      // V3：流式思考增量（think_tag_mode=fold 时服务端经 reasoning 事件推送）
      const appendReasoning = (delta: string) => {
        setMessages(prev =>
          prev.map(m =>
            m.id === assistantLocalId ? { ...m, reasoning: (m.reasoning || '') + delta } : m
          )
        );
      };

      streamRef.current = sendMessageStream(baseUrl, character.id, trimmed, {
        onChunk: delta => {
          appendDelta(delta);
          scrollToBottom();
        },
        onReasoning: delta => {
          appendReasoning(delta);
          scrollToBottom();
        },
        onEmotion: emo => {
          setExpressionFailed(false);
          setEmotion(emo);
        },
        onOptions: options => {
          // 辅助模式推荐选项（done 之前到达；渲染在气泡下方）
          patchAssistant({ suggestedOptions: options });
        },
        onDone: result => {
          if (stopRequestedRef.current) return;
          // V5：同步 user 消息服务端 id（本地 localId 与服务端 genMessageId 不一致，
          // 卷回/重新生成按 id 定位必须用服务端 id）
          if (result.userMessageId) {
            setMessages(prev =>
              prev.map(m => (m.id === userId ? { ...m, id: result.userMessageId! } : m))
            );
          }
          patchAssistant({
            id: result.messageId || assistantLocalId,
            content: result.content,
            timestamp: result.timestamp || now,
            emotion: result.emotion || undefined,
            streaming: false,
            failed: false,
            // [2026-12-19] 保留思考：独立 reasoning_content 通道（DeepSeek 等）的思考不在 content 里，
            // 服务端经 done.reasoning 附带；若清成 undefined，fold 模式下完成态折叠块会消失、历史也看不到。
            // content 内联  thinking 的情况仍由 renderItem 的 splitThink 兜底。
            reasoning: result.reasoning || undefined,
            // [2026-12-27] 本轮数值变更（变更值 + 理由）：服务端 done 事件附带，气泡即时展示
            stateChanges: result.stateChanges && result.stateChanges.length > 0 ? result.stateChanges : undefined,
          });
          setStreaming(false);
          if (result.emotion) {
            setExpressionFailed(false);
            setEmotion(result.emotion);
          }
          activeTurnRef.current = null;
          streamRef.current = null;
          // [2026-12-08] 流式成功完成即视为连接正常（清除断线条）
          setConnectionState('connected');
          refreshTokenUsage();
        },
        onError: err => {
          if (stopRequestedRef.current) return;
          patchAssistant({ streaming: false, failed: true });
          setStreaming(false);
          activeTurnRef.current = null;
          streamRef.current = null;
          console.warn('[Chat] SSE error:', err.code, err.message);
          // [2026-12-08] 网络类失败自动置为断开，顶栏断线条随之出现
          if (err.code === 'NETWORK') setConnectionState('failed');
          scrollToBottom();
        },
      });
    },
    [baseUrl, character.id, streaming, scrollToBottom, setConnectionState, refreshTokenUsage]
  );

  /**
   * [2026-10-22] 停止生成（Spec Task 6）：
   * 关闭 SSE → 服务端在 req close 时中止上游请求且本轮不落盘；
   * 客户端立即移除本轮两条气泡、回填原文，并在 700ms 后拉历史对账（竞态时以服务端为准）。
   */
  const handleStop = useCallback(() => {
    // [2026-12-19 v2.7.0] 续写 / 自驱的停止逻辑与普通发送不同，先分支处理
    const cont = continueRef.current;
    if (cont) {
      streamRef.current?.cancel();
      streamRef.current = null;
      stopRequestedRef.current = true;
      continueRef.current = null;
      setMessages(prev => prev.map(m => m.id === cont.messageId ? { ...m, content: cont.originalContent, streaming: false } : m));
      setStreaming(false);
      setSnack('已停止继续生成');
      return;
    }
    if (selfDriveTurnRef.current) {
      selfDriveAbortRef.current = true;
      streamRef.current?.cancel();
      streamRef.current = null;
      stopRequestedRef.current = true;
      const { placeholderId: ph, restore } = selfDriveTurnRef.current;
      if (restore) {
        // [2026-12-20 v2.8.3] 原地重生成被停止：恢复原自驱消息内容，不删除/不卷回
        setMessages(prev => prev.map(m => (m.id === ph ? {
          ...m,
          content: restore.content,
          reasoning: restore.reasoning,
          suggestedOptions: restore.suggestedOptions,
          streaming: false,
          failed: false,
        } : m)));
      } else {
        setMessages(prev => prev.filter(m => m.id !== ph));
      }
      selfDriveTurnRef.current = null;
      setStreaming(false);
      setSelfDriveBusy(false);
      // 解除串行循环的等待（EventSource cancel 不会触发 onDone/onError）
      selfDriveResolveRef.current?.();
      selfDriveResolveRef.current = null;
      setSnack('已停止角色自驱');
      return;
    }
    const turn = activeTurnRef.current;
    streamRef.current?.cancel();
    streamRef.current = null;
    stopRequestedRef.current = true;
    activeTurnRef.current = null;
    setStreaming(false);
    if (!turn) return;

    setMessages(prev => prev.filter(m => m.id !== turn.userId && m.id !== turn.assistantId));
    setInput(turn.content);
    setSnack('已停止，可修改后重发');

    setTimeout(async () => {
      try {
        const msgs = await fetchChatHistory(baseUrl, character.id);
        const persisted =
          msgs.length > turn.baseline &&
          msgs.slice(-2).some(m => m.role === 'user' && m.content === turn.content);
        if (persisted) {
          setMessages(msgs);
          setInput('');
          setSnack('服务端已完成本轮，已同步消息');
        }
      } catch {
        /* 对账失败忽略：下次进入对话时以服务端历史为准 */
      }
    }, 700);
  }, [baseUrl, character.id]);

  /** [2026-12-19 v2.7.0] 继续生成：对指定/最后一条 AI 回复追加续写（不新增用户消息，流式追加到原气泡） */
  const handleContinue = useCallback((messageId?: string) => {
    if (streaming) return;
    const list = messagesRef.current;
    const target = messageId
      ? list.find(m => m.id === messageId)
      : [...list].reverse().find(m => m.role === 'assistant');
    if (!target || target.role !== 'assistant') {
      setSnack('没有可续写的角色回复');
      return;
    }
    if (target.failed) {
      setSnack('该消息发送失败，请先重新生成');
      return;
    }
    const targetId = target.id;
    const originalContent = target.content;
    continueRef.current = { messageId: targetId, originalContent };
    stopRequestedRef.current = false;
    setMessages(prev => prev.map(m => (m.id === targetId ? { ...m, streaming: true } : m)));
    setStreaming(true);
    scrollToBottom(true);
    const patch = (p: Partial<ChatMessage>) => {
      setMessages(prev => prev.map(m => (m.id === targetId ? { ...m, ...p } : m)));
    };
    streamRef.current = continueMessageStream(baseUrl, character.id, { messageId: targetId }, {
      onChunk: delta => {
        setMessages(prev => prev.map(m => (m.id === targetId ? { ...m, content: m.content + delta } : m)));
        scrollToBottom();
      },
      onReasoning: delta => {
        setMessages(prev => prev.map(m => (m.id === targetId ? { ...m, reasoning: (m.reasoning || '') + delta } : m)));
        scrollToBottom();
      },
      onEmotion: emo => {
        setExpressionFailed(false);
        setEmotion(emo);
      },
      onOptions: options => patch({ suggestedOptions: options }),
      onDone: result => {
        if (stopRequestedRef.current) return;
        continueRef.current = null;
        patch({
          content: result.content || target.content,
          timestamp: result.timestamp || target.timestamp,
          emotion: result.emotion || target.emotion,
          streaming: false,
          failed: false,
          ...(result.reasoning ? { reasoning: result.reasoning } : {}),
          // [2026-12-27] 续写轮的数值变更同样挂到该条消息
          ...(result.stateChanges && result.stateChanges.length > 0 ? { stateChanges: result.stateChanges } : {}),
        });
        setStreaming(false);
        if (result.emotion) {
          setExpressionFailed(false);
          setEmotion(result.emotion);
        }
        streamRef.current = null;
        setConnectionState('connected');
        refreshTokenUsage();
      },
      onError: err => {
        if (stopRequestedRef.current) return;
        continueRef.current = null;
        patch({ content: originalContent, streaming: false });
        setStreaming(false);
        streamRef.current = null;
        if (err.code === 'NETWORK') setConnectionState('failed');
        setSnack(`继续生成失败：${err.message}`);
      },
    });
  }, [baseUrl, character.id, streaming, scrollToBottom, setConnectionState, refreshTokenUsage]);

  /**
   * [2026-12-20 v2.8.3] 单个自驱段的流式请求（新增自驱与原地重生成共用）。
   * replaceMessageId 存在时表示原地重生成：服务端只替换该条自驱消息，不会卷回前置消息。
   */
  const runSelfDriveSegment = useCallback(
    (
      placeholderId: string,
      meta: { hours: number; segmentIndex?: number; segmentTotal?: number; fromStoryTime?: string },
      replaceMessageId?: string,
    ) =>
      new Promise<void>((resolve, reject) => {
        const now = Date.now();
        selfDriveResolveRef.current = resolve;
        streamRef.current = selfDriveStream(baseUrl, character.id, {
          hours: meta.hours,
          ...(meta.segmentTotal && meta.segmentTotal > 1
            ? { segmentIndex: meta.segmentIndex, segmentTotal: meta.segmentTotal }
            : {}),
          ...(meta.fromStoryTime ? { fromStoryTime: meta.fromStoryTime } : {}),
          ...(replaceMessageId ? { replaceMessageId } : {}),
        }, {
          onChunk: delta => {
            setMessages(prev => prev.map(m => (m.id === placeholderId ? { ...m, content: m.content + delta } : m)));
            scrollToBottom();
          },
          onReasoning: delta => {
            setMessages(prev => prev.map(m => (m.id === placeholderId ? { ...m, reasoning: (m.reasoning || '') + delta } : m)));
            scrollToBottom();
          },
          onEmotion: emo => {
            setExpressionFailed(false);
            setEmotion(emo);
          },
          onOptions: options => {
            setMessages(prev => prev.map(m => (m.id === placeholderId ? { ...m, suggestedOptions: options } : m)));
          },
          onDone: result => {
            selfDriveResolveRef.current = null;
            if (selfDriveAbortRef.current) { resolve(); return; }
            setMessages(prev => prev.map(m => (m.id === placeholderId ? {
              ...m,
              id: result.messageId || placeholderId,
              content: result.content,
              timestamp: result.timestamp || now,
              emotion: result.emotion || undefined,
              streaming: false,
              failed: false,
              reasoning: result.reasoning || undefined,
              // [2026-12-27] 自驱轮数值变更
              stateChanges: result.stateChanges && result.stateChanges.length > 0 ? result.stateChanges : undefined,
            } : m)));
            if (result.emotion) {
              setExpressionFailed(false);
              setEmotion(result.emotion);
            }
            streamRef.current = null;
            resolve();
          },
          onError: err => {
            streamRef.current = null;
            selfDriveResolveRef.current = null;
            setMessages(prev => prev.map(m => (m.id === placeholderId ? {
              ...m,
              streaming: false,
              failed: true,
              // [2026-12-19 v2.7.1] 模型只吐协议标签时不保留标签碎片（服务端已拦截不落库）
              ...(err.code === 'EMPTY_PROSE'
                ? { content: '（自驱生成失败：模型只输出了协议标签，没有生成正文，请重试）' }
                : {}),
            } : m)));
            reject(new Error(err.message));
          },
        });
      }),
    [baseUrl, character.id, scrollToBottom],
  );

  /** [2026-12-20 v2.8.3] 自驱消息原地重新生成：只重跑该条自驱气泡，绝不卷回前一条消息 */
  const regenerateSelfDrive = useCallback(async (target: ChatMessage) => {
    if (streaming || selfDriveBusy || !target.selfDrive) return;
    const meta = target.selfDrive;
    const targetId = target.id;
    const restore = {
      content: target.content,
      reasoning: target.reasoning,
      suggestedOptions: target.suggestedOptions,
    };
    selfDriveAbortRef.current = false;
    stopRequestedRef.current = false;
    setStreaming(true);
    setSelfDriveBusy(true);
    // 原地复用目标气泡（清空旧内容等待新流），前置消息与后续消息一律保留
    setMessages(prev => prev.map(m => (m.id === targetId ? {
      ...m,
      content: '',
      reasoning: undefined,
      suggestedOptions: undefined,
      streaming: true,
      failed: false,
    } : m)));
    selfDriveTurnRef.current = { placeholderId: targetId, restore };
    scrollToBottom(true);
    try {
      await runSelfDriveSegment(targetId, {
        hours: meta.hours,
        ...(meta.segmentIndex && meta.segmentTotal ? { segmentIndex: meta.segmentIndex, segmentTotal: meta.segmentTotal } : {}),
        ...(meta.fromStoryTime ? { fromStoryTime: meta.fromStoryTime } : {}),
      }, targetId);
      setConnectionState('connected');
      scrollToBottom();
    } catch (segErr) {
      if (!selfDriveAbortRef.current) {
        setSnack(`角色自驱失败：${segErr instanceof Error ? segErr.message : String(segErr)}`);
      }
    } finally {
      selfDriveTurnRef.current = null;
      selfDriveResolveRef.current = null;
      streamRef.current = null;
      setSelfDriveBusy(false);
      setStreaming(false);
      refreshTokenUsage();
    }
  }, [streaming, selfDriveBusy, runSelfDriveSegment, scrollToBottom, setConnectionState, refreshTokenUsage]);

  const retryLast = useCallback(() => {
    // 找到最后一条失败气泡对应的用户消息，移除失败气泡后重发
    const failedIdx = [...messages].reverse().findIndex(m => m.failed);
    if (failedIdx < 0) return;
    const realIdx = messages.length - 1 - failedIdx;
    const failedMsg = messages[realIdx];
    // [2026-12-20 v2.8.3] 失败的自驱气泡：原地重跑自驱，不能按普通回复去找前置 user 消息卷回
    if (failedMsg?.selfDrive) {
      void regenerateSelfDrive(failedMsg);
      return;
    }
    // 向前找最近的 user 消息
    let userIdx = realIdx - 1;
    while (userIdx >= 0 && messages[userIdx].role !== 'user') userIdx -= 1;
    if (userIdx < 0) return;
    const content = messages[userIdx].content;
    setMessages(prev => prev.filter((_, i) => i !== realIdx && i !== userIdx));
    // 等待 setState 生效后再发送（streaming 闸门在同一渲染周期外）
    setTimeout(() => doSend(content), 50);
  }, [messages, doSend, regenerateSelfDrive]);

  /** [2026-12-19 v2.7.0] 角色自驱：按设定小时数与段数串行生成时间轴推进内容（每段一条 AI 消息） */
  const handleSelfDrive = useCallback(async () => {
    if (streaming || selfDriveBusy) return;
    const hours = Number(selfDriveHours);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 72) {
      setSnack('请输入有效的小时数（0 < 小时 ≤ 72）');
      return;
    }
    const total = Math.max(1, Math.min(4, Math.floor(Number(selfDriveSegments) || 1)));
    const segHours = Math.round((hours / total) * 100) / 100;
    const fromStoryTime = selfDriveFromTime.trim() || undefined;
    setSelfDriveVisible(false);
    selfDriveAbortRef.current = false;
    stopRequestedRef.current = false;
    setSelfDriveBusy(true);
    setStreaming(true);
    scrollToBottom(true);
    try {
      for (let i = 1; i <= total; i += 1) {
        if (selfDriveAbortRef.current) break;
        const localAssistantId = localId('selfdrive');
        const now = Date.now();
        setMessages(prev => [
          ...prev,
          {
            id: localAssistantId,
            role: 'assistant',
            content: '',
            timestamp: now,
            streaming: true,
            selfDrive: {
              hours: segHours,
              ...(fromStoryTime ? { fromStoryTime } : {}),
              ...(total > 1 ? { segmentIndex: i, segmentTotal: total } : {}),
            },
          },
        ]);
        selfDriveTurnRef.current = { placeholderId: localAssistantId };
        scrollToBottom(true);
        try {
          await runSelfDriveSegment(localAssistantId, {
            hours: segHours,
            ...(total > 1 ? { segmentIndex: i, segmentTotal: total } : {}),
            ...(fromStoryTime ? { fromStoryTime } : {}),
          });
          setConnectionState('connected');
          scrollToBottom();
        } catch (segErr) {
          if (!selfDriveAbortRef.current) {
            setSnack(`角色自驱失败：${segErr instanceof Error ? segErr.message : String(segErr)}`);
          }
          break;
        } finally {
          selfDriveTurnRef.current = null;
          selfDriveResolveRef.current = null;
        }
      }
    } finally {
      selfDriveTurnRef.current = null;
      selfDriveResolveRef.current = null;
      streamRef.current = null;
      setSelfDriveBusy(false);
      setStreaming(false);
      refreshTokenUsage();
    }
  }, [streaming, selfDriveBusy, selfDriveHours, selfDriveSegments, selfDriveFromTime, scrollToBottom, setConnectionState, refreshTokenUsage, runSelfDriveSegment]);

  /** 消息编辑（对齐桌面端 editMessage） */
  const openEditMessage = useCallback((msg: ChatMessage) => {
    setEditTarget(msg);
    setEditText(msg.content);
  }, []);

  const confirmEditMessage = useCallback(async () => {
    if (!editTarget || editBusy) return;
    if (!editText.trim()) {
      setSnack('消息内容不能为空');
      return;
    }
    setEditBusy(true);
    try {
      const res = await editMessage(baseUrl, character.id, editTarget.id, editText);
      const updated = res.message;
      setMessages(prev => prev.map(m => (m.id === editTarget.id ? {
        ...m,
        content: updated?.content ?? editText,
        timestamp: updated?.timestamp ?? m.timestamp,
      } : m)));
      setEditTarget(null);
      setSnack('消息已更新');
      refreshTokenUsage();
    } catch (err) {
      setSnack(err instanceof ApiError ? err.message : `编辑失败：${String(err)}`);
    } finally {
      setEditBusy(false);
    }
  }, [editTarget, editBusy, editText, baseUrl, character.id, refreshTokenUsage]);

  /** 上下文压缩（对齐桌面端 compressContext） */
  const handleCompress = useCallback(async () => {
    if (streaming || compressing) return;
    setCompressing(true);
    try {
      const res = await compressContext(baseUrl, character.id);
      if (res.noop) {
        setSnack(res.message || '当前对话历史在合理范围内，无需压缩');
        refreshTokenUsage();
        return;
      }
      if (res.success) {
        setSnack(res.message || '上下文已压缩');
        await loadHistory(false);
        await refreshTokenUsage();
      }
    } catch (err) {
      setSnack(err instanceof ApiError ? err.message : `压缩失败：${String(err)}`);
    } finally {
      setCompressing(false);
    }
  }, [streaming, compressing, baseUrl, character.id, loadHistory, refreshTokenUsage]);

  const handleVersionRestored = useCallback(async () => {
    await loadHistory(false);
    await refreshTokenUsage();
    setConnectionState('connected');
  }, [loadHistory, refreshTokenUsage, setConnectionState]);

  const handleMessageUpdated = useCallback((messageId: string, content: string) => {
    setMessages(prev => prev.map(m => (m.id === messageId ? { ...m, content } : m)));
    refreshTokenUsage();
  }, [refreshTokenUsage]);

  /** [2026-12-19 v2.6.0] 输入入口：斜杠命令对齐 PC（/clear /retry /roll /help + v2.7.0 /continue /ai-reply） */
  const handleSendOrCommand = useCallback((raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (trimmed.startsWith('/')) {
      if (streaming) {
        setSnack('正在回复中，请稍后再执行命令');
        return;
      }
      const cmd = trimmed.split(/\s+/)[0].toLowerCase();
      if (cmd === '/clear') { setClearDialogVisible(true); return; }
      if (cmd === '/retry') { retryLast(); return; }
      if (cmd === '/continue') { setInput(''); handleContinue(); return; }
      if (cmd === '/ai-reply' || cmd === '/ai') { setInput(''); setAssistError(null); setAssistMode('reply'); return; }
      if (cmd === '/roll') { setSnack(`掷点结果：${Math.floor(Math.random() * 100) + 1} / 100`); return; }
      if (cmd === '/help') { setHelpVisible(true); return; }
      setSnack(`未知命令：${cmd}（输入 /help 查看可用命令）`);
      return;
    }
    doSend(trimmed);
  }, [streaming, retryLast, doSend, handleContinue]);

  const doClear = useCallback(async () => {
    setClearing(true);
    try {
      await clearChat(baseUrl, character.id);
      setClearDialogVisible(false);
      // 清空后服务端已重置角色状态；loadHistory 收到空消息会弹出「选择开局人设」（与桌面端一致）
      await loadHistory();
    } catch (err) {
      const e = err instanceof ApiError ? err : null;
      setClearDialogVisible(false);
      console.warn('[Chat] clear failed:', e?.message || err);
      await loadHistory();
    } finally {
      setClearing(false);
    }
  }, [baseUrl, character.id, loadHistory]);

  /**
   * [2026-12-19 v2.5.0] 确认首轮人设并执行服务端首轮初始化（对齐桌面端 handleFirstRoundPersonaSelected）：
   * 人设匹配/初始值 → 写入角色状态 → 开场白落库；完成后刷新历史与 persona 显示。
   */
  const confirmFirstRound = useCallback(async (personaId: string | null) => {
    if (firstRoundBusy) return;
    setFirstRoundBusy(true);
    setFirstRoundError(null);
    try {
      const res = await initFirstRound(baseUrl, character.id, personaId);
      const hit = personaId ? firstRoundPersonas.find(p => p.id === personaId) : null;
      if (hit) {
        setPersonaName(hit.name || 'User');
        setPersonaAvatar(hit.avatarUrl ? assetUrl(baseUrl, hit.avatarUrl) : null);
      }
      setFirstRoundVisible(false);
      setFirstRoundSelectedId(null);
      // 不自动重开弹层：若开场白生成失败，仍允许用户直接开始输入
      await loadHistory(false);
      if (res.warnings && res.warnings.length > 0) setSnack(res.warnings.join('；'));
      else if (res.firstMessage) setSnack('已完成首轮初始化：人设、角色状态与开场白已就绪');
    } catch (err) {
      setFirstRoundError(err instanceof ApiError ? err.message : `首轮初始化失败：${String(err)}`);
    } finally {
      setFirstRoundBusy(false);
    }
  }, [baseUrl, character.id, firstRoundBusy, firstRoundPersonas, loadHistory]);

  /** [2026-12-19 v2.6.0] AI 代写 / 润色确认（对齐桌面端 AI回复 / 润色输入；代写不自动发送，只填入输入框） */
  const confirmAssist = useCallback(async () => {
    if (!assistMode || assistBusy) return;
    setAssistBusy(true);
    setAssistError(null);
    try {
      if (assistMode === 'reply') {
        const res = await generateUserReply(baseUrl, character.id, {
          instruction: input.trim() || undefined,
          person: assistPerson,
        });
        setInput(res.content);
        setSnack('AI 已代写回复并填入输入框，可编辑后发送');
      } else {
        const res = await polishInput(baseUrl, character.id, { text: input, person: assistPerson });
        setInput(res.content);
        setSnack('已润色输入框内容');
      }
      setAssistMode(null);
    } catch (err) {
      setAssistError(err instanceof ApiError ? err.message : `AI 辅助失败：${String(err)}`);
    } finally {
      setAssistBusy(false);
    }
  }, [assistMode, assistBusy, assistPerson, baseUrl, character.id, input]);

  /** [2026-12-19 v2.6.0] 导出对话（对齐桌面端导出对话）：调用 LAN 导出接口后走系统分享 */
  const doExport = useCallback(async (format: 'md' | 'json') => {
    if (exportBusy) return;
    setExportBusy(true);
    try {
      const res = await exportChat(baseUrl, character.id, format);
      setExportVisible(false);
      await Share.share({ title: res.filename, message: res.content });
    } catch (err) {
      setSnack(err instanceof ApiError ? err.message : `导出失败：${String(err)}`);
    } finally {
      setExportBusy(false);
    }
  }, [baseUrl, character.id, exportBusy]);

  /**
   * 断开连接（Spec: redesign-mobile-minimal-chat-client）：
   * 先取消在途流式请求（与服务端真中止一致），再回到连接页重新发现电脑端服务；
   * 阅读位置由卸载时的 persistProgress 兜底保存。
   */
  const handleDisconnect = useCallback(() => {
    streamRef.current?.cancel();
    streamRef.current = null;
    setDisconnectDialogVisible(false);
    disconnect();
  }, [disconnect]);

  /** [2026-12-08] 断线状态条「重试」：健康检查通过则恢复连接态；失败保持断开态仅提示 */
  const retryConnection = useCallback(async () => {
    setRetrying(true);
    try {
      await checkHealth(baseUrl);
      setConnectionState('connected');
    } catch {
      setSnack('仍无法连接，请确认电脑端已启动');
    } finally {
      setRetrying(false);
    }
  }, [baseUrl, setConnectionState]);

  // ==================== 图片生成（Spec: fix-android-chat-feature-parity / Task 8） ====================

  const runImageGeneration = useCallback(
    async (messageId: string, regenerate: boolean) => {
      if (generatingImageIds.has(messageId)) return;
      setGeneratingImageIds(prev => new Set(prev).add(messageId));
      const applyAttachment = (attachment: ImageAttachment) => {
        setMessages(prev => prev.map(m => (m.id === messageId ? { ...m, imageAttachment: attachment } : m)));
      };
      try {
        const result = await generateImage(baseUrl, character.id, messageId, regenerate);
        applyAttachment(result.imageAttachment);
        if (result.warnings?.length) setSnack(result.warnings[0]);
      } catch (err) {
        if (err instanceof ApiError) {
          // 服务端结构化错误：err.attachment 为错误态 imageAttachment（保留旧 history）
          if (err.attachment) {
            applyAttachment(err.attachment as ImageAttachment);
          }
          setSnack(`图片生成失败：${err.message}`);
        } else {
          setSnack(`图片生成失败：${String(err)}`);
        }
      } finally {
        setGeneratingImageIds(prev => {
          const next = new Set(prev);
          next.delete(messageId);
          return next;
        });
      }
    },
    [baseUrl, character.id, generatingImageIds],
  );

  const handleGenerateImage = useCallback(
    (messageId: string) => runImageGeneration(messageId, false),
    [runImageGeneration],
  );
  const handleRegenerateImage = useCallback(
    (messageId: string) => runImageGeneration(messageId, true),
    [runImageGeneration],
  );

  // ==================== 卷回 / 重新生成 / 复制（Spec: fix-android-chat-interaction-parity / Task 7） ====================

  /** 用户消息卷回到输入框：服务端截断该消息及之后 → 本地同步截断 → 内容填入输入框 */
  const handleRollback = useCallback(
    async (messageId: string) => {
      if (streaming) return;
      try {
        const result = await rollbackChat(baseUrl, character.id, messageId);
        setMessages(prev => {
          const idx = prev.findIndex(m => m.id === messageId);
          return idx === -1 ? prev : prev.slice(0, idx);
        });
        setInput(result.content);
        const rolledEvents = result.memoryRollback?.deletedEvents ?? 0;
        setSnack(rolledEvents > 0 ? `已卷回到输入框（记忆回退 ${rolledEvents} 条）` : '已卷回到输入框');
      } catch (err) {
        setSnack(`卷回失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [baseUrl, character.id, streaming],
  );

  /** AI 消息重新生成：自驱消息原地重跑；普通消息回退其前置 user 消息（含删除）→ 相同内容重发 */
  const handleRegenerate = useCallback(
    async (messageId: string) => {
      if (streaming) return;
      const idx = messages.findIndex(m => m.id === messageId);
      if (idx < 0) return;
      // [2026-12-20 v2.8.3] 自驱消息没有对应 user 消息：原地重生成，绝不卷回前置消息
      if (messages[idx].selfDrive) {
        void regenerateSelfDrive(messages[idx]);
        return;
      }
      let userIdx = idx - 1;
      while (userIdx >= 0 && messages[userIdx].role !== 'user') userIdx -= 1;
      if (userIdx < 0) {
        setSnack('未找到对应的用户消息，无法重新生成');
        return;
      }
      const userMsg = messages[userIdx];
      try {
        await rollbackChat(baseUrl, character.id, userMsg.id);
        setMessages(prev => prev.slice(0, userIdx));
        // 等待 setState 生效后再发送（与 retryLast 相同模式）
        setTimeout(() => doSend(userMsg.content), 50);
      } catch (err) {
        setSnack(`重新生成失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [baseUrl, character.id, messages, streaming, doSend, regenerateSelfDrive],
  );

  /** 复制消息正文（AI 消息剥离 <think> 后的可见内容） */
  const handleCopy = useCallback((content: string) => {
    Clipboard.setString(content);
    setSnack('已复制');
  }, []);

  /** 打开头像/立绘全屏查看器 */
  const openAvatarViewer = useCallback((url: string) => {
    setAvatarViewerUrl(url);
  }, []);

  // ==================== 渲染 ====================

  const styles = useMemo(
    () => createStyles(palette, readingPalette),
    [palette, readingPalette],
  );

  // L5：气泡最大宽度按屏宽分档；[2026-10-22] 行宽"全宽"档进一步释放宽度
  const bubbleMaxWidth = useMemo(() => {
    if (readingSettings.width === 'full') {
      if (screenW < 380) return '94%';
      if (screenW < 600) return '92%';
      return '72%';
    }
    if (screenW < 380) return '88%';
    if (screenW < 600) return '82%';
    return '56%';
  }, [screenW, readingSettings.width]);

  const openActions = useCallback((message: ChatMessage) => {
    setActionTarget(message);
  }, []);

  // Spec: redesign-mobile-minimal-chat-client —— ⋯ 菜单只保留阅读操作；
  // 记忆入口按 PC 记忆模式互斥二选一（off 时均不显示），断开连接需二次确认
  const menuItems: ActionSheetItem[] = useMemo(
    () => [
      // [2026-12-27] 对话多会话：切换 / 新建 / 重命名 / 删除（与桌面端共用同一份会话索引）
      {
        key: 'sessions',
        label: '对话会话',
        icon: 'view-list-outline',
        hint: '切换 / 新建 / 重命名 / 删除',
        disabled: streaming,
        onPress: () => setSessionSheetVisible(true),
      },
      {
        key: 'reading',
        label: '阅读外观',
        icon: 'book-open-page-variant-outline',
        hint: '字号 / 行距 / 主题 / 调暗',
        onPress: () => setReadingSheetVisible(true),
      },
      // Spec: improve-mobile-chat-memory-parity —— 开启叙事记忆时显示预览入口
      ...(memoryMode === 'narrative'
        ? [{
            key: 'narrative',
            label: '叙事记忆',
            icon: 'timeline-text-outline',
            hint: '事件 / 摘要 / 事实',
            onPress: () => setNarrativeSheetVisible(true),
          } as ActionSheetItem]
        : []),
      // [2026-12-19 v2.7.0] 对话模式全量对齐桌面端：配置 / 续写 / 自驱 / 压缩 / 质量检查 / 版本历史
      {
        key: 'config',
        label: '对话配置',
        icon: 'tune-variant',
        hint: 'AI 参数 / 记忆与知识库 / Token / 图片生成 / 风格学习 / 素材',
        disabled: streaming,
        onPress: () => setConfigSheetVisible(true),
      },
      {
        key: 'continue',
        label: '继续生成',
        icon: 'arrow-right-bold-box-outline',
        hint: '让角色接着最后一条回复继续写',
        disabled: streaming,
        onPress: () => handleContinue(),
      },
      {
        key: 'self-drive',
        label: '角色自驱',
        icon: 'robot-excited-outline',
        hint: '按小时推进剧情，角色自主行动',
        disabled: streaming,
        onPress: () => setSelfDriveVisible(true),
      },
      {
        key: 'compress',
        label: '上下文压缩',
        icon: 'archive-arrow-down-outline',
        hint: tokenUsage
          ? `已用 ${tokenUsage.used} / ${tokenUsage.total} tokens（${tokenUsage.percent}%）`
          : '较早消息生成摘要，保留最近 10 轮',
        disabled: streaming || compressing,
        onPress: () => handleCompress(),
      },
      {
        key: 'quality',
        label: '检查本次对话',
        icon: 'clipboard-check-outline',
        hint: '人设一致性 / 连贯性 / 情感表达 + AI 修正',
        disabled: streaming,
        onPress: () => setQualitySheetVisible(true),
      },
      {
        key: 'versions',
        label: '消息版本历史',
        icon: 'history',
        hint: '快照 / 恢复 / 删除',
        disabled: streaming,
        onPress: () => setVersionSheetVisible(true),
      },
      // [2026-12-19 v2.6.0] 对话模式对齐桌面端：角色状态 / 导出 / 斜杠命令帮助
      {
        key: 'state',
        label: '角色状态',
        icon: 'gauge',
        hint: '数值 / 阶段 / 调整与重置',
        onPress: () => setStateSheetVisible(true),
      },
      {
        key: 'export',
        label: '导出对话',
        icon: 'export-variant',
        hint: 'Markdown / JSON',
        onPress: () => setExportVisible(true),
      },
      {
        key: 'help',
        label: '斜杠命令帮助',
        icon: 'console',
        hint: '/clear /retry /continue /ai-reply /roll /help',
        onPress: () => setHelpVisible(true),
      },
      {
        key: 'clear',
        label: '清空上下文',
        icon: 'delete-sweep-outline',
        destructive: true,
        disabled: streaming,
        onPress: () => setClearDialogVisible(true),
      },
      {
        key: 'disconnect',
        label: '断开连接',
        icon: 'lan-disconnect',
        destructive: true,
        disabled: streaming,
        onPress: () => setDisconnectDialogVisible(true),
      },
    ],
    [streaming, memoryMode, tokenUsage, compressing, handleContinue, handleCompress],
  );

  const renderItem = ({ item, index }: { item: ChatMessage; index: number }) => {
    const isUser = item.role === 'user';
    const canGenerateImage =
      !isUser && imageGenEnabled && !item.streaming && !item.failed && !item.imageAttachment;
    // V3：思考内容三态渲染
    // [2026-12-19] 两条思考来源都要认：① content 内联  thinking（模型把思考写进正文）；
    // ② 独立 reasoning_content 通道（服务端经 done.reasoning / 历史消息 reasoning 字段下发，DeepSeek 等走这里）。
    const { reasoning: thinkFromContent, body: bodyWithoutThink } = splitThink(item.content);
    const mergedThink = item.reasoning || thinkFromContent;
    const showFoldedThink =
      !isUser && thinkTagMode === 'fold' && mergedThink.length > 0;
    const visibleThink = mergedThink;
    // [2026-12-19 v2.6.0] 清洗历史残留协议标签（状态/选项/表情/记忆），避免正文露出 <<<STATE_UPDATE>>> 等
    const displayBody = stripResidualProtocolTags(bodyWithoutThink);
    // V5：AI 序号（对齐 PC：之前 assistant 消息数 + 1）
    const aiSeq =
      !isUser ? messages.slice(0, index).filter(m => m.role === 'assistant').length + 1 : 0;
    // 气泡下方选项的左缩进（AI 侧对齐气泡起点 = 头像宽 + 间距）
    const belowIndent = !isUser ? avatarSize + 8 : 0;

    return (
      <View style={styles.msgRow}>
        <View style={[styles.bubbleRow, isUser && styles.bubbleRowUser, { maxWidth: bubbleMaxWidth }]}>
          {/* AI 气泡行：头像（点击全屏查看）+ 内容列 */}
          {!isUser && (
            <Pressable onPress={() => openAvatarViewer(portraitUrl)} hitSlop={6}>
              <Animated.View
                style={[styles.avatarWrap, { opacity: breatheAnim, width: avatarSize, height: avatarSize }]}
              >
                <Image
                  source={{ uri: portraitUrl }}
                  style={[styles.avatarImage, { width: avatarSize, height: avatarSize }]}
                  onError={() => { /* 回退到角色头像，portraitUrl 已处理 */ }}
                />
              </Animated.View>
            </Pressable>
          )}
          <View style={[styles.contentCol, isUser ? styles.contentColUser : styles.contentColAI]}>
            {/* V5：名字行（对齐 PC：用户名/角色名 + 情绪标签 + AI 序号徽章） */}
            <View style={[styles.nameRow, isUser && styles.nameRowUser]}>
              <RNText
                style={[styles.nameText, { color: isUser ? palette.nameUser : palette.nameAI }]}
                numberOfLines={1}
              >
                {isUser ? personaName : character.name || character.fileName}
              </RNText>
              {!isUser && item.emotion && (
                <RNText style={styles.emotionTag} numberOfLines={1}>
                  ({emotionLabel(item.emotion)})
                </RNText>
              )}
              {!isUser && aiSeq > 0 && (
                <View style={styles.seqBadge}>
                  <RNText style={styles.seqText}>#{aiSeq}</RNText>
                </View>
              )}
              {!isUser && item.selfDrive && (
                <View style={styles.selfDriveBadge}>
                  <RNText style={styles.selfDriveText}>
                    自驱 {item.selfDrive.hours}h
                    {item.selfDrive.segmentIndex && item.selfDrive.segmentTotal
                      ? ` ${item.selfDrive.segmentIndex}/${item.selfDrive.segmentTotal}`
                      : ''}
                  </RNText>
                </View>
              )}
            </View>
            <Pressable
              style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleAI]}
              onLongPress={() => openActions(item)}
              delayLongPress={400}
              android_ripple={undefined}
            >
              {/* V3：fold 模式思考折叠面板 */}
              {showFoldedThink && (
                <ThinkingPanel
                  text={visibleThink}
                  streamingThink={!!item.streaming && !!item.reasoning}
                  color={readingPalette.dialogue}
                  styles={styles}
                />
              )}
              {isUser ? (
                <RNText
                  style={[
                    styles.bubbleText,
                    styles.bubbleUserText,
                    {
                      fontSize: readingSettings.fontSize,
                      lineHeight: lineHeightOf(readingSettings),
                    },
                  ]}
                  textBreakStrategy={Platform.OS === 'android' ? 'highQuality' : undefined}
                >
                  {displayBody || '（空消息）'}
                </RNText>
              ) : (
                <RichMessageText
                  content={displayBody || (item.streaming ? '' : '（空回复）')}
                  settings={readingSettings}
                  palette={readingPalette}
                  color={readingPalette.text}
                />
              )}
              {item.streaming && displayBody === '' && !item.reasoning && (
                <ActivityIndicator
                  animating
                  size="small"
                  color={readingPalette.dialogue}
                  style={styles.thinking}
                />
              )}

              {/* 图片气泡 */}
              {!isUser && (item.imageAttachment || generatingImageIds.has(item.id)) && (
                <ImageBubble
                  baseUrl={baseUrl}
                  characterId={character.id}
                  messageId={item.id}
                  attachment={item.imageAttachment}
                  generating={generatingImageIds.has(item.id)}
                  maxImageWidth={bubbleContentWidth - (isLandscape ? 60 : 50)}
                  onRegenerate={handleRegenerateImage}
                  onRetry={handleGenerateImage}
                />
              )}

              {/* [2026-10-22] 气泡底部：时间 + 操作表入口（44×44 + hitSlop 8，替代常驻按钮行） */}
              <View style={styles.bubbleFooter}>
                <RNText style={[styles.time, isUser && styles.timeUser]}>
                  {formatTime(item.timestamp)}
                  {item.failed ? ' · 发送失败' : ''}
                </RNText>
                <Pressable
                  style={styles.dotsBtn}
                  onPress={() => openActions(item)}
                  hitSlop={8}
                  accessibilityLabel="消息操作"
                >
                  <Icon source="dots-horizontal" size={18} color={readingPalette.textSecondary} />
                </Pressable>
              </View>
            </Pressable>
          </View>
          {/* 用户气泡行：内容列 + 头像（persona 头像，点击全屏查看） */}
          {isUser && (
            <Pressable
              style={[styles.avatarWrap, styles.userAvatarWrap, { width: avatarSize, height: avatarSize }]}
              onPress={() =>
                personaAvatar ? openAvatarViewer(personaAvatar) : setSnack('当前人设未设置头像')
              }
              hitSlop={6}
            >
              {personaAvatar ? (
                <Image
                  source={{ uri: personaAvatar }}
                  style={[styles.avatarImage, { width: avatarSize, height: avatarSize }]}
                />
              ) : (
                <View style={[styles.userAvatarCircle, { width: avatarSize, height: avatarSize, borderRadius: avatarSize / 2 }]}>
                  <RNText style={styles.userAvatarText}>{personaName.charAt(0).toUpperCase()}</RNText>
                </View>
              )}
            </Pressable>
          )}
        </View>

        {/* [2026-12-27] 本轮数值变更（变更值 + 理由）：与 PC 气泡展示一致 */}
        {!isUser && !item.streaming && !item.failed && (item.stateChanges?.length ?? 0) > 0 && (
          <View style={[styles.stateChangesWrap, { marginLeft: belowIndent }]}>
            <RNText style={styles.stateChangesTitle}>本轮数值</RNText>
            {item.stateChanges!.map(c => (
              <View key={`${item.id}-sc-${c.key}`} style={styles.stateChangeRow}>
                <RNText style={styles.stateChangeLabel}>{c.label}</RNText>
                <RNText
                  style={[
                    styles.stateChangeDelta,
                    { color: c.delta > 0 ? palette.primary : palette.error },
                  ]}
                >
                  {c.delta > 0 ? `+${c.delta}` : String(c.delta)}
                </RNText>
                {!!c.reason && (
                  <RNText style={styles.stateChangeReason} numberOfLines={2}>
                    {c.reason}
                  </RNText>
                )}
              </View>
            ))}
          </View>
        )}

        {/* V3：辅助模式推荐选项（点击填入输入框，可编辑后发送；≥44dp 横向滚动） */}
        {!isUser && !item.streaming && !item.failed && (item.suggestedOptions?.length ?? 0) > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={[styles.optionsScroll, { marginLeft: belowIndent }]}
            contentContainerStyle={styles.optionsWrap}
            keyboardShouldPersistTaps="handled"
          >
            {item.suggestedOptions!.map((opt, i) => (
              <Pressable
                key={`${item.id}-opt-${i}`}
                style={styles.optionChip}
                onPress={() => {
                  setInput(opt);
                  setSnack('已填入输入框，可编辑后发送');
                }}
                disabled={streaming}
                android_ripple={{ color: palette.surfaceVariant, borderless: false }}
              >
                <RNText style={styles.optionText} numberOfLines={2}>
                  {opt}
                </RNText>
              </Pressable>
            ))}
          </ScrollView>
        )}

        {item.failed && (
          <View style={[styles.failedRow, { marginLeft: belowIndent }]}>
            <Button
              mode="text"
              compact
              onPress={retryLast}
              labelStyle={styles.retryLabel}
              style={styles.retryBtn}
              icon="refresh"
            >
              重试
            </Button>
          </View>
        )}
      </View>
    );
  };

  const canSend = input.trim().length > 0 && !streaming;
  const title = character.name || character.fileName;

  return (
    <View style={[styles.root, { backgroundColor: readingPalette.background }]}>
      {/* 阅读区暗色优先：夜间纯黑用浅色状态栏图标 */}
      <StatusBar barStyle={readingPalette.isDark ? 'light-content' : 'dark-content'} />

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator animating size="large" />
          <Text style={styles.centerText}>正在加载对话历史…</Text>
        </View>
      ) : loadError ? (
        <View style={styles.center}>
          <Text style={styles.errorText}>{loadError}</Text>
          <Button mode="contained-tonal" onPress={() => loadHistory()}>
            重新加载
          </Button>
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={messages}
          extraData={readingSettings}
          keyExtractor={m => m.id}
          renderItem={renderItem}
          contentContainerStyle={[
            styles.list,
            // [2026-12-08] 断线条为覆盖式（不改变列表内距），避免断开瞬间已读内容整体位移
            { paddingTop: insets.top + 60, paddingBottom: 12 },
          ]}
          keyboardShouldPersistTaps="handled"
          // [2026-12-08] 图片惰性加载：限制挂载窗口与批渲染量，离屏图片不发起解码，
          // 长列表滚动不因图片解码掉帧（Android 额外裁剪离屏子树）
          windowSize={5}
          maxToRenderPerBatch={6}
          initialNumToRender={8}
          removeClippedSubviews={Platform.OS === 'android'}
          onScroll={onListScroll}
          onScrollBeginDrag={cancelForceBottom}
          scrollEventThrottle={16}
          onViewableItemsChanged={onViewableItemsChanged}
          viewabilityConfig={viewabilityConfig}
          onScrollEndDrag={persistProgress}
          onMomentumScrollEnd={persistProgress}
          onContentSizeChange={(_, contentH) => {
            // L7：缓存内容高度（Fabric 上 onScroll 的 contentSize.height 可能为 0，
            // 此处参数是可靠来源），保证 isNearBottomRef 的距离计算始终有据可依
            if (contentH > 0) lastContentHRef.current = contentH;
            // [2026-12-20 v2.8.1] 强制回底窗口内：新批次内容渲染导致尺寸变化时立刻追补贴底
            // （修复长列表点击"最新"需多次点击才能到底的问题）
            if (Date.now() < forceBottomUntilRef.current) {
              requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: false }));
              return;
            }
            // 仅流式输出期间自动跟随底部；静态浏览历史时任何
            // 内容尺寸变化（图片加载/windowing 重布局）都不再强制滚底
            if (streaming) scrollToBottom();
          }}
          onScrollToIndexFailed={info => {
            // 阅读进度恢复：高度未知时先按平均高度估算偏移，再重试一次；仍失败则回底
            if (scrollRetryRef.current < 1) {
              scrollRetryRef.current += 1;
              listRef.current?.scrollToOffset({
                offset: Math.max(0, info.averageItemLength * info.index),
                animated: false,
              });
              setTimeout(() => {
                listRef.current?.scrollToIndex({
                  index: info.index,
                  viewPosition: 0,
                  animated: false,
                });
              }, 80);
            } else {
              scrollRetryRef.current = 0;
              scrollToBottom(true);
            }
          }}
          ListEmptyComponent={
            <View style={styles.center}>
              <Text style={styles.centerText}>开始和 {character.name || '角色'} 聊天吧</Text>
            </View>
          }
        />
      )}

      {/* [2026-10-22] 顶部悬浮头：完整态 52dp / 收起态 40dp 胶囊 */}
      {/* [2026-10-23] headerWrap 改为 top:0，内部先铺一条状态栏高度不透明遮挡带：
          此前列表内容会滚到状态栏区域，消息文字/头像与时钟、电量图标叠在一起（实测截图可见） */}
      <View style={styles.headerWrap} pointerEvents="box-none">
        <View
          style={{
            width: '100%',
            height: insets.top,
            backgroundColor: readingPalette.appbar,
          }}
          pointerEvents="none"
        />
        {headerCollapsed ? (
          <View style={[styles.capsule, { maxWidth: screenW - 32 }]}>
            <Pressable
              style={styles.capsuleBtn}
              onPress={backToList}
              accessibilityLabel="返回角色列表"
              hitSlop={4}
            >
              <Icon source="chevron-left" size={24} color={readingPalette.onAppbar} />
            </Pressable>
            <Pressable style={styles.capsuleTitleWrap} onPress={() => setHeaderCollapsed(false)}>
              <RNText style={styles.capsuleTitle} numberOfLines={1}>
                {title}
              </RNText>
            </Pressable>
            <Pressable
              style={styles.capsuleBtn}
              onPress={() => setMenuVisible(true)}
              accessibilityLabel="更多"
              hitSlop={4}
            >
              <Icon source="dots-horizontal" size={22} color={readingPalette.onAppbar} />
            </Pressable>
          </View>
        ) : (
          <View style={styles.headerBar}>
            <Pressable
              style={styles.headerBtn}
              onPress={backToList}
              accessibilityLabel="返回角色列表"
              hitSlop={4}
            >
              <Icon source="chevron-left" size={26} color={readingPalette.onAppbar} />
            </Pressable>
            <View style={styles.headerTitleWrap}>
              <RNText style={styles.headerTitle} numberOfLines={1}>
                {title}
              </RNText>
            </View>
            <Pressable
              style={styles.headerBtn}
              onPress={() => setMenuVisible(true)}
              accessibilityLabel="更多"
              hitSlop={4}
            >
              <Icon source="dots-horizontal" size={24} color={readingPalette.onAppbar} />
            </Pressable>
          </View>
        )}

        {/* [2026-12-08] 轻量断线状态条：置于悬浮头内（绝对定位父级），不推挤消息列表；
            discovering 显示重连中，disconnected/failed 显示断开 + 重试，connected/idle 不渲染 */}
        {(connectionState === 'discovering' ||
          connectionState === 'disconnected' ||
          connectionState === 'failed') && (
          <View
            pointerEvents="auto"
            style={[
              styles.connBar,
              { backgroundColor: readingPalette.appbar, borderBottomColor: readingPalette.divider },
            ]}
          >
            {connectionState === 'discovering' ? (
              <>
                <ActivityIndicator animating size={14} color={readingPalette.textSecondary} />
                <RNText style={[styles.connText, { color: readingPalette.textSecondary }]}>
                  正在重新连接…
                </RNText>
              </>
            ) : (
              <>
                <RNText style={[styles.connText, { color: palette.error }]}>已断开连接</RNText>
                {/* 条高固定 40dp，用 hitSlop 把可点区补足到 ≥48dp（不撑破条高） */}
                <Button
                  mode="text"
                  compact
                  onPress={retryConnection}
                  loading={retrying}
                  disabled={retrying}
                  style={styles.connRetry}
                  contentStyle={styles.connRetryContent}
                  labelStyle={styles.connRetryLabel}
                  textColor={readingPalette.text}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  重试
                </Button>
              </>
            )}
          </View>
        )}
      </View>

      {/* [2026-10-22] 回到最新浮条（离开底部 >80dp 出现，位于输入坞上方） */}
      {showJumpToLatest && !loading && (
        <Pressable
          style={[
            styles.jumpPill,
            { bottom: dockHeight + 12, backgroundColor: readingPalette.surface, borderColor: readingPalette.divider },
          ]}
          onPress={() => scrollToBottom(true)}
        >
          <Icon source="chevron-down" size={18} color={readingPalette.text} />
          <RNText style={styles.jumpText}>最新</RNText>
        </Pressable>
      )}

      {/* 输入坞：拇指区固定，流式期间可编辑；发送/停止双态 */}
      <View
        onLayout={e => setDockHeight(e.nativeEvent.layout.height)}
        style={[
          styles.dockOuter,
          {
            backgroundColor: readingPalette.background,
            borderTopColor: readingPalette.divider,
            paddingBottom: Math.max(insets.bottom, 8) + kbHeight,
          },
        ]}
      >
        {/* [2026-12-19 v2.7.0] Token 使用量条（对齐桌面端 TokenUsageBar）：使用量 / 进度 / 一键压缩 */}
        {tokenUsage && (
          <View style={styles.tokenBar}>
            <View style={[styles.tokenBarTrack, { backgroundColor: readingPalette.divider }]}>
              <View
                style={[
                  styles.tokenBarFill,
                  {
                    width: `${Math.max(0, Math.min(100, tokenUsage.percent))}%`,
                    backgroundColor: tokenUsage.needsCompact
                      ? palette.error
                      : tokenUsage.percent > 50
                        ? '#d97706'
                        : readingPalette.dialogue,
                  },
                ]}
              />
            </View>
            <RNText style={[styles.tokenText, { color: readingPalette.textSecondary }]} numberOfLines={1}>
              {tokenUsage.used} / {tokenUsage.total} tokens · {tokenUsage.percent}%
            </RNText>
            <Pressable
              style={[styles.tokenBtn, { borderColor: readingPalette.divider }]}
              disabled={streaming || compressing}
              onPress={handleCompress}
              accessibilityLabel="压缩上下文"
            >
              {compressing ? (
                <ActivityIndicator size={10} color={readingPalette.dialogue} />
              ) : (
                <RNText style={[styles.tokenBtnText, { color: readingPalette.dialogue }]}>压缩</RNText>
              )}
            </Pressable>
          </View>
        )}
        {/* [2026-12-19 v2.6.0] 对话模式对齐桌面端：AI 代写用户回复 / 润色输入 */}
        <View style={styles.dockTools}>
          <Pressable
            style={[styles.toolChip, { borderColor: readingPalette.divider }]}
            disabled={streaming}
            onPress={() => { setAssistError(null); setAssistMode('reply'); }}
            accessibilityLabel="AI 代写回复"
          >
            <RNText style={[styles.toolChipText, { color: streaming ? readingPalette.textSecondary : readingPalette.dialogue }]}>
              AI 代写
            </RNText>
          </Pressable>
          <Pressable
            style={[styles.toolChip, { borderColor: readingPalette.divider }]}
            disabled={streaming}
            onPress={() => {
              if (!input.trim()) { setSnack('请先输入需要润色的内容'); return; }
              setAssistError(null);
              setAssistMode('polish');
            }}
            accessibilityLabel="润色输入"
          >
            <RNText style={[styles.toolChipText, { color: streaming ? readingPalette.textSecondary : readingPalette.dialogue }]}>
              润色
            </RNText>
          </Pressable>
          <Pressable
            style={[styles.toolChip, { borderColor: readingPalette.divider }]}
            disabled={streaming}
            onPress={() => setSelfDriveVisible(true)}
            accessibilityLabel="角色自驱"
          >
            <RNText style={[styles.toolChipText, { color: streaming ? readingPalette.textSecondary : readingPalette.dialogue }]}>
              自驱
            </RNText>
          </Pressable>
          <Pressable
            style={[styles.toolChip, { borderColor: readingPalette.divider }]}
            disabled={streaming}
            onPress={() => setHelpVisible(true)}
            accessibilityLabel="斜杠命令帮助"
          >
            <RNText style={[styles.toolChipText, { color: readingPalette.textSecondary }]}>
              / 命令
            </RNText>
          </Pressable>
        </View>
        <View style={styles.dock}>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder={streaming ? '对方正在回复…可继续输入' : '输入消息…（/help 查看命令）'}
            mode="outlined"
            multiline
            textColor={readingPalette.text}
            placeholderTextColor={readingPalette.textSecondary}
            outlineColor={readingPalette.divider}
            activeOutlineColor={readingPalette.dialogue}
            style={[styles.input, { backgroundColor: readingPalette.surface }]}
            contentStyle={styles.inputContent}
          />
          <Pressable
            accessibilityLabel={streaming ? '停止生成' : '发送'}
            style={[
              styles.sendBtn,
              {
                backgroundColor: streaming
                  ? palette.error
                  : canSend
                    ? palette.primary
                    : palette.outline,
              },
            ]}
            disabled={!streaming && !canSend}
            onPress={streaming ? handleStop : () => handleSendOrCommand(input)}
            android_ripple={{ color: 'rgba(255,255,255,0.2)', borderless: true }}
          >
            <Icon
              source={streaming ? 'stop' : 'arrow-up'}
              size={22}
              color={streaming || canSend ? palette.onPrimary : palette.onSurfaceVariant}
            />
          </Pressable>
        </View>
      </View>

      {/* [2026-10-22] 调暗覆盖层：不拦截任何手势 */}
      {readingSettings.dim > 0 && (
        <View
          pointerEvents="none"
          style={[styles.dim, { opacity: readingSettings.dim / 100 }]}
        />
      )}

      <Portal>
        <Dialog visible={clearDialogVisible} onDismiss={() => setClearDialogVisible(false)}>
          <Dialog.Title>清空上下文</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodyMedium">将清空该角色在电脑端的对话记录与叙事记忆，并将角色状态重置为角色卡默认值（与桌面端一致）。清空后需重新选择开局人设，确定吗？</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setClearDialogVisible(false)}>取消</Button>
            <Button onPress={doClear} loading={clearing} textColor={palette.error}>
              清空
            </Button>
          </Dialog.Actions>
        </Dialog>
        {/* [2026-12-19 v2.5.0] 首轮初始化：与桌面端一致，空对话/清空后必须选择开局人设 */}
        <Dialog visible={firstRoundVisible} dismissable={false} onDismiss={() => {}}>
          <Dialog.Title>选择开局人设</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodySmall" style={{ color: palette.onSurfaceVariant, marginBottom: 8 }}>
              与电脑端一致：选择人设后将初始化角色状态并载入开场白。
            </Text>
            {firstRoundLoading ? (
              <View style={{ paddingVertical: 20, alignItems: 'center' }}>
                <ActivityIndicator animating />
              </View>
            ) : firstRoundPersonas.length === 0 ? (
              <View style={{ gap: 8 }}>
                <Text style={{ color: palette.error }}>{firstRoundError || '暂无可用人设'}</Text>
                <Button mode="outlined" onPress={openFirstRound}>重试加载</Button>
                <Button
                  mode="text"
                  onPress={() => confirmFirstRound(null)}
                  loading={firstRoundBusy}
                  disabled={firstRoundBusy}
                >
                  使用通用设定（不绑定人设）
                </Button>
              </View>
            ) : (
              <ScrollView style={{ maxHeight: 300 }}>
                {firstRoundPersonas.map(p => {
                  const active = p.id === firstRoundSelectedId;
                  return (
                    <Pressable
                      key={p.id}
                      onPress={() => setFirstRoundSelectedId(p.id)}
                      style={[
                        styles.personaOption,
                        active && { borderColor: palette.primary, backgroundColor: palette.surfaceVariant },
                      ]}
                    >
                      <RNText style={{ color: palette.onSurface, fontWeight: active ? '700' : '500' }}>
                        {p.name}{p.isGeneric ? '（通用）' : ''}
                      </RNText>
                      {!!p.description && (
                        <RNText
                          numberOfLines={2}
                          style={{ color: palette.onSurfaceVariant, fontSize: 12, marginTop: 2 }}
                        >
                          {p.description}
                        </RNText>
                      )}
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
            {!!firstRoundError && firstRoundPersonas.length > 0 && (
              <Text style={{ color: palette.error, marginTop: 8 }}>{firstRoundError}</Text>
            )}
          </Dialog.Content>
          <Dialog.Actions>
            {firstRoundPersonas.length > 0 && (
              <Button
                onPress={() => firstRoundSelectedId && confirmFirstRound(firstRoundSelectedId)}
                loading={firstRoundBusy}
                disabled={!firstRoundSelectedId || firstRoundBusy}
              >
                确定
              </Button>
            )}
          </Dialog.Actions>
        </Dialog>
        {/* Spec: redesign-mobile-minimal-chat-client —— 断开连接二次确认 */}
        <Dialog visible={disconnectDialogVisible} onDismiss={() => setDisconnectDialogVisible(false)}>
          <Dialog.Title>断开连接？</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodyMedium">将回到连接页并重新搜索电脑端服务。</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setDisconnectDialogVisible(false)}>取消</Button>
            <Button onPress={handleDisconnect} textColor={palette.error}>
              断开
            </Button>
          </Dialog.Actions>
        </Dialog>
        {/* [2026-12-19 v2.6.0] AI 代写 / 润色：人称视角选择（对齐桌面端 AI回复 / 润色输入） */}
        <Dialog
          visible={assistMode !== null}
          onDismiss={() => { if (!assistBusy) setAssistMode(null); }}
        >
          <Dialog.Title>{assistMode === 'polish' ? '润色输入' : 'AI 代写回复'}</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodySmall" style={{ color: palette.onSurfaceVariant, marginBottom: 8 }}>
              {assistMode === 'polish'
                ? 'AI 将按当前人设润色输入框中的文字，结果替换输入框内容（可继续编辑）。'
                : (input.trim()
                  ? '输入框中的文字将作为写作指令，AI 按当前人设代写你的下一句回复并填入输入框（不自动发送）。'
                  : 'AI 将按当前人设代写你的下一句回复并填入输入框，可编辑后发送。')}
            </Text>
            <RNText style={{ fontSize: 12, color: palette.onSurfaceVariant, marginBottom: 6 }}>人称视角</RNText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {([['first', '第一人称（我）'], ['second', '第二人称（你）'], ['third', '第三人称（名字）']] as const).map(([key, label]) => {
                const active = assistPerson === key;
                return (
                  <Pressable
                    key={key}
                    onPress={() => setAssistPerson(key)}
                    style={[
                      styles.assistChip,
                      { borderColor: palette.outline },
                      active && { backgroundColor: palette.primary, borderColor: palette.primary },
                    ]}
                  >
                    <RNText style={{ fontSize: 12, color: active ? palette.onPrimary : palette.onSurface }}>
                      {label}
                    </RNText>
                  </Pressable>
                );
              })}
            </View>
            {!!assistError && (
              <Text style={{ color: palette.error, marginTop: 8 }}>{assistError}</Text>
            )}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setAssistMode(null)} disabled={assistBusy}>取消</Button>
            <Button onPress={confirmAssist} loading={assistBusy} disabled={assistBusy}>生成</Button>
          </Dialog.Actions>
        </Dialog>
        {/* [2026-12-19 v2.6.0] 导出对话（对齐桌面端 ExportDialog） */}
        <Dialog visible={exportVisible} onDismiss={() => { if (!exportBusy) setExportVisible(false); }}>
          <Dialog.Title>导出对话</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodySmall" style={{ color: palette.onSurfaceVariant }}>
              导出当前角色的完整对话记录，可通过系统分享保存或发送。
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setExportVisible(false)} disabled={exportBusy}>取消</Button>
            <Button onPress={() => doExport('md')} loading={exportBusy} disabled={exportBusy}>Markdown</Button>
            <Button onPress={() => doExport('json')} disabled={exportBusy}>JSON</Button>
          </Dialog.Actions>
        </Dialog>
        {/* [2026-12-19 v2.6.0] 斜杠命令帮助（对齐桌面端 /help） */}
        <Dialog visible={helpVisible} onDismiss={() => setHelpVisible(false)}>
          <Dialog.Title>斜杠命令</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodyMedium">
              /clear　清空上下文（含记忆与状态重置）{'\n'}
              /retry　重试最后一条失败消息{'\n'}
              /continue　让角色继续生成上一条回复{'\n'}
              /ai-reply　AI 代写你的下一句回复{'\n'}
              /roll　掷 1d100{'\n'}
              /help　显示本帮助
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setHelpVisible(false)}>知道了</Button>
          </Dialog.Actions>
        </Dialog>
        {/* [2026-12-19 v2.7.0] 消息编辑（对齐桌面端 editMessage） */}
        <Dialog visible={editTarget !== null} onDismiss={() => { if (!editBusy) setEditTarget(null); }}>
          <Dialog.Title>编辑消息</Dialog.Title>
          <Dialog.Content>
            <TextInput
              mode="outlined"
              multiline
              value={editText}
              onChangeText={setEditText}
              textColor={palette.onSurface}
              style={{ minHeight: 140, backgroundColor: palette.surface }}
            />
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setEditTarget(null)} disabled={editBusy}>取消</Button>
            <Button onPress={confirmEditMessage} loading={editBusy} disabled={editBusy}>保存</Button>
          </Dialog.Actions>
        </Dialog>
        {/* [2026-12-19 v2.7.0] 角色自驱（对齐桌面端 SelfDriveModal）：小时数 + 分段 + 起始剧情时间 */}
        <Dialog visible={selfDriveVisible} onDismiss={() => { if (!selfDriveBusy) setSelfDriveVisible(false); }}>
          <Dialog.Title>角色自驱</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodySmall" style={{ color: palette.onSurfaceVariant, marginBottom: 8 }}>
              不输入任何消息，让角色按指定时长自主推进剧情（可分段串行生成多条回复）。
            </Text>
            <TextInput
              mode="outlined"
              dense
              label="推进时长（小时，0~168）"
              value={selfDriveHours}
              onChangeText={t => setSelfDriveHours(t.replace(/[^0-9.]/g, ''))}
              keyboardType="numeric"
              style={{ backgroundColor: palette.surface }}
            />
            <RNText style={{ fontSize: 12, color: palette.onSurfaceVariant, marginTop: 8, marginBottom: 4 }}>
              分段生成（每段一条消息）
            </RNText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {[1, 2, 3, 4].map(n => {
                const active = selfDriveSegments === n;
                return (
                  <Pressable
                    key={n}
                    onPress={() => setSelfDriveSegments(n)}
                    style={[
                      styles.assistChip,
                      { borderColor: palette.outline },
                      active && { backgroundColor: palette.primary, borderColor: palette.primary },
                    ]}
                  >
                    <RNText style={{ fontSize: 12, color: active ? palette.onPrimary : palette.onSurface }}>
                      {n === 1 ? '单段' : `${n} 段`}
                    </RNText>
                  </Pressable>
                );
              })}
            </View>
            <TextInput
              mode="outlined"
              dense
              label="起始剧情时间（可选，如：第三天 傍晚）"
              value={selfDriveFromTime}
              onChangeText={setSelfDriveFromTime}
              style={{ backgroundColor: palette.surface, marginTop: 8 }}
            />
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setSelfDriveVisible(false)} disabled={selfDriveBusy}>取消</Button>
            <Button
              onPress={handleSelfDrive}
              loading={selfDriveBusy}
              disabled={selfDriveBusy || streaming}
            >
              开始自驱
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>

      {/* "⋯" 底部菜单：阅读外观 / 记忆预览（按 PC 模式）/ 清空上下文 / 断开连接 */}
      <ActionSheet
        visible={menuVisible}
        onDismiss={() => setMenuVisible(false)}
        title="会话与阅读"
        subtitle={title}
        items={menuItems}
      />

      {/* 消息操作表（长按 400ms 或点气泡右下 ⋯） */}
      <MessageActionSheet
        visible={actionTarget !== null}
        onDismiss={() => setActionTarget(null)}
        message={actionTarget}
        isUser={actionTarget?.role === 'user'}
        streaming={streaming}
        canGenerateImage={
          !!actionTarget &&
          actionTarget.role !== 'user' &&
          imageGenEnabled &&
          !actionTarget.streaming &&
          !actionTarget.failed &&
          !actionTarget.imageAttachment
        }
        generatingImage={!!actionTarget && generatingImageIds.has(actionTarget.id)}
        onCopy={handleCopy}
        onRegenerate={handleRegenerate}
        onRollback={handleRollback}
        onGenerateImage={handleGenerateImage}
        onViewPortrait={() => openAvatarViewer(portraitUrl)}
        onContinue={(id) => handleContinue(id)}
        canContinue={
          !!actionTarget &&
          actionTarget.role === 'assistant' &&
          !actionTarget.streaming &&
          !actionTarget.failed &&
          messages.length > 0 &&
          messages[messages.length - 1]?.id === actionTarget.id
        }
        onEdit={openEditMessage}
      />

      <NarrativeMemorySheet
        visible={narrativeSheetVisible}
        onDismiss={() => setNarrativeSheetVisible(false)}
        baseUrl={baseUrl}
        characterId={character.id}
      />
      <ReadingSettingsSheet
        visible={readingSheetVisible}
        onDismiss={() => setReadingSheetVisible(false)}
      />
      {/* [2026-12-19 v2.6.0] 角色状态面板（对齐桌面端 StatePanel） */}
      <StateSheet
        visible={stateSheetVisible}
        onDismiss={() => setStateSheetVisible(false)}
        baseUrl={baseUrl}
        characterId={character.id}
        onSnack={setSnack}
      />
      {/* [2026-12-19 v2.7.0] 完整配置面板 / 版本历史 / 对话质量检查 */}
      <ConfigSheet
        visible={configSheetVisible}
        onDismiss={() => setConfigSheetVisible(false)}
        baseUrl={baseUrl}
        characterId={character.id}
        onSaved={handleConfigSaved}
        onOpenNarrative={() => setNarrativeSheetVisible(true)}
        onSnack={setSnack}
      />
      {/* [2026-12-27] 对话多会话：切换 / 新建 / 重命名 / 删除（与桌面端同一份会话索引） */}
      <SessionSheet
        visible={sessionSheetVisible}
        onDismiss={() => setSessionSheetVisible(false)}
        baseUrl={baseUrl}
        characterId={character.id}
        streaming={streaming}
        onChanged={handleSessionChanged}
        onSnack={setSnack}
      />
      <VersionHistorySheet
        visible={versionSheetVisible}
        onDismiss={() => setVersionSheetVisible(false)}
        baseUrl={baseUrl}
        characterId={character.id}
        onRestored={() => { handleVersionRestored(); }}
        onSnack={setSnack}
      />
      <QualityCheckSheet
        visible={qualitySheetVisible}
        onDismiss={() => setQualitySheetVisible(false)}
        baseUrl={baseUrl}
        characterId={character.id}
        onMessageUpdated={handleMessageUpdated}
        onSnack={setSnack}
      />

      {/* V5：头像/立绘全屏查看器（捏合缩放/双击/单击关闭） */}
      <AvatarViewer
        visible={avatarViewerUrl !== null}
        url={avatarViewerUrl}
        onDismiss={() => setAvatarViewerUrl(null)}
      />

      <Snackbar visible={snack !== null} onDismiss={() => setSnack(null)} duration={2500}>
        {snack || ''}
      </Snackbar>
    </View>
  );
}

/** V4：主题化样式工厂（palette 驱动外壳；readingPalette 驱动正文与头顶阅读区） */
function createStyles(p: Palette, rp: ReadingPalette) {
  return StyleSheet.create({
    root: { flex: 1 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10 },
    centerText: { color: rp.textSecondary },
    errorText: { color: p.error, textAlign: 'center', lineHeight: 20 },

    // [2026-12-19 v2.5.0] 首轮「选择开局人设」选项
    personaOption: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: p.outline,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      marginBottom: 8,
    },

    // [2026-10-22] 悬浮顶栏
    headerWrap: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      zIndex: 10,
      elevation: 12,
      alignItems: 'center',
    },
    headerBar: {
      width: '100%',
      height: 52,
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: rp.appbar,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: rp.divider,
      paddingHorizontal: 4,
    },
    headerBtn: {
      width: 48,
      height: 48,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 24,
    },
    headerTitleWrap: { flex: 1, minWidth: 0, paddingHorizontal: 4 },
    headerTitle: { color: rp.onAppbar, fontSize: 17, fontWeight: '700' },
    capsule: {
      marginTop: 6,
      height: 48,
      minWidth: 200,
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: rp.appbar,
      borderRadius: 24,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: rp.divider,
      paddingHorizontal: 2,
      shadowColor: '#000',
      shadowOpacity: 0.18,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
      elevation: 8,
    },
    // [2026-12-08] 单手操作：胶囊内返回/⋯ 触控区 48×48（原 44×40 不足 48dp）
    capsuleBtn: {
      width: 48,
      height: 48,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 24,
    },
    capsuleTitleWrap: { flex: 1, minWidth: 0, paddingHorizontal: 4 },
    capsuleTitle: { color: rp.onAppbar, fontSize: 14, fontWeight: '700' },

    // [2026-12-08] 断线状态条（全宽 40dp；位于绝对定位悬浮头内部，不占列表布局）
    connBar: {
      width: '100%',
      height: 40,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingLeft: 16,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    connText: { fontSize: 12, fontWeight: '600' },
    connRetry: { marginLeft: 'auto' },
    // 条高 40dp，按钮本体 40 + hitSlop 上下各 8 = 可点区 56dp（≥单手操作 48dp 下限）
    connRetryContent: { minHeight: 40, paddingHorizontal: 8 },
    connRetryLabel: { fontSize: 12, marginVertical: 0 },

    // V4：圆形头像（AI 左 / 用户右）
    avatarWrap: {
      borderRadius: 999,
      borderWidth: 2,
      borderColor: p.glassBg,
      overflow: 'hidden',
      backgroundColor: p.surfaceVariant,
      marginRight: 8,
      alignSelf: 'flex-start',
      marginTop: 2,
    },
    avatarImage: { borderRadius: 999 },
    userAvatarWrap: { marginRight: 0, marginLeft: 8, borderColor: 'transparent' },
    userAvatarCircle: { backgroundColor: p.primary, alignItems: 'center', justifyContent: 'center' },
    userAvatarText: { color: p.onPrimary, fontSize: 12, fontWeight: '700' },

    // 消息外层容器（气泡行 + 选项区）
    msgRow: { marginBottom: 2 },
    contentCol: { flexShrink: 1, minWidth: 0 },
    contentColUser: { alignItems: 'flex-end' },
    contentColAI: { alignItems: 'flex-start' },
    nameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 4,
      paddingHorizontal: 4,
    },
    nameRowUser: { justifyContent: 'flex-end' },
    nameText: { fontSize: 12, fontWeight: '700' },
    emotionTag: { color: p.onSurfaceVariant, fontSize: 11 },
    seqBadge: {
      backgroundColor: p.glassBg,
      borderRadius: 8,
      paddingHorizontal: 5,
      paddingVertical: 1,
      minWidth: 24,
      alignItems: 'center',
    },
    seqText: { color: p.onSurfaceVariant, fontSize: 9, fontWeight: '600' },

    list: { paddingHorizontal: 12 },
    bubbleRow: {
      marginBottom: 10,
      flexDirection: 'row',
      // V5（D2 修复）：头像与名字行顶对齐（对齐 PC .chat-msg-inner 默认顶对齐）
      alignItems: 'flex-start',
    },
    // V5（D3 修复）：用户消息整体右对齐
    bubbleRowUser: { justifyContent: 'flex-end' },
    // V5：气泡几何对齐 PC CSS 基准（圆角 18、小角 4 位于底角、内边距 16/12）
    bubble: {
      borderRadius: 18,
      paddingHorizontal: 16,
      paddingVertical: 12,
      minWidth: 0,
    },
    bubbleUser: {
      backgroundColor: rp.bubbleUser,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      borderBottomRightRadius: 4,
      borderBottomLeftRadius: 18,
      shadowColor: '#000',
      shadowOpacity: 0.1,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 2 },
      elevation: 2,
    },
    bubbleAI: {
      backgroundColor: rp.bubbleAI,
      borderWidth: 1,
      borderColor: rp.bubbleAIBorder,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      borderBottomRightRadius: 18,
      borderBottomLeftRadius: 4,
      shadowColor: '#000',
      shadowOpacity: 0.05,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 1 },
      elevation: 1,
    },
    // 用户气泡正文（AI 正文排印由 RichMessageText 下发）
    bubbleText: { fontSize: 16, lineHeight: 26, flexShrink: 1, minWidth: 0 },
    bubbleUserText: { color: rp.bubbleUserText },
    thinking: { marginVertical: 4 },
    bubbleFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      marginTop: 2,
      marginBottom: -6,
    },
    time: { fontSize: 10, opacity: 0.7 },
    timeUser: { color: rp.bubbleUserText },
    dotsBtn: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: -8,
    },
    failedRow: { flexDirection: 'row', alignItems: 'center' },
    retryBtn: { marginTop: 2 },
    retryLabel: { color: p.error, fontSize: 12 },

    // V3：思考折叠面板（think_tag_mode=fold）
    thinkWrap: {
      backgroundColor: rp.surface,
      borderRadius: 12,
      padding: 8,
      marginBottom: 6,
    },
    thinkHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 32,
    },
    thinkToggle: { color: rp.dialogue, fontSize: 13, width: 14 },
    thinkLabel: { color: rp.textSecondary, fontSize: 12, fontWeight: '600', flex: 1 },
    thinkBody: {
      color: rp.textSecondary,
      fontSize: 12,
      lineHeight: 18,
      marginTop: 6,
    },

    // 辅助模式推荐选项 chips（≥44dp，超宽横向滚动）
    optionsScroll: { marginTop: 4, marginBottom: 8, maxWidth: '100%' },
    optionsWrap: { gap: 8, paddingRight: 8 },
    optionChip: {
      minHeight: 44,
      justifyContent: 'center',
      backgroundColor: rp.surface,
      borderColor: rp.divider,
      borderWidth: 1,
      borderRadius: 22,
      paddingHorizontal: 14,
      paddingVertical: 8,
      maxWidth: 280,
    },
    optionText: { color: rp.dialogue, fontSize: 14, lineHeight: 20 },

    // [2026-12-27] 本轮数值变更（变更值 + 理由）
    stateChangesWrap: {
      marginTop: 6,
      marginBottom: 4,
      paddingVertical: 6,
      paddingHorizontal: 8,
      borderRadius: 8,
      backgroundColor: rp.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: rp.divider,
      maxWidth: 320,
      gap: 2,
    },
    stateChangesTitle: { color: rp.textSecondary, fontSize: 10, fontWeight: '700', letterSpacing: 0.5 },
    stateChangeRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' },
    stateChangeLabel: { color: rp.dialogue, fontSize: 11, fontWeight: '700' },
    stateChangeDelta: { fontSize: 11, fontWeight: '700' },
    stateChangeReason: { color: rp.textSecondary, fontSize: 11, flexShrink: 1 },

    // [2026-10-22] 回到最新浮条（高度 ≥48dp，满足单手触控下限）
    jumpPill: {
      position: 'absolute',
      right: 14,
      zIndex: 6,
      elevation: 6,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      height: 48,
      paddingHorizontal: 14,
      borderRadius: 24,
      borderWidth: StyleSheet.hairlineWidth,
      shadowColor: '#000',
      shadowOpacity: 0.15,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 2 },
    },
    jumpText: { fontSize: 13, fontWeight: '600' },

    // [2026-10-22] 输入坞
    dockOuter: {
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    // [2026-12-19 v2.7.0] Token 使用条 + 自驱徽章
    tokenBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 10,
      paddingTop: 5,
    },
    tokenBarTrack: {
      width: 56,
      height: 4,
      borderRadius: 2,
      overflow: 'hidden',
    },
    tokenBarFill: { height: 4, borderRadius: 2 },
    tokenText: { flex: 1, fontSize: 10 },
    tokenBtn: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
    },
    tokenBtnText: { fontSize: 11, fontWeight: '600' },
    selfDriveBadge: {
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 5,
      backgroundColor: p.surfaceVariant,
    },
    selfDriveText: { fontSize: 10, fontWeight: '600', color: p.onSurfaceVariant },
    dockTools: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 10,
      paddingTop: 6,
    },
    toolChip: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
    },
    toolChipText: { fontSize: 12, fontWeight: '600' },
    assistChip: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
    },
    dock: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 8,
      paddingHorizontal: 10,
      paddingTop: 6,
    },
    input: {
      flex: 1,
      maxHeight: 120,
      borderRadius: 22,
    },
    inputContent: { paddingTop: 10, paddingBottom: 10, paddingHorizontal: 8 },
    sendBtn: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // 调暗覆盖层
    dim: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: '#000',
      zIndex: 20,
      elevation: 20,
    },
  });
}
