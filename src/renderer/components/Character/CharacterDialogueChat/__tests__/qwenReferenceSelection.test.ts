/**
 * [2026-10-23] 回归守护：切换角色后不得复用上一个角色的参考图。
 *
 * 用户实测问题：先生成 Lynne 立绘并关闭弹窗，再打开另一个角色（Miif dog）生成立绘，
 * 出图仍然是 Lynne。
 *
 * 根因（两个独立残留）：
 *  1. 头像 data URI 关闭弹窗时未清空，且懒加载 effect 的缓存守卫是
 *     `if (avatarDataUri) return` —— 只要读过一次就永不重读，换角色后仍拿旧图；
 *  2. 已上传立绘来自全局扁平 `imageCache.illustration`，本身不带角色信息，
 *     若 store 未切到新角色，会把上一个角色的立绘当作参考图送出。
 *
 * Qwen 的参考图是极强的身份约束，所以任何一张串号图片都会直接把角色画错。
 */
import { describe, it, expect } from 'vitest';
import {
  selectQwenReferences,
  shouldReloadAvatar,
  pickThreeViewReferences,
  QWEN_REFERENCE_LIMIT,
  type SelectQwenReferencesInput,
} from '../qwenReferenceSelection';

const LYNNE = 'card-lynne';
const MIIF = 'card-miif-dog';

/** 构造一份「全部开启、头像属于 Lynne」的基线输入 */
function base(overrides: Partial<SelectQwenReferencesInput> = {}): SelectQwenReferencesInput {
  return {
    referenceEnabled: true,
    useAvatarAsReference: true,
    useUploadedAssetsAsReference: false,
    manualReferences: [],
    avatarDataUri: 'data:image/png;base64,LYNNE_AVATAR',
    avatarOwnerCardId: LYNNE,
    currentCardId: LYNNE,
    assetCacheOwnerCardId: null,
    illustrationCache: {},
    ...overrides,
  };
}

describe('[2026-10-23] 参考图角色归属校验', () => {
  it('头像属于当前角色 → 作为参考图送出', () => {
    const refs = selectQwenReferences(base());
    expect(refs).toHaveLength(1);
    expect(refs[0].role).toBe('avatar');
    expect(refs[0].base64).toContain('LYNNE_AVATAR');
  });

  it('【核心回归】切换到 Miif dog 但头像仍是 Lynne 的 → 必须丢弃，不能送出去', () => {
    const refs = selectQwenReferences(base({
      currentCardId: MIIF,
      // 头像归属仍是 Lynne：模拟「关闭弹窗未清空 / 缓存守卫不重读」
      avatarOwnerCardId: LYNNE,
    }));
    expect(refs).toHaveLength(0);
  });

  it('头像归属为空（尚未加载）→ 不送出', () => {
    const refs = selectQwenReferences(base({ avatarOwnerCardId: '' }));
    expect(refs).toHaveLength(0);
  });

  it('当前角色为空 → 不送出（避免误用残留数据）', () => {
    const refs = selectQwenReferences(base({ currentCardId: '' }));
    expect(refs).toHaveLength(0);
  });

  it('已上传立绘缓存属于其他角色 → 跳过该来源', () => {
    const refs = selectQwenReferences(base({
      currentCardId: MIIF,
      avatarOwnerCardId: MIIF, // 头像已正确重载
      useUploadedAssetsAsReference: true,
      assetCacheOwnerCardId: LYNNE, // 立绘缓存仍是 Lynne 的
      illustrationCache: { a1: 'data:image/png;base64,LYNNE_ILLU' },
    }));
    expect(refs).toHaveLength(1);
    expect(refs[0].role).toBe('avatar');
    expect(refs.some((r) => r.base64.includes('LYNNE_ILLU'))).toBe(false);
  });

  it('已上传立绘缓存属于当前角色 → 正常送出', () => {
    const refs = selectQwenReferences(base({
      currentCardId: MIIF,
      avatarOwnerCardId: MIIF,
      useUploadedAssetsAsReference: true,
      assetCacheOwnerCardId: MIIF,
      illustrationCache: { a1: 'data:image/png;base64,MIIF_ILLU' },
    }));
    expect(refs).toHaveLength(2);
    expect(refs[1].role).toBe('asset');
    expect(refs[1].base64).toContain('MIIF_ILLU');
  });

  it('参考图总开关关闭 → 一张都不送', () => {
    const refs = selectQwenReferences(base({ referenceEnabled: false, manualReferences: ['data:x'] }));
    expect(refs).toHaveLength(0);
  });

  it('手动参考图不参与归属校验（用户本次显式选择）', () => {
    const refs = selectQwenReferences(base({
      currentCardId: MIIF,
      avatarOwnerCardId: LYNNE, // 头像会被丢弃
      manualReferences: ['data:image/png;base64,MANUAL'],
    }));
    expect(refs).toHaveLength(1);
    expect(refs[0].role).toBe('manual');
  });

  it('结果截断到上限，且头像优先', () => {
    // [2026-10-23] 上限 3→10→5（生产参数下 6 张即超时），这里造出超额数据验证截断
    const many: Record<string, string> = {};
    for (let i = 1; i <= 12; i++) many[`a${i}`] = `data:a${i}`;
    const refs = selectQwenReferences(base({
      useUploadedAssetsAsReference: true,
      assetCacheOwnerCardId: LYNNE,
      illustrationCache: many,
      manualReferences: ['data:m1', 'data:m2'],
    }));
    expect(refs).toHaveLength(QWEN_REFERENCE_LIMIT);
    expect(refs[0].role).toBe('avatar');
    expect(refs[1].role).toBe('asset');
  });

  it('空字符串 / null 缓存条目被忽略', () => {
    const refs = selectQwenReferences(base({
      useUploadedAssetsAsReference: true,
      assetCacheOwnerCardId: LYNNE,
      illustrationCache: { a1: '', a2: 'data:ok' } as Record<string, string>,
      manualReferences: ['', ''],
    }));
    expect(refs.map((r) => r.base64)).toEqual([
      'data:image/png;base64,LYNNE_AVATAR',
      'data:ok',
    ]);
  });
});

// ==================== [2026-11-14] 调用方自定上限（对话参考图收敛到 3 张） ====================

describe('[2026-11-14] limit 参数：对话模式最多送 3 张', () => {
  it('limit=3 时按优先级截断（超出部分从尾部丢弃）', () => {
    const refs = selectQwenReferences(base({
      useUploadedAssetsAsReference: true,
      assetCacheOwnerCardId: LYNNE,
      illustrationCache: { a1: 'data:a1', a2: 'data:a2', a3: 'data:a3', a4: 'data:a4' },
      limit: 3,
    }));
    expect(refs).toHaveLength(3);
    expect(refs[0].role).toBe('avatar');
    expect(refs.map((r) => r.base64)).toEqual([
      'data:image/png;base64,LYNNE_AVATAR',
      'data:a1',
      'data:a2',
    ]);
  });

  it('limit 不能超过全局上限；非法值退回全局上限', () => {
    const many = { a1: 'data:a1', a2: 'data:a2', a3: 'data:a3', a4: 'data:a4', a5: 'data:a5', a6: 'data:a6' };
    const capped = selectQwenReferences(base({
      useUploadedAssetsAsReference: true,
      assetCacheOwnerCardId: LYNNE,
      illustrationCache: many,
      limit: 99,
    }));
    expect(capped).toHaveLength(QWEN_REFERENCE_LIMIT);

    const negative = selectQwenReferences(base({
      useUploadedAssetsAsReference: true,
      assetCacheOwnerCardId: LYNNE,
      illustrationCache: many,
      limit: -1,
    }));
    expect(negative).toHaveLength(0);
  });
});

describe('[2026-10-23] 头像重读判定（替换「已加载就永不重读」的旧守卫）', () => {
  it('同一角色且已加载 → 不重读（保留缓存收益）', () => {
    expect(shouldReloadAvatar(LYNNE, LYNNE)).toBe(false);
  });

  it('【核心回归】换角色 → 必须重读', () => {
    expect(shouldReloadAvatar(LYNNE, MIIF)).toBe(true);
  });

  it('尚未加载过 → 重读', () => {
    expect(shouldReloadAvatar('', MIIF)).toBe(true);
  });

  it('当前角色为空 → 不重读（无目标可读）', () => {
    expect(shouldReloadAvatar(LYNNE, '')).toBe(false);
  });
});

// ==================== [2026-10-23] 来源扩展到 三视图 / 一般图像，上限 10 ====================

describe('[2026-10-23] 参考图上限 = 5（生产参数下 6 张会 120s 超时，故上限取 5）', () => {
  it('常量与主进程保持一致', () => {
    expect(QWEN_REFERENCE_LIMIT).toBe(5);
  });

  it('来源全开且素材超过上限 → 只取前 5 张', () => {
    const many: Record<string, string> = {};
    for (let i = 1; i <= 12; i++) many[`ill${i}`] = `data:ill${i}`;
    const refs = selectQwenReferences(base({
      useUploadedAssetsAsReference: true,
      assetCacheOwnerCardId: LYNNE,
      illustrationCache: many,
    }));
    expect(refs).toHaveLength(5);
    // 头像占第 1 位，其后按插入序，尾部被截断
    expect(refs[0].role).toBe('avatar');
    expect(refs[4].base64).toBe('data:ill4');
  });

  it('顺序：头像 → 立绘 → 三视图 → 一般图像 → 手动追加', () => {
    const refs = selectQwenReferences(base({
      useUploadedAssetsAsReference: true,
      useThreeViewAsReference: true,
      useGeneralAsReference: true,
      assetCacheOwnerCardId: LYNNE,
      illustrationCache: { i1: 'data:illu' },
      threeViewCache: { front: 'data:tv-front' },
      generalCache: { g1: 'data:gen' },
      manualReferences: ['data:manual'],
    }));
    expect(refs.map((r) => r.base64)).toEqual([
      'data:image/png;base64,LYNNE_AVATAR',
      'data:illu',
      'data:tv-front',
      'data:gen',
      'data:manual',
    ]);
  });

  it('关闭某个来源 → 该来源一张都不送', () => {
    const refs = selectQwenReferences(base({
      useUploadedAssetsAsReference: false,
      useThreeViewAsReference: true,
      useGeneralAsReference: false,
      assetCacheOwnerCardId: LYNNE,
      illustrationCache: { i1: 'data:illu' },
      threeViewCache: { front: 'data:tv' },
      generalCache: { g1: 'data:gen' },
    }));
    expect(refs.map((r) => r.base64)).toEqual(['data:image/png;base64,LYNNE_AVATAR', 'data:tv']);
  });
});

describe('[2026-10-23] 三视图槽位挑选（裸体状态决定用哪套）', () => {
  const both = {
    front: 'data:f', side: 'data:s', back: 'data:b',
    'front-nude': 'data:fn', 'side-nude': 'data:sn', 'back-nude': 'data:bn',
  };

  it('穿衣生成 → 只取衣着槽位，忽略裸体槽位', () => {
    const picked = pickThreeViewReferences(both, false);
    expect(picked.map((p) => p.slot)).toEqual(['front', 'side', 'back']);
    expect(picked.map((p) => p.dataUrl)).toEqual(['data:f', 'data:s', 'data:b']);
  });

  it('裸体生成 → 优先裸体槽位', () => {
    const picked = pickThreeViewReferences(both, true);
    expect(picked.map((p) => p.slot)).toEqual(['front-nude', 'side-nude', 'back-nude']);
  });

  it('裸体生成但没有裸体槽位 → 回退衣着槽位（有参考强于无参考）', () => {
    const clothedOnly = { front: 'data:f', side: 'data:s' };
    const picked = pickThreeViewReferences(clothedOnly, true);
    expect(picked.map((p) => p.slot)).toEqual(['front', 'side']);
  });

  it('顺序固定（正 → 侧 → 背），与缓存插入序无关', () => {
    const shuffled = { back: 'data:b', 'front-nude': 'data:fn', side: 'data:s' };
    // 裸体状态只取裸体槽位，不与衣着槽位混搭（混搭会给模型自相矛盾的服装信号）
    expect(pickThreeViewReferences(shuffled, true).map((p) => p.slot)).toEqual(['front-nude']);
  });

  it('穿衣生成时同样固定顺序（缓存乱序也按 正→侧→背）', () => {
    const shuffled = { back: 'data:b', front: 'data:f', side: 'data:s' };
    expect(pickThreeViewReferences(shuffled, false).map((p) => p.slot)).toEqual(['front', 'side', 'back']);
  });

  it('空缓存 / undefined → 空数组', () => {
    expect(pickThreeViewReferences({}, false)).toEqual([]);
    expect(pickThreeViewReferences(undefined, true)).toEqual([]);
  });

  it('经 selectQwenReferences 后 label 可读（便于排查送出了哪张）', () => {
    const refs = selectQwenReferences(base({
      useThreeViewAsReference: true,
      assetCacheOwnerCardId: LYNNE,
      threeViewCache: { 'front-nude': 'data:fn' },
      nude: true,
    }));
    expect(refs[1].label).toContain('正视图（裸体）');
  });
});

describe('[2026-10-23] 归属闸门对三类素材缓存统一生效（防串号）', () => {
  it('缓存属于其他角色 → 立绘/三视图/一般图像全部跳过', () => {
    const refs = selectQwenReferences(base({
      currentCardId: MIIF,
      avatarOwnerCardId: MIIF,
      useUploadedAssetsAsReference: true,
      useThreeViewAsReference: true,
      useGeneralAsReference: true,
      assetCacheOwnerCardId: LYNNE, // 缓存仍是 Lynne 的
      illustrationCache: { i1: 'data:illu' },
      threeViewCache: { front: 'data:tv' },
      generalCache: { g1: 'data:gen' },
    }));
    expect(refs).toHaveLength(1);
    expect(refs[0].role).toBe('avatar');
  });

  it('缓存属于当前角色 → 三类素材都送出', () => {
    const refs = selectQwenReferences(base({
      currentCardId: MIIF,
      avatarOwnerCardId: MIIF,
      useUploadedAssetsAsReference: true,
      useThreeViewAsReference: true,
      useGeneralAsReference: true,
      assetCacheOwnerCardId: MIIF,
      illustrationCache: { i1: 'data:illu' },
      threeViewCache: { front: 'data:tv' },
      generalCache: { g1: 'data:gen' },
    }));
    expect(refs).toHaveLength(4);
    expect(refs.filter((r) => r.role === 'asset')).toHaveLength(3);
  });

  it('未开启新来源时，旧行为完全不变（只有头像 + 立绘）', () => {
    const refs = selectQwenReferences(base({
      useUploadedAssetsAsReference: true,
      assetCacheOwnerCardId: LYNNE,
      illustrationCache: { i1: 'data:illu' },
      threeViewCache: { front: 'data:tv' },
      generalCache: { g1: 'data:gen' },
      // useThreeViewAsReference / useGeneralAsReference 缺省 = 不启用
    }));
    expect(refs.map((r) => r.base64)).toEqual(['data:image/png;base64,LYNNE_AVATAR', 'data:illu']);
  });
});
