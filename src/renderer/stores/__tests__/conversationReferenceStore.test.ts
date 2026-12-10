/**
 * [2026-11-14] 对话参考图来源偏好 store 单测。
 * 覆盖：默认值 / 局部更新 / 按角色卡隔离 / 恢复默认 / 来源判定 / 上限常量。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  useConversationReferenceStore,
  hasAnyReferenceSource,
  CONVERSATION_REFERENCE_LIMIT,
  DEFAULT_CONVERSATION_REFERENCE_PREFS,
} from '../conversationReferenceStore';

const CARD_A = 'card-a';
const CARD_B = 'card-b';

describe('conversationReferenceStore（来源偏好）', () => {
  beforeEach(() => {
    useConversationReferenceStore.setState({ prefsByCard: {} });
  });

  it('默认值：总开关开、角色卡图片开，立绘/三视图关', () => {
    const prefs = useConversationReferenceStore.getState().getPrefs(CARD_A);
    expect(prefs).toEqual(DEFAULT_CONVERSATION_REFERENCE_PREFS);
    expect(prefs.enabled).toBe(true);
    expect(prefs.useAvatar).toBe(true);
    expect(prefs.useIllustration).toBe(false);
    expect(prefs.useThreeView).toBe(false);
  });

  it('只保留定妆类来源：偏好结构中不存在通用素材字段（防双人图回归）', () => {
    const prefs = useConversationReferenceStore.getState().getPrefs(CARD_A);
    expect('useGeneral' in prefs).toBe(false);
    expect(Object.keys(prefs).sort()).toEqual(
      ['enabled', 'useAvatar', 'useIllustration', 'useThreeView'].sort(),
    );
  });

  it('参考图上限为 3（对话参考图单独收敛，低于素材弹窗的 5）', () => {
    expect(CONVERSATION_REFERENCE_LIMIT).toBe(3);
  });

  it('未设置时返回同一冻结默认对象（避免无谓重渲染）', () => {
    const a = useConversationReferenceStore.getState().getPrefs(CARD_A);
    const b = useConversationReferenceStore.getState().getPrefs(CARD_B);
    expect(a).toBe(b);
    expect(Object.isFrozen(a)).toBe(true);
  });

  it('局部更新：只改传入字段，其余保持不变', () => {
    useConversationReferenceStore.getState().setPrefs(CARD_A, { useIllustration: true });
    const prefs = useConversationReferenceStore.getState().getPrefs(CARD_A);
    expect(prefs.useIllustration).toBe(true);
    expect(prefs.useAvatar).toBe(true);
    expect(prefs.useThreeView).toBe(false);
  });

  it('异常参数：空 cardId 的写入被忽略', () => {
    useConversationReferenceStore.getState().setPrefs('', { useThreeView: true });
    expect(useConversationReferenceStore.getState().prefsByCard['']).toBeUndefined();
  });

  it('按角色卡隔离：A 的偏好不影响 B', () => {
    useConversationReferenceStore.getState().setPrefs(CARD_A, { useThreeView: true, enabled: false });
    expect(useConversationReferenceStore.getState().getPrefs(CARD_A).useThreeView).toBe(true);
    expect(useConversationReferenceStore.getState().getPrefs(CARD_A).enabled).toBe(false);
    expect(useConversationReferenceStore.getState().getPrefs(CARD_B)).toEqual(
      DEFAULT_CONVERSATION_REFERENCE_PREFS,
    );
  });

  it('resetPrefs：恢复默认', () => {
    useConversationReferenceStore.getState().setPrefs(CARD_A, { enabled: false, useThreeView: true });
    useConversationReferenceStore.getState().resetPrefs(CARD_A);
    expect(useConversationReferenceStore.getState().getPrefs(CARD_A)).toEqual(
      DEFAULT_CONVERSATION_REFERENCE_PREFS,
    );
  });

  it('hasAnyReferenceSource：任一来源勾选即为真', () => {
    expect(hasAnyReferenceSource(DEFAULT_CONVERSATION_REFERENCE_PREFS)).toBe(true);
    expect(
      hasAnyReferenceSource({
        enabled: true,
        useAvatar: false,
        useIllustration: false,
        useThreeView: false,
      }),
    ).toBe(false);
    expect(
      hasAnyReferenceSource({
        enabled: true,
        useAvatar: false,
        useIllustration: false,
        useThreeView: true,
      }),
    ).toBe(true);
  });
});
