/**
 * 角色列表页（Spec: add-android-chat-client / R4）
 * Material 3 角色卡列表：头像/名称/描述摘要/tags、名称与 tags 即时搜索、下拉刷新、空态提示。
 * V3：主题切换按钮 + 亮/暗主题适配。
 * V6：收藏功能 + 排序对齐 PC 端（CharacterSelectorPanel）——收藏置顶（组内保持服务端
 *     返回顺序），非收藏在后；搜索先过滤再分组；收藏经服务端持久化与 PC 端数据互通。
 * [2026-10-22] 躺读快捷续聊（Spec: refactor-mobile-bedside-chat-ux / Task 8）：
 *     顶部"继续上次对话"大卡片（≥88dp，最多 3 条，随搜索过滤，角色删除时自动清理）。
 * [2026-12-08] 收敛为纯对话瘦客户端（Spec: redesign-mobile-minimal-chat-client / Task 2）：
 *     移除角色卡编辑/删除/新建入口（配置能力回归 PC 端），仅保留搜索、收藏置顶、进入对话；
 *     顶部新增轻量连接状态条（重连中 / 已断开 + 重试）；空态改为引导到 PC 端创建并刷新。
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  FlatList,
  RefreshControl,
  StyleSheet,
  TouchableOpacity,
} from 'react-native';
import {
  Appbar,
  Searchbar,
  Card,
  Text,
  Chip,
  ActivityIndicator,
  Button,
  Avatar,
  IconButton,
  Snackbar,
  Icon,
} from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ApiError,
  assetUrl,
  checkHealth,
  fetchCharacters,
  fetchFavorites,
  saveFavorites,
  type FavoriteItem,
} from '../api/client';
import { useAppStore } from '../store';
import { themeOf, type Palette } from '../theme';
import type { CharacterSummary } from '../types';
import { loadRecentChats, type RecentChat } from '../recentChatsStore';
import { clearReadingProgress } from '../readingStore';

export function CharacterListScreen() {
  const baseUrl = useAppStore(s => s.baseUrl)!;
  const disconnect = useAppStore(s => s.disconnect);
  const openChat = useAppStore(s => s.openChat);
  const connectionState = useAppStore(s => s.connectionState);
  const setConnectionState = useAppStore(s => s.setConnectionState);
  const themeMode = useAppStore(s => s.themeMode);
  const toggleTheme = useAppStore(s => s.toggleTheme);
  const { palette } = themeOf(themeMode);

  const [characters, setCharacters] = useState<CharacterSummary[]>([]);
  const [favorites, setFavorites] = useState<FavoriteItem[]>([]);
  const [recents, setRecents] = useState<RecentChat[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [snack, setSnack] = useState<string | null>(null);

  const styles = useMemo(() => createStyles(palette), [palette]);

  const load = useCallback(
    async (mode: 'initial' | 'refresh') => {
      if (mode === 'refresh') setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        // 先并行拉取角色列表与收藏（收藏失败不阻断列表）；最近会话需要角色列表与 LAN 摘要接口
        const [list, favs] = await Promise.all([
          fetchCharacters(baseUrl),
          fetchFavorites(baseUrl).catch(() => [] as FavoriteItem[]),
        ]);
        setCharacters(list);
        setFavorites(favs);
        // [2026-12-18] B-02：最近会话不落本地业务数据；仅存角色 id 顺序，
        // 名称/头像取自列表，摘要从电脑端实时拉取；已删除角色的记录与阅读进度一并清理
        const { items, removedIds } = await loadRecentChats(baseUrl, list).catch(() => ({
          items: [] as RecentChat[],
          removedIds: [] as string[],
        }));
        setRecents(items);
        removedIds.forEach(id => {
          clearReadingProgress(id).catch(() => {});
        });
      } catch (err) {
        const e = err instanceof ApiError ? err : null;
        setError(e ? e.message : `加载失败：${String(err)}`);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [baseUrl]
  );

  useEffect(() => {
    load('initial');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** [2026-12-08] 断开条上的「重试」：健康检查通过则恢复连接态并刷新列表 */
  const retryConnection = useCallback(async () => {
    setRetrying(true);
    try {
      await checkHealth(baseUrl);
      setConnectionState('connected');
      await load('refresh');
    } catch {
      // 失败保持断开态（不改变 disconnected / failed 语义），仅提示
      setSnack('仍无法连接，请确认电脑端已启动');
    } finally {
      setRetrying(false);
    }
  }, [baseUrl, setConnectionState, load]);

  const favoriteNames = useMemo(
    () => new Set(favorites.map(f => f.fileName)),
    [favorites]
  );

  /**
   * 排序对齐 PC 端 CharacterSelectorPanel.sortedCharacters：
   * 先按搜索词过滤 → 收藏在前（组内保持服务端返回顺序）→ 非收藏在后（原顺序）。
   */
  const sorted = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? characters.filter(
          c =>
            c.name.toLowerCase().includes(q) ||
            c.tags.some(t => String(t).toLowerCase().includes(q))
        )
      : characters;
    if (favoriteNames.size === 0) return filtered;
    const favs = filtered.filter(c => favoriteNames.has(c.id));
    const rest = filtered.filter(c => !favoriteNames.has(c.id));
    return [...favs, ...rest];
  }, [characters, query, favoriteNames]);

  /** [2026-10-22] 最近会话：随搜索词过滤，仅保留角色仍在列表中的记录 */
  const characterMap = useMemo(() => {
    const map = new Map<string, CharacterSummary>();
    characters.forEach(c => map.set(c.id, c));
    return map;
  }, [characters]);

  const visibleRecents = useMemo(() => {
    const q = query.trim().toLowerCase();
    return recents.filter(r => {
      if (!characterMap.has(r.id)) return false;
      if (!q) return true;
      return r.name.toLowerCase().includes(q) || r.summary.toLowerCase().includes(q);
    });
  }, [recents, query, characterMap]);

  /** 收藏切换：乐观更新 + 全量 PUT（与 PC 端共用服务端持久化） */
  const toggleFavorite = useCallback(
    (item: CharacterSummary) => {
      const isFav = favoriteNames.has(item.id);
      const next: FavoriteItem[] = isFav
        ? favorites.filter(f => f.fileName !== item.id)
        : [...favorites, { fileName: item.id, addedAt: Date.now() }];
      setFavorites(next);
      setSnack(isFav ? '已取消收藏' : `已收藏「${item.name || item.fileName}」`);
      saveFavorites(baseUrl, next).catch(() => {
        // 保存失败回滚本地状态并提示（下次刷新以服务端为准）
        setFavorites(favorites);
        setSnack('收藏保存失败，请检查服务端连接');
      });
    },
    [baseUrl, favorites, favoriteNames]
  );

  const renderItem = ({ item }: { item: CharacterSummary }) => {
    const isFav = favoriteNames.has(item.id);
    return (
      <TouchableOpacity onPress={() => openChat(item)} activeOpacity={0.7}>
        <Card style={styles.card} mode="elevated">
          <Card.Title
            title={item.name || item.fileName}
            titleStyle={styles.cardTitle}
            subtitle={item.description ? undefined : '暂无简介'}
            subtitleNumberOfLines={1}
            left={props => (
              <Avatar.Image
                {...props}
                size={48}
                source={{ uri: assetUrl(baseUrl, item.avatarUrl) }}
                style={styles.avatar}
              />
            )}
            right={() => (
              <IconButton
                icon={isFav ? 'heart' : 'heart-outline'}
                size={22}
                onPress={() => toggleFavorite(item)}
                iconColor={isFav ? '#EC4899' : palette.onSurfaceVariant}
                style={styles.favBtn}
                accessibilityLabel={isFav ? '取消收藏' : '收藏'}
              />
            )}
          />
          {item.description ? (
            <Card.Content>
              <Text variant="bodySmall" numberOfLines={2} style={styles.desc}>
                {item.description}
              </Text>
            </Card.Content>
          ) : null}
          {item.tags.length > 0 && (
            <Card.Content style={styles.tagRow}>
              {item.tags.slice(0, 4).map(t => (
                <Chip key={t} compact style={styles.tag} textStyle={styles.tagText}>
                  {t}
                </Chip>
              ))}
              {item.tags.length > 4 && (
                <Text variant="labelSmall" style={styles.tagMore}>
                  +{item.tags.length - 4}
                </Text>
              )}
            </Card.Content>
          )}
        </Card>
      </TouchableOpacity>
    );
  };

  /** [2026-12-08] 顶部轻量连接状态条：disconnected/failed 提示断开并提供重试 */
  const showDisconnected = connectionState === 'disconnected' || connectionState === 'failed';

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      {/* [2026-10-23] statusBarHeight={0}：外层 SafeAreaView 已消费顶部安全区，
          Paper 的 Appbar 默认再叠加一次 insets.top，导致顶栏高度翻倍（实测 109dp） */}
      <Appbar.Header style={styles.appbar} statusBarHeight={0}>
        <Appbar.Content title="角色列表" titleStyle={styles.appbarTitle} />
        <Appbar.Action
          icon={themeMode === 'dark' ? 'white-balance-sunny' : 'weather-night'}
          onPress={toggleTheme}
        />
        <Appbar.Action icon="link-off" onPress={disconnect} />
      </Appbar.Header>

      {/* [2026-12-08] 连接状态条：普通流式布局，不覆盖列表内容 */}
      {connectionState === 'discovering' ? (
        <View style={styles.statusBar}>
          <ActivityIndicator animating size={14} color={palette.primary} />
          <Text style={styles.statusText}>正在重新连接…</Text>
        </View>
      ) : showDisconnected ? (
        <View style={[styles.statusBar, styles.statusBarWarn]}>
          <Text style={[styles.statusText, styles.statusTextWarn]}>已断开连接</Text>
          <Button
            mode="text"
            compact
            onPress={retryConnection}
            loading={retrying}
            disabled={retrying}
            style={styles.statusRetry}
            contentStyle={styles.statusRetryContent}
            labelStyle={styles.statusRetryLabel}
          >
            重试
          </Button>
        </View>
      ) : null}

      <View style={styles.searchWrap}>
        <Searchbar
          placeholder="搜索名称或标签"
          value={query}
          onChangeText={setQuery}
          style={styles.search}
          elevation={1}
        />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator animating size="large" />
          <Text style={styles.centerText}>正在同步角色卡…</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={styles.errorText}>{error}</Text>
          <Button mode="contained-tonal" onPress={() => load('refresh')} style={styles.retryBtn}>
            重新加载
          </Button>
        </View>
      ) : (
        <FlatList
          data={sorted}
          keyExtractor={item => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => load('refresh')}
              tintColor={palette.primary}
              colors={[palette.primary]}
            />
          }
          ListHeaderComponent={
            visibleRecents.length > 0 ? (
              <View style={styles.recentSection}>
                <Text style={styles.sectionTitle}>继续上次对话</Text>
                {visibleRecents.map(r => {
                  const char = characterMap.get(r.id);
                  if (!char) return null;
                  return (
                    <TouchableOpacity
                      key={`recent-${r.id}`}
                      activeOpacity={0.75}
                      onPress={() => openChat(char)}
                    >
                      <View style={styles.recentCard}>
                        <Avatar.Image
                          size={48}
                          source={{ uri: assetUrl(baseUrl, r.avatarUrl || char.avatarUrl) }}
                          style={styles.recentAvatar}
                        />
                        <View style={styles.recentInfo}>
                          <View style={styles.recentTitleRow}>
                            <Text style={styles.recentName} numberOfLines={1}>
                              {r.name}
                            </Text>
                            {r.updatedAt ? (
                              <Text style={styles.recentTime}>{formatRelative(r.updatedAt)}</Text>
                            ) : null}
                          </View>
                          <Text style={styles.recentSummary} numberOfLines={2}>
                            {r.summary}
                          </Text>
                        </View>
                        <Icon source="chevron-right" size={20} color={palette.onSurfaceVariant} />
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            query ? (
              <View style={styles.empty}>
                <Text style={styles.centerText}>没有匹配“{query}”的角色</Text>
              </View>
            ) : (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>还没有角色卡</Text>
                <Text style={styles.centerText}>请在电脑端创建角色卡后下拉刷新</Text>
                <Button
                  mode="contained-tonal"
                  onPress={() => load('refresh')}
                  loading={refreshing}
                  style={styles.retryBtn}
                >
                  刷新
                </Button>
              </View>
            )
          }
        />
      )}

      <Snackbar visible={snack !== null} onDismiss={() => setSnack(null)} duration={2000}>
        {snack}
      </Snackbar>
    </SafeAreaView>
  );
}

/** [2026-10-22] 最近会话时间：刚刚 / x分钟前 / x小时前 / x天前 */
function formatRelative(ts: number): string {
  const diff = Date.now() - ts;
  if (!Number.isFinite(diff) || diff < 60_000) return '刚刚';
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.floor(hours / 24)} 天前`;
}

function createStyles(p: Palette) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: p.background },
    appbar: {
      backgroundColor: p.appbar,
      shadowColor: '#000',
      shadowOpacity: 0.06,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 2 },
      elevation: 3,
    },
    appbarTitle: { color: p.onAppbar, fontWeight: '700' },
    // [2026-12-08] 连接状态条（流式布局，不遮挡列表）
    statusBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 4,
      backgroundColor: p.surfaceVariant,
    },
    statusBarWarn: { backgroundColor: p.surface },
    statusText: { fontSize: 12, color: p.onSurfaceVariant },
    statusTextWarn: { color: p.error },
    statusRetry: { marginLeft: 'auto' },
    // 触控区 ≥48dp，符合单手操作下限
    statusRetryContent: { minHeight: 48, paddingHorizontal: 8 },
    statusRetryLabel: { fontSize: 12, marginVertical: 0 },
    searchWrap: { padding: 12, paddingBottom: 4 },
    // [2026-10-23] 用不透明 surface 而不是半透 glassBg：Paper Searchbar 内部的
    // TextInput 自带 theme.colors.surface 底色，半透外壳会露出一块直角白色方块，
    // 看起来像「圆角药丸里嵌了张白纸」（实机截图可见）
    search: { borderRadius: 14, backgroundColor: p.surface },
    list: { padding: 12, paddingTop: 8, paddingBottom: 24 },
    // [2026-10-22] 继续上次对话（≥88dp 大卡片）
    recentSection: { marginBottom: 14 },
    sectionTitle: {
      color: p.onSurfaceVariant,
      fontSize: 13,
      fontWeight: '600',
      marginBottom: 8,
      marginLeft: 4,
    },
    recentCard: {
      minHeight: 88,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: p.surface,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: p.outline,
      paddingHorizontal: 12,
      paddingVertical: 12,
      marginBottom: 10,
    },
    recentAvatar: { backgroundColor: p.surfaceVariant },
    recentInfo: { flex: 1, minWidth: 0 },
    recentTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    recentName: { color: p.onSurface, fontSize: 15, fontWeight: '700', flexShrink: 1 },
    recentTime: { color: p.onSurfaceVariant, fontSize: 11, marginLeft: 'auto' },
    recentSummary: { color: p.onSurfaceVariant, fontSize: 13, lineHeight: 19, marginTop: 4 },
    card: {
      marginBottom: 10,
      borderRadius: 20,
      backgroundColor: p.surface,
      shadowColor: '#000',
      shadowOpacity: 0.06,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 2 },
      elevation: 2,
    },
    cardTitle: { fontWeight: '600', color: p.onSurface },
    avatar: { backgroundColor: p.surfaceVariant },
    desc: { color: p.onSurfaceVariant, marginTop: 2 },
    tagRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: 8, gap: 6 },
    // [2026-10-23] 去掉固定 height:26：compact Chip 标签行高约 32dp，
    // 硬压到 26dp 会把 11sp 文字底部裁掉（实测室机截图标签下半截被切）
    tag: { backgroundColor: p.surfaceVariant },
    tagText: { fontSize: 11, color: p.onSurfaceVariant },
    tagMore: { color: p.onSurfaceVariant },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10 },
    centerText: { color: p.onSurfaceVariant, textAlign: 'center', lineHeight: 20 },
    empty: { alignItems: 'center', justifyContent: 'center', paddingVertical: 56, paddingHorizontal: 24, gap: 10 },
    emptyTitle: { color: p.onSurface, fontSize: 16, fontWeight: '600' },
    errorText: { color: p.error, textAlign: 'center', lineHeight: 20 },
    retryBtn: { borderRadius: 12 },
    // [2026-12-08] 收藏是卡片上唯一保留的操作，触控区 48dp（IconButton 容器自身尺寸）
    favBtn: { width: 48, height: 48, margin: 0 },
  });
}
