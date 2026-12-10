/**
 * [2026-10-23] Qwen-Image 2.1 参考图选择逻辑（纯函数，renderer 侧）。
 *
 * 从 `AssetGenerateModal.buildQwenReferences` 抽出的原因有两个：
 *  1. **可测试**：仓库没有 React 测试库，组件内状态无法直接单测；
 *     抽成纯函数后，角色串号这类状态回归可以被真实断言覆盖。
 *  2. **单一真源**：参考图的来源、优先级与上限只在这里定义，避免多处拼装产生分歧。
 *
 * ================== 来源扩展（2026-10-23 第二次调整） ==================
 *
 * 用户要求：「qwen 模式下，角色参考图应该不止立绘，还应该有一般图像和三视图。
 * 参考图像之和不能超过 10，超过 10 个只取前 10。」
 * （随后用户在生产参数下实测 6 张即 120s 超时，遂把上限**改为 5 张** —— 见下方常量说明。）
 *
 * 因此来源从 3 类扩展为 5 类，顺序即优先级（Forge 按数组顺序编码，
 * 靠前的参考图视觉权重更强，且超出上限时**从尾部截断**）：
 *
 *  1. 角色卡图片（avatar）—— 锁定身份最可靠
 *  2. 已上传立绘（illustration）—— 全身/服装基准
 *  3. 已上传三视图（three-view）—— 正/侧/背比例最准
 *  4. 已上传一般图像（general）—— 场景与造型补充
 *  5. 手动追加（manual）—— 用户本次显式选择
 *
 * 上限 `QWEN_REFERENCE_LIMIT = 5`（与主进程 QWEN21_MAX_REFERENCE_IMAGES 一致）。
 *
 * 【重点标记 - 三视图的裸体槽位偏好】
 * 三视图有 6 个槽位（front/side/back + front-nude/side-nude/back-nude）。
 * 参考图是**极强的条件**：生成裸体图时若塞入穿衣三视图，模型会往「穿上衣服」摇摆；
 * 反之生成穿衣图时塞入裸体三视图会往裸露摇摆（同类问题见裸体模式必须过滤衣物特征）。
 * 因此这里按本次生成的身体状态挑槽位：裸体优先 `*-nude`，穿衣只取非 nude 槽位。
 *
 * 【重点标记 - 修复「生成了别的角色」】
 * 用户实测：生成 Lynne 立绘后关闭弹窗，再打开另一个角色（Miif dog）生成，
 * 出图仍是 Lynne。根因是参考图状态跨角色残留：
 *  - 头像 data URI 关闭时未清空，且缓存守卫是「已加载就永不重读」，换角色后仍用旧图；
 *  - 已上传素材来自全局扁平 `imageCache`，本身不带角色信息，可能属于上一个角色。
 * 因此本模块**强制按角色归属校验**，归属不符的素材一律丢弃 ——
 * 该闸门对 illustration / three-view / general **三类缓存统一生效**。
 */

/** 参考图角色（与主进程 qwen21ReferenceBuilder 的 QwenReferenceRole 对齐） */
export type QwenRefRole = 'avatar' | 'asset' | 'manual';

/** 单张参考图 */
export interface QwenSelectedReference {
  base64: string;
  role: QwenRefRole;
  label: string;
}

/**
 * 参考图上限。
 *
 * [2026-10-23] 3 → 10 → **5**。
 *  - 提到 10 的原因：用户要求参考来源包含三视图与一般图像，3 张轮不到后两类；
 *  - 又降到 5 的原因：用户在**生产参数**（steps=32 / 1024×1024）下 6 张就触发
 *    120 秒请求超时。我早先「约 +6.5s/张、10 张 70s」的估算是用 steps=6/768px 测的，
 *    对生产配置不成立（见主进程 QWEN21_MAX_REFERENCE_IMAGES 的注释）。
 * 与主进程 `QWEN21_MAX_REFERENCE_IMAGES` 必须保持同步。
 */
export const QWEN_REFERENCE_LIMIT = 5;

/** 三视图衣着槽位（顺序固定，保证同一批素材每次生成的参考图顺序一致） */
export const THREE_VIEW_CLOTHED_SLOTS = ['front', 'side', 'back'] as const;
/** 三视图裸体槽位 */
export const THREE_VIEW_NUDE_SLOTS = ['front-nude', 'side-nude', 'back-nude'] as const;

/** 三视图槽位中文名（用于参考图 label 与日志） */
const SLOT_LABELS: Record<string, string> = {
  front: '正视图',
  side: '侧视图',
  back: '背视图',
  'front-nude': '正视图（裸体）',
  'side-nude': '侧视图（裸体）',
  'back-nude': '背视图（裸体）',
};

export interface SelectQwenReferencesInput {
  /** 参考图总开关 */
  referenceEnabled: boolean;
  /** 是否使用角色卡图片 */
  useAvatarAsReference: boolean;
  /** 是否使用已上传立绘 */
  useUploadedAssetsAsReference: boolean;
  /** [2026-10-23] 是否使用已上传三视图 */
  useThreeViewAsReference?: boolean;
  /** [2026-10-23] 是否使用已上传一般图像 */
  useGeneralAsReference?: boolean;
  /**
   * [2026-10-23] 本次生成是否为裸体状态。
   * 仅影响三视图槽位挑选（裸体优先 `*-nude`），不影响其他来源。
   */
  nude?: boolean;
  /** 用户手动追加的参考图（data URI） */
  manualReferences: string[];
  /** 角色卡图片 data URI（可能为空表示未加载） */
  avatarDataUri: string;
  /**
   * 该 data URI 属于哪个角色卡（来源路径/ID）。
   * 与 `currentCardId` 不一致时视为**脏数据**，必须丢弃。
   */
  avatarOwnerCardId: string;
  /** 当前角色卡 ID */
  currentCardId: string;
  /** 素材缓存归属的角色卡 ID（assetStore.currentCharacterCardId） */
  assetCacheOwnerCardId: string | null;
  /** 立绘缓存（assetId -> data URI） */
  illustrationCache: Record<string, string>;
  /** [2026-10-23] 三视图缓存（slot -> data URI） */
  threeViewCache?: Record<string, string>;
  /** [2026-10-23] 一般图像缓存（assetId -> data URI） */
  generalCache?: Record<string, string>;
  /**
   * [2026-11-14] 本次调用允许的参考图上限（缺省 QWEN_REFERENCE_LIMIT）。
   * 对话模式传 3 并配合「只选定妆类素材」使用：实测 5 张（含多人场景图）会让编辑模型
   * 沿用参考图的多人物构图，输出出现两个角色。
   */
  limit?: number;
}

/**
 * 从三视图缓存中挑选本次要用的槽位。
 *
 * 规则（顺序固定，保证可复现）：
 *  - `nude=true`：优先 `front-nude → side-nude → back-nude`；
 *    若一个裸体槽位都没有，则**回退**到衣着槽位（有总比没有强，否则等于没有三视图参考）。
 *  - `nude=false`：只取 `front → side → back`，**显式忽略** nude 槽位
 *    （否则裸体三视图会把衣物「脱掉」的倾向带进穿衣图）。
 *
 * @returns 按槽位顺序排列的可用参考图；无可用时返回空数组
 */
export function pickThreeViewReferences(
  cache: Record<string, string> | undefined,
  nude: boolean,
): Array<{ slot: string; dataUrl: string }> {
  if (!cache) return [];
  const read = (slot: string): string => {
    const v = cache[slot];
    return typeof v === 'string' ? v : '';
  };

  if (nude) {
    const nudeSlots = THREE_VIEW_NUDE_SLOTS.filter((s) => read(s));
    if (nudeSlots.length > 0) {
      return nudeSlots.map((slot) => ({ slot, dataUrl: read(slot) }));
    }
    // 没有裸体三视图 → 回退衣着槽位
  }

  return THREE_VIEW_CLOTHED_SLOTS.filter((s) => read(s)).map((slot) => ({
    slot,
    dataUrl: read(slot),
  }));
}

/** 把 `{id: dataUrl}` 扁平缓存转成有序条目，跳过空值（顺序 = 对象插入序 = 上传/清单顺序） */
function collectCacheEntries(cache: Record<string, string> | undefined): Array<[string, string]> {
  if (!cache) return [];
  return Object.entries(cache).filter(
    ([, dataUrl]) => typeof dataUrl === 'string' && dataUrl.length > 0,
  );
}

/**
 * 选择本次生成要送出的参考图，顺序即优先级，超出 `QWEN_REFERENCE_LIMIT` 从尾部截断。
 */
export function selectQwenReferences(input: SelectQwenReferencesInput): QwenSelectedReference[] {
  const refs: QwenSelectedReference[] = [];
  if (!input.referenceEnabled) return refs;

  const currentCard = (input.currentCardId || '').trim();
  if (!currentCard) return refs;

  // 素材缓存闸门：三类上传素材共用同一份全局扁平缓存，归属不符一律丢弃（防串号）
  const assetCacheTrusted = input.assetCacheOwnerCardId === currentCard;

  // 1) 角色卡图片：必须确认它属于当前角色，否则换角色后会画出上一个角色
  if (
    input.useAvatarAsReference
    && input.avatarDataUri
    && (input.avatarOwnerCardId || '').trim() === currentCard
  ) {
    refs.push({ base64: input.avatarDataUri, role: 'avatar', label: '角色卡图片' });
  }

  // 2) 已上传立绘
  if (input.useUploadedAssetsAsReference && assetCacheTrusted) {
    for (const [assetId, dataUrl] of collectCacheEntries(input.illustrationCache)) {
      refs.push({ base64: dataUrl, role: 'asset', label: `已上传立绘 ${assetId}` });
    }
  }

  // 3) 已上传三视图（按本次身体状态挑槽位）
  if (input.useThreeViewAsReference && assetCacheTrusted) {
    for (const { slot, dataUrl } of pickThreeViewReferences(input.threeViewCache, !!input.nude)) {
      refs.push({
        base64: dataUrl,
        role: 'asset',
        label: `已上传三视图 ${SLOT_LABELS[slot] || slot}`,
      });
    }
  }

  // 4) 已上传一般图像
  if (input.useGeneralAsReference && assetCacheTrusted) {
    for (const [assetId, dataUrl] of collectCacheEntries(input.generalCache)) {
      refs.push({ base64: dataUrl, role: 'asset', label: `已上传一般图像 ${assetId}` });
    }
  }

  // 5) 手动追加：用户本次会话显式选择，不做归属校验
  for (let i = 0; i < (input.manualReferences || []).length; i++) {
    const dataUri = input.manualReferences[i];
    if (dataUri) {
      refs.push({ base64: dataUri, role: 'manual', label: `手动参考图 ${i + 1}` });
    }
  }

  return refs.slice(0, Math.max(0, Math.min(input.limit ?? QWEN_REFERENCE_LIMIT, QWEN_REFERENCE_LIMIT)));
}

/**
 * 判断头像缓存是否需要重新读取。
 *
 * 返回 true 表示「需要读取」（角色变了，或当前角色还没读过）。
 * [2026-10-23] 原来用的是 `if (avatarDataUri) return`，只要读过一次就永不重读，
 * 换角色后仍复用旧图 —— 这是角色串号的直接原因。改为按来源路径判断。
 */
export function shouldReloadAvatar(loadedForCardId: string, currentCardId: string): boolean {
  const loaded = (loadedForCardId || '').trim();
  const current = (currentCardId || '').trim();
  if (!current) return false;
  return loaded !== current;
}
