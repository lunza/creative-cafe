import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { perfRouteStart } from '../utils/perfTrace';

// L-6/S-7：test-vector/test-markdown 已随 TestPage 删除；保留 'document-vector'
// 兼容存量 localStorage（旧键回退到 Dashboard，不会崩溃）
type TabType = 'dashboard' | 'chat' | 'creative' | 'worldbook' | 'avatar' | 'character' | 'plugin' | 'memory' | 'knowledge' | 'style-center' | 'quality-center' | 'settings' | 'prompt-management' | 'test' | 'document-vector';
type ThemeType = 'light' | 'dark' | 'auto';

interface UIState {
  activeTab: TabType;
  theme: ThemeType;
  sidebarCollapsed: boolean;
  animationEnabled: boolean;
  compactMode: boolean;
  setActiveTab: (tab: TabType) => void;
  setTheme: (theme: ThemeType) => void;
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setAnimationEnabled: (enabled: boolean) => void;
  setCompactMode: (enabled: boolean) => void;
}

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      activeTab: 'dashboard',
      theme: 'light',
      sidebarCollapsed: false,
      animationEnabled: true,
      compactMode: false,
      setActiveTab: (tab) => {
        // [2026-11-10] 切页性能起点 = 用户点击菜单的真实时刻
        perfRouteStart(tab);
        set({ activeTab: tab });
      },
      setTheme: (theme) => set({ theme }),
      toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
      setAnimationEnabled: (enabled) => set({ animationEnabled: enabled }),
      setCompactMode: (enabled) => set({ compactMode: enabled })
    }),
    {
      name: 'ui-storage'
    }
  )
);
