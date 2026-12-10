/**
 * ChatMode 工作区宿主：负责「创建 / 释放运行时」与顶栏、场景图告警。
 *
 * Spec: redesign-trpg-optimal-architecture / 阶段 4（能力接线）
 * 依据：`spec.md` 一、1.1 UI 层、九、UI 交互、十一 异常降级矩阵。
 *
 * 职责边界：
 * - 运行时（适配器 / 编排器 / 控制器）只在 `useEffect` 中创建，卸载时 `dispose()`；
 * - 创建失败展示错误告警，不把异常抛给 React 渲染树（避免整页白屏）；
 * - 场景图重试由用户显式触发，成功后自动清除告警。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Drawer, Spin, Typography } from 'antd';
import type { ChatMode, ChatSessionV3 } from '../../../../../shared/types/chatMode.types';
import type { GroupChatSession } from '../../../../../shared/types/groupChat.types';
import {
  buildModeSwitchedSession,
  useGroupChatSessionStore,
} from '../../GroupChatMode/stores/useGroupChatSessionStore';
import { SaveRoleToCardModal } from '../../GroupChatMode/components/SaveRoleToCardModal';
// [2026-11-09] 配置入口：v3 工作台也要能打开跑团设定面板（规则在这里填）
import { useGroupChatUIStore } from '../../GroupChatMode/stores/useGroupChatUIStore';
import { ChatModeWorkspaceContainer } from '../ChatModeWorkspaceContainer';
import { TrpgScenarioPanel } from './TrpgScenarioPanel';
import { createChatModeRuntime } from '../runtime/createChatModeRuntime';
import type { ChatModeRuntime } from '../runtime/createChatModeRuntime';

export interface ChatModeWorkspaceHostProps {
  session: ChatSessionV3;
  onBack?: () => void;
}

/** 异常 → 可展示文案。 */
function toMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return String(error);
}

const HEADER_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  padding: '8px 12px',
  borderBottom: '1px solid var(--border-divider, rgba(0, 0, 0, 0.06))',
};

const BODY_STYLE: React.CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflow: 'hidden',
};

const CENTER_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  height: '100%',
  gap: 12,
};

/**
 * 工作区宿主。
 *
 * StrictMode 下 effect 会「创建 → 清理 → 再创建」：用 ref 保证同一轮只创建一个运行时，
 * 清理时置空，从而允许后续重建。
 */
export function ChatModeWorkspaceHost(props: ChatModeWorkspaceHostProps): React.ReactElement {
  const { session, onBack } = props;

  const runtimeRef = useRef<ChatModeRuntime | null>(null);
  const [runtime, setRuntime] = useState<ChatModeRuntime | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [saveCardOpen, setSaveCardOpen] = useState(false);
  // [2026-11-09] v3 工作台的配置 Drawer 开关（与 v2 共用同一 store 状态）
  const configOpen = useGroupChatUIStore((state) => state.configOpen);

  /** 可存为角色卡的会话内席位：非法官、且尚未绑定角色卡 */
  const savableRoles = useMemo(
    () => session.cast.filter((role) => role.kind !== 'judge' && !role.characterCardId),
    [session.cast]
  );

  useEffect(() => {
    if (runtimeRef.current) return;

    let next: ChatModeRuntime | null = null;
    try {
      next = createChatModeRuntime({ session });
      runtimeRef.current = next;
      setRuntime(next);
      setCreateError(null);
    } catch (error) {
      console.warn('[ChatMode][host] 运行时创建失败:', error);
      runtimeRef.current = null;
      setRuntime(null);
      setCreateError(toMessage(error));
    }

    return () => {
      const current = runtimeRef.current;
      runtimeRef.current = null;
      setRuntime(null);
      setImageError(null);
      try {
        current?.dispose();
      } catch (error) {
        console.warn('[ChatMode][host] 运行时释放失败:', error);
      }
    };
  }, [session]);

  /**
   * 顶栏三模式切换：不可变更新会话（mode + 运行时重置），经 store 持久化；
   * 会话对象变化会让上面的 effect 释放旧运行时并重建，容器 key 也会随 mode 重挂载。
   */
  const handleModeChange = useCallback((next: ChatMode): void => {
    const store = useGroupChatSessionStore.getState();
    const current = store.current as unknown as ChatSessionV3 | null;
    if (!current || current.mode === next) return;

    store.patchSession(
      (raw) =>
        buildModeSwitchedSession(raw as unknown as ChatSessionV3, next) as unknown as GroupChatSession,
    );
    void store.saveNow();
  }, []);

  const handleRetryImage = useCallback(async (): Promise<void> => {
    const current = runtimeRef.current;
    if (!current) return;

    setRetrying(true);
    try {
      const result = await current.generateSceneImage();
      if (result.success) {
        setImageError(null);
      } else {
        setImageError(result.error ?? '场景图生成失败');
      }
    } catch (error) {
      console.warn('[ChatMode][host] 场景图重试失败:', error);
      setImageError(toMessage(error));
    } finally {
      setRetrying(false);
    }
  }, []);

  /**
   * 存卡成功：把新角色卡路径回填到对应席位并落盘。
   * 会话对象变化会让上面的 effect 重建运行时（消息保存在会话中，不会丢失）。
   */
  const handleRoleSaved = useCallback(
    (roleId: string, path: string, avatarDataUrl?: string): void => {
      const store = useGroupChatSessionStore.getState();
      store.patchSession((raw) => ({
        ...raw,
        cast: raw.cast.map((role) =>
          role.id === roleId
            ? {
                ...role,
                characterCardId: path,
                characterCardName: role.characterCardName || role.displayName,
                avatarDataUrl: avatarDataUrl || role.avatarDataUrl,
              }
            : role
        ),
        updatedAt: Date.now(),
      }));
      void store.saveNow();
    },
    []
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={HEADER_STYLE}>
        <Button size="small" onClick={onBack} disabled={!onBack}>
          返回
        </Button>
        <Typography.Text strong ellipsis style={{ flex: 1, minWidth: 0 }}>
          {session.title}
        </Typography.Text>
        {/* [2026-11-09] v3 工作台此前没有配置入口：跑团/剧本模式下用户根本打不开配置面板，
            也就无法填写「跑团设定与规则」。这里补一个入口，复用同一个群聊配置 Drawer。 */}
        <Button size="small" onClick={() => useGroupChatUIStore.getState().openConfig()}>
          配置
        </Button>
        <Button
          size="small"
          disabled={savableRoles.length === 0}
          onClick={() => setSaveCardOpen(true)}
        >
          {savableRoles.length > 0 ? `存为角色卡 (${savableRoles.length})` : '存为角色卡'}
        </Button>
      </div>

      {imageError ? (
        <Alert
          type="warning"
          showIcon
          style={{ borderRadius: 0 }}
          message={`场景图生成失败：${imageError}`}
          action={
            <Button size="small" loading={retrying} onClick={() => void handleRetryImage()}>
              重试
            </Button>
          }
        />
      ) : null}

      {createError ? (
        <Alert
          type="error"
          showIcon
          style={{ borderRadius: 0 }}
          message="工作区初始化失败"
          description={createError}
        />
      ) : null}

      <div style={BODY_STYLE}>
        {runtime ? (
          <ChatModeWorkspaceContainer
            key={`${session.id}:${session.mode}`}
            controller={runtime.controller}
            onModeChange={handleModeChange}
          />
        ) : createError ? null : (
          <div style={CENTER_STYLE}>
            <Spin />
            <Typography.Text type="secondary">正在装配工作区…</Typography.Text>
          </div>
        )}
      </div>

      <SaveRoleToCardModal
        open={saveCardOpen}
        roles={savableRoles}
        onClose={() => setSaveCardOpen(false)}
        onSaved={handleRoleSaved}
      />

      {/* [2026-11-09] v3 会话不再经过 v2 工作台，配置 Drawer 必须在这里也渲染一份，
          否则「配置」按钮点了没反应、跑团规则无处填写。
          注意：不能直接复用 v2 的 `GroupChatConfigPanel`——它读 `session.config.rules`
          等 v2 专有字段，在 v3 会话上会抛 `Cannot read properties of undefined (reading 'scene')`
          并导致整棵 React 树卸载（已实测复现）。这里使用只依赖 v3 配置模型的面板。 */}
      <Drawer
        title="跑团设定"
        placement="right"
        width={520}
        open={configOpen}
        onClose={() => useGroupChatUIStore.getState().closeConfig()}
        destroyOnHidden={false}
      >
        <TrpgScenarioPanel session={session} />
      </Drawer>
    </div>
  );
}
