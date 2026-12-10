import { create } from 'zustand';
import type {
  WorldBookMeta,
  WorldBookData,
  WorldBookEntry,
  WorldBookTag,
  WorldBookTagAssociation,
  WorldBookTagData,
} from '../types/worldBook';
import { perfStart } from '../utils/perfTrace';
import { createSwrCache } from '../utils/swrCache';
import type { FetchListOptions } from './dataStore';

interface WorldBookState {
  worldBooks: WorldBookMeta[];
  loading: boolean;
  error: string | null;
  worldBookDir: string;
  currentWorldBook: WorldBookData | null;
  currentWorldBookPath: string | null;
  tags: WorldBookTag[];
  associations: WorldBookTagAssociation[];
  fetchWorldBooks: (options?: FetchListOptions) => Promise<void>;
  /** 世界书有增删改后调用：让下一次读取一定回源 */
  invalidateWorldBooks: () => void;
  /** 定时刷新用：仅在有缓存时后台回源 */
  revalidateWorldBooks: () => Promise<void>;
  readWorldBook: (path: string) => Promise<WorldBookData | null>;
  writeWorldBook: (path: string, data: WorldBookData) => Promise<boolean>;
  deleteWorldBook: (path: string) => Promise<boolean>;
  optimizeWorldBook: (path: string) => Promise<boolean>;
  getDirectory: () => Promise<string>;
  readTags: (worldBookPath: string) => Promise<WorldBookTagData | null>;
  writeTags: (worldBookPath: string, data: WorldBookTagData) => Promise<boolean>;
  addEntry: (path: string, entry: WorldBookEntry) => Promise<boolean>;
  updateEntry: (path: string, uid: string | number, updates: Partial<WorldBookEntry>) => Promise<boolean>;
  deleteEntry: (path: string, uid: string | number) => Promise<boolean>;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  setCurrentWorldBook: (data: WorldBookData | null, path: string | null) => void;
  setTags: (tags: WorldBookTag[], associations: WorldBookTagAssociation[]) => void;
  // Task 15.3: 同步设置世界书目录路径（替代 useWorldBookFormState 中的本地 useState 副本）。
  // 与 setDirectory 不同，本方法不调用 IPC，仅更新 store 状态。
  setWorldBookDir: (dir: string) => void;
  clearCurrentWorldBook: () => void;
}

/** 世界书列表缓存（进程内，生命周期 = 渲染进程） */
const worldBooksCache = createSwrCache<WorldBookMeta[]>({
  name: 'worldbooks',
  loader: () => window.electronAPI.worldBook.list(),
});

export const useWorldBookStore = create<WorldBookState>((set, get) => ({
  worldBooks: [],
  loading: false,
  error: null,
  worldBookDir: '',
  currentWorldBook: null,
  currentWorldBookPath: null,
  tags: [],
  associations: [],

  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error }),

  setCurrentWorldBook: (data, path) => set({ currentWorldBook: data, currentWorldBookPath: path }),
  setTags: (tags, associations) => set({ tags, associations }),
  // Task 15.3: 同步设置 worldBookDir，仅更新 store 状态，不调用 IPC。
  setWorldBookDir: (dir) => set({ worldBookDir: dir }),

  clearCurrentWorldBook: () => set({
    currentWorldBook: null,
    currentWorldBookPath: null,
    tags: [],
    associations: [],
  }),

  fetchWorldBooks: async (options) => {
    const force = options?.force === true;
    const cached = worldBooksCache.peek();

    if (cached && !force) {
      // cache-first：立即用缓存渲染，后台静默回源（回源有变化再更新一次）
      set({ worldBooks: cached, loading: false, error: null });
      void (async () => {
        const fresh = await worldBooksCache.revalidate();
        if (fresh) set((state) => (state.worldBooks === fresh ? state : { worldBooks: fresh }));
      })();
      return;
    }

    const endPerf = perfStart('data:worldbooks');
    set({ loading: true, error: null });
    try {
      const worldBooks = (await worldBooksCache.load({ force: true })) || [];
      set({ worldBooks, loading: false });
      endPerf({ count: worldBooks.length, mode: cached ? 'force' : 'cold' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch world books';
      set({ error: msg, loading: false, worldBooks: [] });
      endPerf({ error: 1 });
    }
  },

  invalidateWorldBooks: () => worldBooksCache.invalidate(),

  revalidateWorldBooks: async () => {
    if (!worldBooksCache.hasData()) return;
    const fresh = await worldBooksCache.revalidate();
    if (fresh) set((state) => (state.worldBooks === fresh ? state : { worldBooks: fresh }));
  },

  readWorldBook: async (path: string) => {
    try {
      const data = await window.electronAPI.worldBook.read(path);
      if (data) {
        set({ currentWorldBook: data, currentWorldBookPath: path });
      }
      return data;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to read world book';
      set({ error: msg });
      return null;
    }
  },

  writeWorldBook: async (path: string, data: WorldBookData) => {
    try {
      const result = await window.electronAPI.worldBook.write(path, data);
      if (result && result.success) {
        // [2026-11-10] 写成功后失效列表缓存：下一次读一定回源（新建世界书后能立刻看到）
        worldBooksCache.invalidate();
        return true;
      }
      return false;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to write world book';
      set({ error: msg });
      return false;
    }
  },

  deleteWorldBook: async (path: string) => {
    try {
      const result = await window.electronAPI.worldBook.delete(path);
      // [2026-11-10] 删除成功后失效列表缓存，避免删完仍看到旧条目
      if (result && result.success) worldBooksCache.invalidate();
      return !!(result && result.success);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete world book';
      set({ error: msg });
      return false;
    }
  },

  optimizeWorldBook: async (path: string) => {
    try {
      const result = await window.electronAPI.worldBook.optimize(path);
      if (result && result.success) {
        return true;
      }
      return false;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to optimize world book';
      set({ error: msg });
      return false;
    }
  },

  getDirectory: async () => {
    try {
      const dir = await window.electronAPI.worldBook.getDirectory();
      set({ worldBookDir: dir || '' });
      return dir || '';
    } catch {
      return '';
    }
  },

  readTags: async (worldBookPath: string) => {
    try {
      const data = await window.electronAPI.worldBook.readTags(worldBookPath);
      if (data) {
        set({
          tags: data.tags || [],
          associations: data.associations || [],
        });
      }
      return data;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to read tags';
      set({ error: msg });
      return null;
    }
  },

  writeTags: async (worldBookPath: string, data: WorldBookTagData) => {
    try {
      const result = await window.electronAPI.worldBook.writeTags(worldBookPath, data);
      if (result && result.success) {
        set({ tags: data.tags, associations: data.associations });
        return true;
      }
      return false;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to write tags';
      set({ error: msg });
      return false;
    }
  },

  addEntry: async (path: string, entry: WorldBookEntry) => {
    try {
      const current = get().currentWorldBook;
      if (!current) return false;
      const updated = {
        ...current,
        entries: { ...current.entries, [entry.uid]: entry },
      };
      return await get().writeWorldBook(path, updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to add entry';
      set({ error: msg });
      return false;
    }
  },

  updateEntry: async (path: string, uid: string | number, updates: Partial<WorldBookEntry>) => {
    try {
      const current = get().currentWorldBook;
      if (!current || !current.entries[uid]) return false;
      const updatedEntry = { ...current.entries[uid], ...updates };
      const updated = {
        ...current,
        entries: { ...current.entries, [uid]: updatedEntry },
      };
      return await get().writeWorldBook(path, updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update entry';
      set({ error: msg });
      return false;
    }
  },

  deleteEntry: async (path: string, uid: string | number) => {
    try {
      const current = get().currentWorldBook;
      if (!current) return false;
      const { [uid as keyof typeof current.entries]: _, ...remainingEntries } = current.entries;
      const updated = { ...current, entries: remainingEntries };
      return await get().writeWorldBook(path, updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete entry';
      set({ error: msg });
      return false;
    }
  },
}));
