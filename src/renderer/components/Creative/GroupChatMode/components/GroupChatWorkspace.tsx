import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Drawer, Space, message } from 'antd';
import type { GroupChatMessage, GroupChatSession } from '../../../../../shared/types/groupChat.types';
import { useGroupChatSessionStore } from '../stores/useGroupChatSessionStore';
import { useGroupChatUIStore } from '../stores/useGroupChatUIStore';
import { createGroupChatEngine } from '../services/groupChatEngineWiring';
import type { GroupChatEngineApi } from '../engine/groupChatEngine.types';
import { GroupChatHeader } from './GroupChatHeader';
import { GroupChatControlBar } from './GroupChatControlBar';
import { GroupChatMessageArea } from './GroupChatMessageArea';
import { GroupChatInputBar } from './GroupChatInputBar';
import { GroupChatConfigPanel } from './GroupChatConfigPanel';
import { GroupChatOutlinePanel } from './GroupChatOutlinePanel';
import { GroupChatModeSwitch } from './GroupChatModeSwitch';
import TrpgJudgePanel from './TrpgJudgePanel';
import { migrateV2ToV3 } from '../../ChatModeCore/adapters/migrateV2ToV3';
import type { ChatSessionV3 } from '../../../../../shared/types/chatMode.types';
import { ChatModeWorkspaceHost } from '../../ChatModeCore/components/ChatModeWorkspaceHost';

/**
 * 群聊工作区：组装引擎、顶栏、控制栏、消息区与输入条。
 * Spec: add-group-chat-mode / Task 4.3
 */

export const GroupChatWorkspace: React.FC = () => {
  const session = useGroupChatSessionStore((state) => state.current);
  const closeSession = useGroupChatSessionStore((state) => state.closeSession);
  const configOpen = useGroupChatUIStore((state) => state.configOpen);
  const closeConfig = useGroupChatUIStore((state) => state.closeConfig);
  const openConfig = useGroupChatUIStore((state) => state.openConfig);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [judgeOpen, setJudgeOpen] = useState(false);
  const [generatingImageMessageId, setGeneratingImageMessageId] = useState<string | undefined>(undefined);
  const engineRef = useRef<GroupChatEngineApi | null>(null);
  const sessionId = session?.id;
  const trpgEnabled = !!session?.config.trpg?.enabled;

  useEffect(() => {
    if (!sessionId) return;
    const engine = createGroupChatEngine({
      onError: (text) => message.error(text),
      onOutlineProgress: (doneNodeIds, exhausted) => {
        if (exhausted) {
          message.info('大纲节点已全部完成，群聊已自动暂停');
        } else if (doneNodeIds.length > 0) {
          message.success('大纲节点已完成，已推进到下一节点');
        }
      },
    });
    engineRef.current = engine;
    return () => {
      engineRef.current = null;
      // 模式切换 / 会话切换：dispose 使旧引擎代次失效，避免迟到的流式回调写入新会话
      engine.dispose();
    };
  }, [sessionId, trpgEnabled]);

  const castNames = useMemo(() => {
    const map: Record<string, string> = {};
    session?.cast.forEach((role) => {
      map[role.id] = role.displayName || role.characterCardName;
    });
    return map;
  }, [session?.cast]);

  // 旧 v2 会话在内存中按需迁移为 v3；free 模式仍走下方原有实现（零回归）。
  const v3Session = useMemo<ChatSessionV3 | null>(() => {
    if (!session) return null;
    const raw = session as unknown as { schemaVersion?: number };
    if (raw.schemaVersion === 3) return session as unknown as ChatSessionV3;

    try {
      const migrated = migrateV2ToV3(session);
      if (!migrated.session) {
        console.warn('[ChatMode][migrate] 会话迁移失败:', migrated.warnings.join('；'));
        return null;
      }
      return migrated.session;
    } catch (error) {
      console.warn('[ChatMode][migrate] 会话迁移异常:', error);
      return null;
    }
  }, [session]);

  // 迁移后把 v3 会话回写到 store：否则后续任何 patchSession / saveNow 都会用 v2 快照
  // 覆盖刚写好的 v3 文件（mode 与消息信封被 normalizeGroupChatSession 剥离，表现为消息丢失）。
  useEffect(() => {
    if (!session || !v3Session) return;
    const native = (session as unknown as { schemaVersion?: number }).schemaVersion === 3;
    if (native) return;
    useGroupChatSessionStore
      .getState()
      .patchSession(() => v3Session as unknown as GroupChatSession);
  }, [session, v3Session]);

  if (!session) return null;

  // 非自由模式（跑团 / 剧本）进入 ChatModeCore 新工作区；自由模式保持原有 UI 与引擎。
  // 原生 v3 会话（新流程创建或已切换过模式并落盘）一律走新工作台：
  // 否则从跑团/剧本切回自由模式后，v3 消息信封会被旧 UI 误判为「未知角色」。
  // 由 v2 迁移而来的自由模式会话仍走旧 UI，保证既有用户零回归。
  const isNativeV3 = (session as unknown as { schemaVersion?: number }).schemaVersion === 3;
  if (v3Session && (isNativeV3 || v3Session.mode !== 'free')) {
    return <ChatModeWorkspaceHost session={v3Session} onBack={closeSession} />;
  }

  const status = session.runtime.status;
  const busy = status === 'running';

  const handleStart = () => {
    const engine = engineRef.current;
    if (!engine) return;
    if (status === 'paused') {
      void engine.resume();
    } else {
      void engine.startAuto();
    }
  };

  const handleGenerateImage = (target: GroupChatMessage) => {
    const engine = engineRef.current;
    if (!engine || !target.speakerId) return;
    const roleId = target.speakerId;
    setGeneratingImageMessageId(target.id);
    void engine
      .generateImageForMessage(target.id, roleId)
      .catch((error) => message.error(`图片生成失败：${error instanceof Error ? error.message : String(error)}`))
      .finally(() => setGeneratingImageMessageId(undefined));
  };

  return (
    <div className="gc-workspace">
      <GroupChatHeader
        session={session}
        onBack={closeSession}
        onOpenConfig={() => openConfig()}
        onOpenOutline={() => setOutlineOpen(true)}
      />

      <div className="gc-trpg-toolbar">
        <GroupChatModeSwitch session={session} />
        {trpgEnabled && (
          <Space size={8}>
            <Button size="small" onClick={() => setJudgeOpen(true)}>
              法官日志
            </Button>
          </Space>
        )}
      </div>

      <GroupChatControlBar
        status={status}
        activeSpeakerId={session.runtime.activeSpeakerId}
        castNames={castNames}
        busy={busy}
        trpgEnabled={trpgEnabled}
        onStart={handleStart}
        onPause={() => engineRef.current?.pause()}
        onStep={() => void engineRef.current?.step()}
        onStop={() => engineRef.current?.stop()}
      />

      <GroupChatMessageArea
        session={session}
        onGenerateImage={handleGenerateImage}
        generatingImageMessageId={generatingImageMessageId}
      />

      <GroupChatInputBar
        userName={session.config.userName}
        onSend={(content) => {
          void engineRef.current?.userInterject(content);
        }}
      />

      <Drawer
        title="群聊配置"
        placement="right"
        width={520}
        open={configOpen}
        onClose={closeConfig}
        destroyOnHidden={false}
      >
        <GroupChatConfigPanel session={session} />
      </Drawer>

      <Drawer
        title="群聊大纲"
        placement="right"
        width={560}
        open={outlineOpen}
        onClose={() => setOutlineOpen(false)}
        destroyOnHidden={false}
      >
        <GroupChatOutlinePanel session={session} />
      </Drawer>

      {trpgEnabled && (
        <Drawer
          title="法官日志"
          placement="right"
          width={460}
          open={judgeOpen}
          onClose={() => setJudgeOpen(false)}
          destroyOnHidden={false}
        >
          <TrpgJudgePanel session={session} />
        </Drawer>
      )}
    </div>
  );
};
