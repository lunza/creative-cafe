/**
 * 对话图片生成「参考图」来源偏好 store（[2026-11-14] 新增 / 同日改为素材库来源）
 *
 * 需求：对话模式图片生成要能用参考图，但**不需要手动上传**——角色素材库里已经有图：
 * 角色卡图片（avatar）、立绘（illustration）、三视图（three-view）。
 * 因此本 store 只保存「用哪些来源」的偏好，图片本身在生成时由
 * `selectQwenReferences`（单一真源）从 `useAssetStore.imageCache` + 角色卡图片实时汇总。
 *
 * 【重点标记 - 为什么排除「通用素材」】[2026-11-14]
 * 用户实测「明明只想要一个角色，出图却出现两个角色」。取证：
 *  1. ComfyUI `input/` 显示每次生成上传 5 张参考图（撞上限），其中混入了**多人拼贴场景图**；
 *  2. 对话生成的图片会以 `general` 类型写回素材库（`conv_*.png`），于是上一张（可能含两人）的
 *     生成图变成下一张的参考图，形成自我强化的双人构图循环；
 *  3. MiniMax 走编辑工作流，会保留参考图里的人物数量与构图。
 * 修复：对话参考图只允许「定妆类」素材（角色卡图片 / 立绘 / 三视图），**移除通用素材选项**，
 * 并把上限从 5 降到 3（参考图越多越容易互相串构图）。
 *
 * 参考图仅对**自然语言可编辑引擎**（qwen-image-2.1 / minimax-h3）有效；
 * SDXL / Anima 不支持，UI 侧按引擎隐藏入口（见 ConfigPanel）。
 *
 * 设计要点：
 * - **按 characterCardId 分桶**：切换角色互不影响（与 characterTraitStore 口径一致）。
 * - **不持久化到磁盘**：纯 UI 偏好 + 会话级语义，重启回到默认值即可；
 *   真正的素材图片由 assetStore / 角色卡管理持久化，本层不复制数据。
 * - 默认值：总开关开、角色卡图片开（用户明确要求「角色卡图片本身也是参考图」）、
 *   立绘/三视图默认关——参考图越多生成越慢，且更容易串入多余人/物。
 */
import { create } from 'zustand';

/** 对话参考图上限：3 张（定妆类素材足够表达身份，过多会互相干扰构图） */
export const CONVERSATION_REFERENCE_LIMIT = 3;

/** 单角色的参考图来源偏好 */
export interface ConversationReferencePrefs {
  /** 总开关：关闭后即使勾选了来源也不送参考图 */
  enabled: boolean;
  /** 角色卡图片（characterInfo.avatarPath） */
  useAvatar: boolean;
  /** 已上传立绘（imageCache.illustration） */
  useIllustration: boolean;
  /** 已上传三视图（imageCache['three-view']） */
  useThreeView: boolean;
}

/** 默认偏好（对象冻结，避免被下游误改） */
export const DEFAULT_CONVERSATION_REFERENCE_PREFS: ConversationReferencePrefs = Object.freeze({
  enabled: true,
  useAvatar: true,
  useIllustration: false,
  useThreeView: false,
});

interface ConversationReferenceState {
  prefsByCard: Record<string, ConversationReferencePrefs>;
  /** 读取偏好（未设置时返回默认值） */
  getPrefs: (cardId: string) => ConversationReferencePrefs;
  /** 局部更新偏好 */
  setPrefs: (cardId: string, patch: Partial<ConversationReferencePrefs>) => void;
  /** 恢复默认 */
  resetPrefs: (cardId: string) => void;
}

export const useConversationReferenceStore = create<ConversationReferenceState>((set, get) => ({
  prefsByCard: {},

  getPrefs: (cardId) =>
    (cardId && get().prefsByCard[cardId]) || DEFAULT_CONVERSATION_REFERENCE_PREFS,

  setPrefs: (cardId, patch) => {
    if (!cardId) return;
    set((s) => ({
      prefsByCard: {
        ...s.prefsByCard,
        [cardId]: { ...(s.prefsByCard[cardId] ?? DEFAULT_CONVERSATION_REFERENCE_PREFS), ...patch },
      },
    }));
  },

  resetPrefs: (cardId) => {
    if (!cardId) return;
    set((s) => {
      const next = { ...s.prefsByCard };
      delete next[cardId];
      return { prefsByCard: next };
    });
  },
}));

/** 是否勾选了任一来源（用于 UI 提示与生成短路判断） */
export function hasAnyReferenceSource(prefs: ConversationReferencePrefs): boolean {
  return prefs.useAvatar || prefs.useIllustration || prefs.useThreeView;
}
