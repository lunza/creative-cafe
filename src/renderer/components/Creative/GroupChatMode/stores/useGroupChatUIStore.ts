import { create } from 'zustand';

/**
 * 群聊界面态（仅 UI 开关，不参与落盘）。
 * Spec: add-group-chat-mode / Task 4.5
 */

export type GroupChatConfigTab =
  | 'rules'
  | 'cast'
  | 'state'
  | 'trpg'
  | 'memory'
  | 'image'
  | 'reading'
  | 'outline';

interface GroupChatUIStore {
  configOpen: boolean;
  configTab: GroupChatConfigTab;
  /** 状态面板当前编辑的席位 */
  selectedRoleId?: string;
  openConfig: (tab?: GroupChatConfigTab) => void;
  closeConfig: () => void;
  setConfigTab: (tab: GroupChatConfigTab) => void;
  setSelectedRoleId: (roleId?: string) => void;
  reset: () => void;
}

export const useGroupChatUIStore = create<GroupChatUIStore>((set) => ({
  configOpen: false,
  configTab: 'rules',
  selectedRoleId: undefined,
  openConfig: (tab) => set((state) => ({ configOpen: true, configTab: tab || state.configTab })),
  closeConfig: () => set({ configOpen: false }),
  setConfigTab: (tab) => set({ configTab: tab }),
  setSelectedRoleId: (roleId) => set({ selectedRoleId: roleId }),
  reset: () => set({ configOpen: false, configTab: 'rules', selectedRoleId: undefined }),
}));
