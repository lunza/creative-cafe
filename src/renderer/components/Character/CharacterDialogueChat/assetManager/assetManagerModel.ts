import type { ThreeViewSlot } from '../../../../stores/assetStore';

// ==================== Props 接口 ====================

export interface AssetManagerModalProps {
  open: boolean;
  characterCardId: string;
  characterName: string;
  /** 新增：角色描述，供 AI 特征生成使用（Task 13） */
  characterDescription?: string;
  /** 新增：角色个性，供 AI 特征生成使用（Task 13） */
  characterPersonality?: string;
  /** 新增：角色场景，供 AI 特征生成使用（Task 13） */
  characterScenario?: string;
  /** 默认表情（角色卡 PNG）预览，用于 default 卡片 + 未上传情绪的占位 */
  avatarPath?: string;
  onClose: () => void;
  /**
   * 角色卡图片替换回调（Task 2）。
   * 当用户在立绘 Tab 点击「设为角色卡图片」并确认后触发。
   * 内联模式下由 CharacterEditModal 接收，更新 uploadedImage 预览 + 重置 imageChanged
   * （因为 PNG 已在磁盘上重建，保存时仅需 write JSON，无需再次 createFromImage）。
   * 弹窗模式下（CharacterDialogueChat）可不传。
   */
  onCardImageReplaced?: (newImageDataUrl: string) => void;
  /**
   * 内联渲染模式：为 true 时不渲染 Modal 外壳，直接输出 Tabs + AssetGenerateModal，
   * 用于嵌入 CharacterEditModal 的「素材管理」Tab 页签，避免「点击按钮再打开弹窗」的二次跳转。
   *
   * - inline=false（默认）：渲染为独立 Modal（mask + footer + 定位），供 ChatHeader 按钮调用
   * - inline=true：渲染为普通 div，内容随父容器流动；open prop 仅控制数据加载时机
   *   （内部 useEffect 依赖 open && characterCardId 触发加载）
   * - 内联模式下内部子弹窗（ImageCropperModal / AssetGenerateModal / LoraSelectModal）
   *   仍各自 portal 到 document.body，不受内联影响
   */
  inline?: boolean;
}

// ==================== 常量 ====================

/** 自定义情绪英文键校验正则（与主进程 expressionService 保持一致） */
export const KEY_PATTERN = /^[a-z][a-z0-9_]*$/;

/** 三视图槽位元数据：用于 ThreeViewTabContent 渲染（穿衣 3 + 裸体 3 = 6 个槽位） */
export const THREE_VIEW_SLOTS: ReadonlyArray<{ slot: ThreeViewSlot; label: string; nude: boolean }> = [
  { slot: 'front', label: '正面', nude: false },
  { slot: 'side', label: '侧面', nude: false },
  { slot: 'back', label: '背面', nude: false },
  { slot: 'front-nude', label: '正面', nude: true },
  { slot: 'side-nude', label: '侧面', nude: true },
  { slot: 'back-nude', label: '背面', nude: true },
];
