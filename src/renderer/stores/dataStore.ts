import { create } from 'zustand';
import {
  fetchCharacters as fetchCharactersService,
  fetchAvatars as fetchAvatarsService,
  optimizeCharacter as optimizeCharacterService,
} from '../services/dataService';
import { perfStart } from '../utils/perfTrace';
import { createSwrCache } from '../utils/swrCache';

/**
 * DataStore —— 角色卡 / 头像纯数据状态（D1 分层修复产物）
 *
 * 来源：spec §1.2 D1（原 store 直接操作 ElectronAPI，违反分层）
 * 决策：store 仅持有数据状态 + loading/error 标志，所有 IPC 调用委托 `services/dataService`。
 *
 * 分层边界：
 *  - 本 store：characters / avatars / loading / error 状态 + setter + async action（编排）
 *  - dataService：IPC 通信 + 结果归一化（防腐层）
 *  - ElectronAPI：主进程 IPC 通道
 *
 * async action 职责：调用 service → 成功写入数据状态 / 失败写入 error 状态。
 * 不直接访问 `window.electronAPI`，便于单元测试 mock service。
 *
 * [2026-11-10] 列表缓存（Redis 风格 SWR）：
 * 角色卡列表此前每次进页面都重新 IPC + 主进程读盘 + setState。现改为 cache-first：
 * 命中缓存立即渲染（无 spinner），后台静默回源；`force:true` 用于手动刷新与写后立即读。
 * 见 `utils/swrCache.ts`。
 */

/** 角色卡列表缓存（进程内，生命周期 = 渲染进程） */
const charactersCache = createSwrCache<any[]>({
  name: 'characters',
  loader: () => fetchCharactersService(),
});

/** 用户人设列表缓存 */
const avatarsCache = createSwrCache<any[]>({
  name: 'avatars',
  loader: () => fetchAvatarsService(),
});

export interface FetchListOptions {
  /** true = 跳过缓存直接回源并等待结果（手动刷新 / 写后立即读） */
  force?: boolean;
}

interface DataState {
  characters: any[];
  avatars: any[];
  loading: boolean;
  error: string | null;
  setCharacters: (characters: any[]) => void;
  setAvatars: (avatars: any[]) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  fetchCharacters: (options?: FetchListOptions) => Promise<void>;
  fetchAvatars: (options?: FetchListOptions) => Promise<void>;
  /** 角色卡有增删改后调用：让下一次读取一定回源 */
  invalidateCharacters: () => void;
  /** 定时刷新用：仅在有缓存时后台回源，失败不影响现有数据 */
  revalidateCharacters: () => Promise<void>;
  invalidateAvatars: () => void;
  revalidateAvatars: () => Promise<void>;
  optimizeCharacter: (path: string) => Promise<void>;
}

export const useDataStore = create<DataState>((set) => ({
  characters: [],
  avatars: [],
  loading: false,
  error: null,
  setCharacters: (characters) => set({ characters }),
  setAvatars: (avatars) => set({ avatars }),
  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error }),

  fetchCharacters: async (options) => {
    const force = options?.force === true;
    const cached = charactersCache.peek();

    if (cached && !force) {
      // cache-first：立即用缓存渲染，后台静默回源（回源有变化再更新一次）
      set({ characters: cached, loading: false, error: null });
      void (async () => {
        const fresh = await charactersCache.revalidate();
        if (fresh) set((state) => (state.characters === fresh ? state : { characters: fresh }));
      })();
      return;
    }

    const endPerf = perfStart('data:characters');
    set({ loading: true, error: null });
    try {
      const characters = await charactersCache.load({ force: true });
      set({ characters, loading: false });
      endPerf({ count: characters?.length ?? 0, mode: cached ? 'force' : 'cold' });
    } catch (error) {
      set({ error: 'Failed to fetch characters', loading: false });
      endPerf({ error: 1 });
    }
  },

  fetchAvatars: async (options) => {
    const force = options?.force === true;
    const cached = avatarsCache.peek();

    if (cached && !force) {
      set({ avatars: cached, loading: false, error: null });
      void (async () => {
        const fresh = await avatarsCache.revalidate();
        if (fresh) set((state) => (state.avatars === fresh ? state : { avatars: fresh }));
      })();
      return;
    }

    const endPerf = perfStart('data:avatars');
    set({ loading: true, error: null });
    try {
      const avatars = await avatarsCache.load({ force: true });
      set({ avatars, loading: false });
      endPerf({ count: avatars?.length ?? 0, mode: cached ? 'force' : 'cold' });
    } catch (error) {
      set({ error: 'Failed to fetch avatars', loading: false });
      endPerf({ error: 1 });
    }
  },

  invalidateCharacters: () => charactersCache.invalidate(),

  revalidateCharacters: async () => {
    if (!charactersCache.hasData()) return;
    const fresh = await charactersCache.revalidate();
    if (fresh) set((state) => (state.characters === fresh ? state : { characters: fresh }));
  },

  invalidateAvatars: () => avatarsCache.invalidate(),

  revalidateAvatars: async () => {
    if (!avatarsCache.hasData()) return;
    const fresh = await avatarsCache.revalidate();
    if (fresh) set((state) => (state.avatars === fresh ? state : { avatars: fresh }));
  },

  optimizeCharacter: async (path) => {
    set({ loading: true, error: null });
    try {
      const result = await optimizeCharacterService(path);
      if (result.success) {
        set({ loading: false });
      } else {
        set({ error: `优化失败: ${result.message ?? '未知原因'}`, loading: false });
      }
    } catch (error) {
      set({ error: `优化异常: ${error instanceof Error ? error.message : '未知错误'}`, loading: false });
    }
  }
}));
