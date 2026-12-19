// 人设列表加载 Hook

import { useEffect } from 'react';
import { useChatSessionStore } from '../stores/useChatSessionStore';
import type { UserPersona } from '../CharacterDialogueChat.types';
import { avatar as avatarService } from '../../../../services/characterChatService';

// ==================== 人设加载 Hook ====================

export function usePersonas(sessionKey?: string) {
  // 【Phase 1 / H2】人设列表迁入 useChatSessionStore（会话级单一真相源）
  const personas = useChatSessionStore(s => s.personas);
  const loading = useChatSessionStore(s => s.personasLoading);

  // [2026-10-27 修复] 首轮人设弹窗只剩「通用人设」的根因：
  // 下方 `[characterCardId]` 重置 effect 的 cleanup 会执行 endSession()，
  // 把 personas 清成 [] 且 personasLoading 置 true；而本 effect 原来依赖 []，
  // 仅在组件挂载时加载一次 → 会话卡 ID 变化（同窗口切换角色卡 / 卡信息分阶段到达）
  // 后人设列表永久为空，而弹窗的「通用人设」是硬编码项、用户人设依赖本列表渲染，
  // 表现为「只有通用 user 可选」。现改为随 sessionKey 重新加载。
  useEffect(() => {
    let mounted = true;
    const setPersonas = (list: UserPersona[]) => useChatSessionStore.getState().setPersonas(list);
    const setLoading = (value: boolean) => useChatSessionStore.getState().setPersonasLoading(value);
    const loadPersonas = async () => {
      // 重新加载期间先回到 loading 态，弹窗据此展示占位而不是「只有通用人设」
      setLoading(true);
      try {
        console.log('[CharacterDialogueChat] Loading personas from file system...');
        const avatarList = await avatarService.list();
        console.log('[CharacterDialogueChat] Avatar list:', avatarList);
        
        if (mounted) {
          const loadedPersonas: UserPersona[] = [];
          
          for (const avatar of avatarList) {
            if (avatar.path.endsWith('.json') && !avatar.path.includes('user-profile.json')) {
              try {
                const content = await avatarService.read(avatar.path);
                if (content) {
                  loadedPersonas.push({
                    id: content.id || avatar.name.replace('.json', ''),
                    name: content.name || '未命名',
                    description: content.description || '',
                    avatarPath: content.avatarPath || '',
                    // [2026-12-18] B-05：补齐 UserPersona 必填时间戳（缺失时取当前时间，避免类型契约漂移）
                    createdAt: Number((content as any).createdAt) || Date.now(),
                    updatedAt: Number((content as any).updatedAt) || Date.now(),
                    isGeneric: content.isGeneric || false,
                    isSystem: content.isSystem || false,
                  });
                }
              } catch (error) {
                console.error(`[CharacterDialogueChat] Failed to read persona ${avatar.name}:`, error);
              }
            }
          }
          
          console.log('[CharacterDialogueChat] Loaded personas:', loadedPersonas);
          setPersonas(loadedPersonas);
        }
      } catch (error) {
        console.error('[CharacterDialogueChat] Failed to load personas:', error);
        if (mounted) {
          setPersonas([]);
        }
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    };
    loadPersonas();
    return () => { mounted = false; };
  }, [sessionKey]);

  return { personas, loading };
}
