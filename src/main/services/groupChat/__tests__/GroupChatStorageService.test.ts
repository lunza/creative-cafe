import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { GroupChatStorageService } from '../GroupChatStorageService';
import {
  createDefaultGroupChatConfig,
  createDefaultGroupChatOutline,
  createDefaultGroupChatRuntime,
  GROUP_CHAT_SCHEMA_VERSION,
  type GroupChatSession,
} from '../../../../shared/types/groupChat.types';
import type { ChatSessionV3 } from '../../../../shared/types/chatMode.types';

function makeSession(id: string, updatedAt = Date.now()): GroupChatSession {
  return {
    schemaVersion: GROUP_CHAT_SCHEMA_VERSION,
    id,
    title: `会话-${id}`,
    createdAt: updatedAt - 1000,
    updatedAt,
    cast: [
      {
        id: 'role-a',
        characterCardId: '/cards/a.png',
        characterCardName: 'A',
        displayName: 'A',
        color: '#6366f1',
        enabled: true,
        order: 0,
        params: {},
        stateDefs: [],
        memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
        knowledgeBaseIds: [],
      },
    ],
    config: createDefaultGroupChatConfig(),
    messages: [
      {
        id: 'm1',
        role: 'assistant',
        speakerId: 'role-a',
        speakerName: 'A',
        content: '你好',
        timestamp: updatedAt,
      },
    ],
    outline: createDefaultGroupChatOutline(),
    runtime: createDefaultGroupChatRuntime(),
  };
}

/** v3 会话样本：含法官席位与带完整信封字段的消息。 */
function makeV3Session(id: string, updatedAt = Date.now()): ChatSessionV3 {
  const baseRole = makeSession(`role-src-${id}`).cast[0];
  return {
    schemaVersion: 3,
    id,
    title: `v3-${id}`,
    mode: 'trpg',
    cast: [
      {
        ...baseRole,
        id: 'role-a',
        displayName: '艾莉',
        characterCardName: 'A',
        avatarDataUrl: 'data:image/png;base64,AAA',
        order: 0,
        kind: 'player',
      },
      { ...baseRole, id: 'judge-1', displayName: '守密人', characterCardName: 'Judge', order: 99, kind: 'judge' },
    ],
    config: {},
    messages: [
      {
        id: 'v3-m1',
        sessionId: id,
        roundIndex: 1,
        phase: 'publication',
        authorId: 'role-a',
        kind: 'speak',
        visibility: 'directed',
        visibleTo: ['role-a'],
        content: '这是 v3 消息，用于验证字段零丢失',
        createdAt: updatedAt,
        audit: { leakSuspected: false, degraded: true },
      },
    ],
    runtime: { status: 'idle', roundIndex: 1, phase: 'IDLE', totalLlmCalls: 0, totalTokens: 0 },
    createdAt: updatedAt - 1000,
    updatedAt,
  };
}

describe('GroupChatStorageService', () => {
  let dir: string;
  let service: GroupChatStorageService;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'group-chat-'));
    service = new GroupChatStorageService(dir);
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('保存后可载入完整会话', async () => {
    const session = makeSession('session-1');
    await service.saveSession(session);
    const loaded = await service.loadSession('session-1');
    expect(loaded?.title).toBe('会话-session-1');
    expect(loaded?.messages).toHaveLength(1);
    expect(loaded?.schemaVersion).toBe(GROUP_CHAT_SCHEMA_VERSION);
  });

  it('列表按 updatedAt 倒序并返回摘要', async () => {
    // 直接写文件以保留可控的 updatedAt（saveSession 会统一刷新为当前时间）
    await fs.writeFile(path.join(dir, 'older.json'), JSON.stringify(makeSession('older', 1000)), 'utf-8');
    await fs.writeFile(path.join(dir, 'newer.json'), JSON.stringify(makeSession('newer', 2000)), 'utf-8');
    const list = await service.listSessions();
    expect(list.map((item) => item.id)).toEqual(['newer', 'older']);
    expect(list[0].messageCount).toBe(1);
    expect(list[0].castNames).toEqual(['A']);
  });

  it('载入后完整恢复大纲、运行时进度与配置', async () => {
    const session = makeSession('with-progress');
    session.runtime = { ...createDefaultGroupChatRuntime(), status: 'paused', turnCount: 3, lastSpeakerId: 'role-a' };
    session.outline = {
      ...createDefaultGroupChatOutline(),
      enabled: true,
      currentNodeId: 'n1',
      nodes: [
        {
          id: 'n1',
          title: '雨夜相遇',
          goal: '推进主线',
          keyEvents: ['点单'],
          branchOptions: [],
          preferredSpeakerIds: [],
          status: 'active',
        },
      ],
    };
    session.config.rules.scene = '雨夜咖啡馆';
    session.config.image.enabled = true;

    await service.saveSession(session);
    const loaded = (await service.loadSession('with-progress')) as GroupChatSession;

    expect(loaded?.runtime.turnCount).toBe(3);
    expect(loaded?.runtime.status).toBe('paused');
    expect(loaded?.outline.enabled).toBe(true);
    expect(loaded?.outline.currentNodeId).toBe('n1');
    expect(loaded?.config.rules.scene).toBe('雨夜咖啡馆');
    expect(loaded?.config.image.enabled).toBe(true);
  });

  it('删除会话后不可再载入', async () => {
    await service.saveSession(makeSession('to-delete'));
    await service.deleteSession('to-delete');
    expect(await service.loadSession('to-delete')).toBeNull();
  });

  it('非法 id 会被安全化且拒绝空 id', async () => {
    expect(service.sanitizeSessionId('../../etc/passwd')).toBe('______etc_passwd');
    expect(service.sanitizeSessionId('')).toBe('');
    await expect(service.saveSession(makeSession(''))).rejects.toThrow('无效的会话 id');
  });

  it('v1 旧文件载入后自动迁移：trpg 默认关闭、消息公开、席位为 player', async () => {
    const legacy = {
      ...makeSession('legacy-v1'),
      schemaVersion: 1,
    } as Record<string, unknown>;
    // 模拟 v1 文件中不存在的新字段
    delete (legacy as Record<string, unknown>).trpg;
    const legacyConfig = legacy.config as Record<string, unknown>;
    delete legacyConfig.trpg;
    const legacyCast = (legacy.cast as Array<Record<string, unknown>>).map((role) => {
      const copy = { ...role };
      delete copy.kind;
      return copy;
    });
    legacy.cast = legacyCast;
    const legacyMessages = (legacy.messages as Array<Record<string, unknown>>).map((message) => {
      const copy = { ...message };
      delete copy.visibility;
      return copy;
    });
    legacy.messages = legacyMessages;

    await fs.writeFile(path.join(dir, 'legacy-v1.json'), JSON.stringify(legacy), 'utf-8');
    const loaded = (await service.loadSession('legacy-v1')) as GroupChatSession;

    expect(loaded?.schemaVersion).toBe(GROUP_CHAT_SCHEMA_VERSION);
    expect(loaded?.config.trpg?.enabled).toBe(false);
    expect(loaded?.cast[0]?.kind).toBe('player');
    expect(loaded?.messages[0]?.visibility).toBe('public');
    expect(loaded?.title).toBe('会话-legacy-v1');
  });

  it('v2 跑团字段可完整往返（法官席位 / 可见性 / 配置）', async () => {
    const session = makeSession('trpg-roundtrip');
    session.config.trpg = {
      ...session.config.trpg,
      enabled: true,
      judgeName: '守密人',
      judgeRoleId: 'judge-1',
      defaultDeclarationVisibility: 'judge',
      maxRoundsPerBurst: 2,
      allowWhisper: true,
      judgePrompt: '保持悬疑节奏',
      rolePermissions: {
        'role-a': { canWhisper: false, canHideAction: true, canReceiveDirected: true },
      },
    };
    session.cast.push({
      ...session.cast[0],
      id: 'judge-1',
      displayName: '守密人',
      kind: 'judge',
      order: 99,
    });
    session.messages.push({
      id: 'm2',
      role: 'assistant',
      speakerId: 'judge-1',
      speakerName: '守密人',
      content: '（仅你可见）',
      timestamp: Date.now(),
      visibility: 'directed',
      visibleTo: ['role-a'],
      roundIndex: 1,
      phase: 'publication',
      actionKind: 'judge',
    });

    await service.saveSession(session);
    const loaded = (await service.loadSession('trpg-roundtrip')) as GroupChatSession;

    expect(loaded?.config.trpg.enabled).toBe(true);
    expect(loaded?.config.trpg.judgeName).toBe('守密人');
    expect(loaded?.config.trpg.rolePermissions['role-a'].canWhisper).toBe(false);
    expect(loaded?.cast.find((role) => role.id === 'judge-1')?.kind).toBe('judge');
    expect(loaded?.messages[1]?.visibility).toBe('directed');
    expect(loaded?.messages[1]?.visibleTo).toEqual(['role-a']);
    expect(loaded?.messages[1]?.phase).toBe('publication');

    const list = await service.listSessions();
    expect(list[0].mode).toBe('trpg');
    expect(list[0].judgeName).toBe('守密人');
    expect(list[0].castNames).not.toContain('守密人');
  });

  it('v3 会话保存后可零丢失载入（mode / schemaVersion / 消息信封字段）', async () => {
    const session = makeV3Session('v3-roundtrip');
    await service.saveSession(session);

    const loaded = (await service.loadSession('v3-roundtrip')) as ChatSessionV3;
    expect(loaded).not.toBeNull();
    expect(loaded.schemaVersion).toBe(3);
    expect(loaded.mode).toBe('trpg');
    expect(loaded.messages[0].kind).toBe('speak');
    expect(loaded.messages[0].visibility).toBe('directed');
    expect(loaded.messages[0].roundIndex).toBe(1);
    expect(loaded.messages[0].phase).toBe('publication');
    expect(loaded.messages[0].audit).toEqual({ leakSuspected: false, degraded: true });
    expect(loaded.messages[0].authorId).toBe('role-a');
  });

  it('v2 会话仍按 GROUP_CHAT_SCHEMA_VERSION 落盘并可载入', async () => {
    await service.saveSession(makeSession('v2-still-works'));

    const loaded = await service.loadSession('v2-still-works');
    expect(loaded?.schemaVersion).toBe(GROUP_CHAT_SCHEMA_VERSION);
    expect(loaded?.messages).toHaveLength(1);
  });

  it('同一目录混合 v2 与 v3 时 listSessions 按各自版本生成摘要', async () => {
    await service.saveSession(makeSession('mixed-v2'));
    await service.saveSession(makeV3Session('mixed-v3'));

    const list = await service.listSessions();
    expect(list).toHaveLength(2);

    const v2 = list.find((item) => item.id === 'mixed-v2');
    expect(v2?.mode).toBe('free');
    expect(v2?.castNames).toEqual(['A']);

    const v3 = list.find((item) => item.id === 'mixed-v3');
    expect(v3?.mode).toBe('trpg');
    expect(v3?.castNames).toEqual(['艾莉']);
    expect(v3?.judgeName).toBe('守密人');
    expect(v3?.messageCount).toBe(1);
    expect(v3?.avatarDataUrls).toEqual(['data:image/png;base64,AAA']);
    // v3 消息无 speakerName，需按 authorId 从席位解析展示名
    expect(v3?.lastMessagePreview).toBe('艾莉: 这是 v3 消息，用于验证字段零丢失');
  });

  it('损坏的 JSON 文件被跳过，不影响其他会话列出', async () => {
    await fs.writeFile(path.join(dir, 'broken.json'), '{ 不是合法 JSON', 'utf-8');
    await service.saveSession(makeV3Session('good-v3'));

    const list = await service.listSessions();
    expect(list.map((item) => item.id)).toEqual(['good-v3']);
  });

  it('超 5MB 且消息 >400 条时滚动归档：主文件留 200 条，载入后总数不变', async () => {
    const session = makeV3Session('v3-archive');
    const content = 'x'.repeat(14000);
    session.messages = Array.from({ length: 401 }, (_unused, index) => ({
      id: `m-${index}`,
      sessionId: 'v3-archive',
      roundIndex: Math.floor(index / 100) + 1,
      phase: 'publication' as const,
      authorId: 'role-a',
      kind: 'speak' as const,
      visibility: 'public' as const,
      content,
      createdAt: index,
    }));

    await service.saveSession(session);

    const mainRaw = await fs.readFile(path.join(dir, 'v3-archive.json'), 'utf-8');
    const main = JSON.parse(mainRaw) as ChatSessionV3 & {
      runtime: { archivedMessageCount?: number };
    };
    expect(main.messages).toHaveLength(200);
    expect(main.messages[0].id).toBe('m-201');
    expect(main.runtime.archivedMessageCount).toBe(201);

    const archiveNames = await fs.readdir(path.join(dir, 'archive'));
    expect(archiveNames).toEqual(['v3-archive-r1.json']);

    const loaded = (await service.loadSession('v3-archive')) as ChatSessionV3;
    expect(loaded.messages).toHaveLength(401);
    expect(loaded.messages[0].id).toBe('m-0');
    expect(loaded.messages[400].id).toBe('m-400');
  });

  it('未达归档阈值时保持单文件，不创建 archive 目录', async () => {
    await service.saveSession(makeV3Session('small-v3'));

    const main = await service.loadSession('small-v3');
    expect(main?.messages).toHaveLength(1);
    await expect(fs.readdir(path.join(dir, 'archive'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
