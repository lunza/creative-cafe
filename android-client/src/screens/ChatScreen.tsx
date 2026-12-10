/**
 * 对话页（Spec: add-android-chat-client / R5 + fix-android-chat-feature-parity / Task 7-9）
 *
 * 历史加载、SSE 流式逐字更新、情绪立绘切换（失败回退头像）、清空上下文、失败重试；
 * V2 新增：配置弹层（已移除）、图片气泡（生成/重生成/历史切换/全屏）、记忆表格查看、table 事件提示；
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
  fetchChatHistory,
  fetchExpressions,
  fetchPersonas,
  generateImage,
  getSessionConfig,
  rollbackChat,
} from '../api/client';
import { sendMessageStream, type StreamHandle } from '../api/sse';
import { useAppStore } from '../store';
import { themeOf, type Palette } from '../theme';
import type { ChatMessage, ExpressionEntry, ImageAttachment } from '../types';
import { emotionLabel } from '../types';
import { MemoryTableSheet } from '../components/MemoryTableSheet';
import { NarrativeMemorySheet } from '../components/NarrativeMemorySheet';
import { ImageBubble } from '../components/ImageBubble';
import { AvatarViewer } from '../components/AvatarViewer';
import { RichMessageText } from '../components/RichMessageText';
import { ReadingSettingsSheet } from '../components/ReadingSettingsSheet';
import { ActionSheet, MessageActionSheet, type ActionSheetItem } from '../components/MessageActionSheet';
import { useReadingStore, loadReadingProgress, saveReadingProgress } from '../readingStore';
import { readingPaletteOf, type ReadingPalette } from '../readingTheme';
import { lineHeightOf } from '../readingSettings';
import { touchRecentChat, summarizeMessage } from '../recentChatsStore';
import { splitThink } from '../utils/think';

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

  // V2：表格查看 / 提示条（[2026-12-08] 配置弹层已移除，配置只在 PC 端修改）
  const [tableSheetVisible, setTableSheetVisible] = useState(false);
  // Spec: improve-mobile-chat-memory-parity —— 叙事记忆只读预览 + 记忆模式（来自 PC 配置）
  const [narrativeSheetVisible, setNarrativeSheetVisible] = useState(false);
  const [memoryMode, setMemoryMode] = useState<'narrative' | 'table' | 'off'>('off');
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
    const distanceFromBottom = contentH - layoutMeasurement.height - contentOffset.y;
    const near = distanceFromBottom <= NEAR_BOTTOM_THRESHOLD;
    if (near !== isNearBottomRef.current) {
      isNearBottomRef.current = near;
      setShowJumpToLatest(!near);
    }
  }, []);

  const scrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollToBottom = useCallback(
    (immediate = false) => {
      if (immediate) {
        // 主动调用（发送消息/历史加载完成）：强制跟随并恢复底部状态
        isNearBottomRef.current = true;
        setShowJumpToLatest(false);
        if (scrollTimer.current) {
          clearTimeout(scrollTimer.current);
          scrollTimer.current = null;
        }
        requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: false }));
        return;
      }
      // 内容变化触发的跟随：仅当流式期间用户仍在底部附近时执行
      if (!isNearBottomRef.current) return;
      if (scrollTimer.current) return;
      scrollTimer.current = setTimeout(() => {
        scrollTimer.current = null;
        if (!isNearBottomRef.current) return;
        requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: false }));
      }, 200);
    },
    [],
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

  const loadHistory = useCallback(async () => {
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
  }, [baseUrl, character.id, scrollToBottom]);

  useEffect(() => {
    loadHistory();
    // 读取 PC 端配置（图片生成入口可见性 + 思考内容处理模式 + persona）
    getSessionConfig(baseUrl, character.id)
      .then(async c => {
        setImageGenEnabled(c.customParameters?.image_gen_enabled === true);
        setMemoryMode(c.memoryMode ?? (c.memoryTableEnabled ? 'table' : 'off'));
        const mode = c.customParameters?.think_tag_mode;
        if (mode === 'strip_render' || mode === 'fold' || mode === 'strip') {
          setThinkTagMode(mode);
        }
        // V5：解析当前 persona（用户名 + 头像）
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
        }
      })
      .catch(() => setImageGenEnabled(false));
    return () => {
      streamRef.current?.cancel();
    };
  }, [loadHistory, baseUrl, character.id]);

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
    touchRecentChat({
      id: character.id,
      name: character.name || character.fileName,
      avatarUrl: character.avatarUrl,
      summary: summarizeMessage(last.content),
    }).catch(() => {});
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
        onTable: result => {
          setSnack(`记忆表格已更新（执行 ${result.executed} 条指令）`);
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
            // 完成后清理流式思考字段（fold 模式改为从 content 中提取统一渲染）
            reasoning: undefined,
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
    [baseUrl, character.id, streaming, scrollToBottom, setConnectionState]
  );

  /**
   * [2026-10-22] 停止生成（Spec Task 6）：
   * 关闭 SSE → 服务端在 req close 时中止上游请求且本轮不落盘；
   * 客户端立即移除本轮两条气泡、回填原文，并在 700ms 后拉历史对账（竞态时以服务端为准）。
   */
  const handleStop = useCallback(() => {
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

  const retryLast = useCallback(() => {
    // 找到最后一条失败气泡对应的用户消息，移除失败气泡后重发
    const failedIdx = [...messages].reverse().findIndex(m => m.failed);
    if (failedIdx < 0) return;
    const realIdx = messages.length - 1 - failedIdx;
    // 向前找最近的 user 消息
    let userIdx = realIdx - 1;
    while (userIdx >= 0 && messages[userIdx].role !== 'user') userIdx -= 1;
    if (userIdx < 0) return;
    const content = messages[userIdx].content;
    setMessages(prev => prev.filter((_, i) => i !== realIdx && i !== userIdx));
    // 等待 setState 生效后再发送（streaming 闸门在同一渲染周期外）
    setTimeout(() => doSend(content), 50);
  }, [messages, doSend]);

  const doClear = useCallback(async () => {
    setClearing(true);
    try {
      await clearChat(baseUrl, character.id);
      setClearDialogVisible(false);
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

  /** AI 消息重新生成：回退其前置 user 消息（含删除）→ 相同内容重发（对齐 PC retryMessage 效果） */
  const handleRegenerate = useCallback(
    async (messageId: string) => {
      if (streaming) return;
      const idx = messages.findIndex(m => m.id === messageId);
      if (idx < 0) return;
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
    [baseUrl, character.id, messages, streaming, doSend],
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
      {
        key: 'reading',
        label: '阅读外观',
        icon: 'book-open-page-variant-outline',
        hint: '字号 / 行距 / 主题 / 调暗',
        onPress: () => setReadingSheetVisible(true),
      },
      // Spec: improve-mobile-chat-memory-parity —— 按 PC 记忆模式显示对应预览入口
      ...(memoryMode === 'narrative'
        ? [{
            key: 'narrative',
            label: '叙事记忆',
            icon: 'timeline-text-outline',
            hint: '事件 / 摘要 / 事实',
            onPress: () => setNarrativeSheetVisible(true),
          } as ActionSheetItem]
        : memoryMode === 'table'
          ? [{
              key: 'table',
              label: '记忆表格',
              icon: 'table-of-contents',
              onPress: () => setTableSheetVisible(true),
            } as ActionSheetItem]
          : []),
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
    [streaming, memoryMode],
  );

  const renderItem = ({ item, index }: { item: ChatMessage; index: number }) => {
    const isUser = item.role === 'user';
    const canGenerateImage =
      !isUser && imageGenEnabled && !item.streaming && !item.failed && !item.imageAttachment;
    // V3：思考内容三态渲染
    const { reasoning: thinkFromContent, body: bodyWithoutThink } = splitThink(item.content);
    const showFoldedThink =
      !isUser && thinkTagMode === 'fold' && (thinkFromContent.length > 0 || (item.streaming && !!item.reasoning));
    const visibleThink = item.streaming ? item.reasoning || thinkFromContent : thinkFromContent;
    const displayBody = bodyWithoutThink;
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
              {item.streaming && item.content === '' && !item.reasoning && (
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
          <Button mode="contained-tonal" onPress={loadHistory}>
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
          scrollEventThrottle={16}
          onViewableItemsChanged={onViewableItemsChanged}
          viewabilityConfig={viewabilityConfig}
          onScrollEndDrag={persistProgress}
          onMomentumScrollEnd={persistProgress}
          onContentSizeChange={(_, contentH) => {
            // L7：缓存内容高度（Fabric 上 onScroll 的 contentSize.height 可能为 0，
            // 此处参数是可靠来源），保证 isNearBottomRef 的距离计算始终有据可依
            if (contentH > 0) lastContentHRef.current = contentH;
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
          styles.dock,
          {
            backgroundColor: readingPalette.background,
            borderTopColor: readingPalette.divider,
            paddingBottom: Math.max(insets.bottom, 8) + kbHeight,
          },
        ]}
      >
        <TextInput
          value={input}
          onChangeText={setInput}
          placeholder={streaming ? '对方正在回复…可继续输入' : '输入消息…'}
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
          onPress={streaming ? handleStop : () => doSend(input)}
          android_ripple={{ color: 'rgba(255,255,255,0.2)', borderless: true }}
        >
          <Icon
            source={streaming ? 'stop' : 'arrow-up'}
            size={22}
            color={streaming || canSend ? palette.onPrimary : palette.onSurfaceVariant}
          />
        </Pressable>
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
            <Text variant="bodyMedium">将删除该角色在本机的对话记录并开始新对话（与桌面端共享同一存储），确定吗？</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setClearDialogVisible(false)}>取消</Button>
            <Button onPress={doClear} loading={clearing} textColor={palette.error}>
              清空
            </Button>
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
      />

      {/* V2：记忆表格弹层 */}
      <MemoryTableSheet
        visible={tableSheetVisible}
        onDismiss={() => setTableSheetVisible(false)}
        baseUrl={baseUrl}
        characterId={character.id}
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
    dock: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 8,
      paddingHorizontal: 10,
      paddingTop: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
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
