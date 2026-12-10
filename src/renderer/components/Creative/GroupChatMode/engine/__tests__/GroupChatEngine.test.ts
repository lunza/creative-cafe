import { describe, it, expect } from 'vitest';
import { GroupChatEngine, buildGroupHistoryMessages } from '../GroupChatEngine';
import type { GroupChatEngineDeps } from '../groupChatEngine.types';
import type { GroupTurnRequest, GroupTurnRunner } from '../GroupChatTurnRunner';
import type { AIEngineConfig } from '../../../../Common/ChatEngine/ChatEngine.types';
import { buildGroupStopSequences } from '../groupPromptBuilder';
import { makeRole, makeSession } from './fixtures';
import type {
  GroupChatMessage,
  GroupChatRole,
  GroupChatSession,
} from '../../../../../../shared/types/groupChat.types';

function engineConfigFor(role: GroupChatRole, session: GroupChatSession): AIEngineConfig {
  return {
    id: 'engine-1',
    name: 'engine-1',
    api_url: 'http://localhost:8080/v1',
    model_name: 'test-model',
    temperature: role.params.temperature,
    max_tokens: role.params.max_tokens,
    stopSequences: buildGroupStopSequences(session, role.id),
  };
}

interface Harness {
  engine: GroupChatEngine;
  deps: GroupChatEngineDeps;
  getSession: () => GroupChatSession;
  setSession: (session: GroupChatSession) => void;
  calls: GroupTurnRequest[];
  errors: string[];
  statuses: string[];
}

function createHarness(
  session: GroupChatSession,
  runImpl: (request: GroupTurnRequest, index: number, handlers?: { onToken?: (chunk: string) => void; onReasoning?: (chunk: string) => void }) => Promise<{ content: string; reasoning?: string }>
): Harness {
  let current = session;
  const calls: GroupTurnRequest[] = [];
  const errors: string[] = [];
  const statuses: string[] = [];

  const factory = (): GroupTurnRunner => ({
    run: (request, handlers) => {
      const index = calls.length;
      calls.push(request);
      return runImpl(request, index, handlers);
    },
    cancel: () => undefined,
  });

  const deps: GroupChatEngineDeps = {
    getSession: () => current,
    updateSession: (updater) => {
      current = updater(current);
    },
    prepareTurn: async (role, snapshot) => ({
      engineConfig: engineConfigFor(role, snapshot),
    }),
    persist: () => undefined,
    now: () => 1000,
  };

  const engine = new GroupChatEngine(deps, {
    onError: (message) => errors.push(message),
    onStatus: (status) => statuses.push(status),
  }, factory);

  return {
    engine,
    deps,
    getSession: () => current,
    setSession: (next) => {
      current = next;
    },
    calls,
    errors,
    statuses,
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('GroupChatEngine 自动轮次', () => {
  it('连续生成 ≥2 条不同角色的消息', async () => {
    const session = makeSession();
    session.config.turnPolicy.maxTurnsPerBurst = 2;
    const harness = createHarness(session, async (_request, index) => ({
      content: index === 0 ? '我先开口。' : '我来接话。',
    }));

    await harness.engine.startAuto();

    const aiMessages = harness.getSession().messages.filter((message) => message.role === 'assistant');
    expect(aiMessages).toHaveLength(2);
    expect(new Set(aiMessages.map((message) => message.speakerId)).size).toBe(2);
    expect(harness.calls).toHaveLength(2);
    expect(harness.getSession().runtime.status).toBe('paused');
    expect(harness.errors.join()).toContain('轮上限');
  });

  it('达到单次轮次预算后自动暂停', async () => {
    const session = makeSession();
    session.config.turnPolicy.maxTurnsPerBurst = 2;
    const harness = createHarness(session, async () => ({ content: '嗯。' }));

    await harness.engine.startAuto();
    expect(harness.calls).toHaveLength(2);
    expect(harness.getSession().runtime.status).toBe('paused');
  });

  it('单步只生成一条消息', async () => {
    const session = makeSession();
    const harness = createHarness(session, async () => ({ content: '一句。' }));

    const ok = await harness.engine.step();
    expect(ok).toBe(true);
    expect(harness.calls).toHaveLength(1);
    expect(harness.getSession().messages.filter((message) => message.role === 'assistant')).toHaveLength(1);
  });

  it('每轮请求使用当前发言者自己的 AI 参数', async () => {
    const session = makeSession();
    session.cast[0].params.temperature = 0.7;
    session.cast[1].params.temperature = 0.95;
    session.config.turnPolicy.maxTurnsPerBurst = 2;
    const harness = createHarness(session, async () => ({ content: '...' }));

    await harness.engine.startAuto();
    expect(harness.calls[0].engineConfig.temperature).toBe(0.7);
    expect(harness.calls[1].engineConfig.temperature).toBe(0.95);
  });

  it('请求串行：上一轮未完成前不会发起下一轮', async () => {
    const session = makeSession();
    session.config.turnPolicy.maxTurnsPerBurst = 2;
    let release: ((value: { content: string }) => void) | undefined;
    const harness = createHarness(
      session,
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );

    const running = harness.engine.startAuto();
    await tick();
    expect(harness.calls).toHaveLength(1);

    release?.({ content: '第一条' });
    await tick();
    expect(harness.calls).toHaveLength(2);
    release?.({ content: '第二条' });
    await running;
    expect(harness.getSession().messages.filter((message) => message.role === 'assistant')).toHaveLength(2);
  });

  it('配置热更新：规则修改在下一轮生效', async () => {
    const session = makeSession();
    const harness = createHarness(session, async () => ({ content: '好。' }));

    await harness.engine.step();
    const beforePrompt = harness.calls[0].systemPrompt;
    expect(beforePrompt).toContain('不得使用枪械');

    harness.setSession({
      ...harness.getSession(),
      config: {
        ...harness.getSession().config,
        rules: { ...harness.getSession().config.rules, globalRules: '新增规则：不得飞行' },
      },
    });

    await harness.engine.step();
    expect(harness.calls[1].systemPrompt).toContain('不得飞行');
  });

  it('角色历史消息带发言人前缀', async () => {
    const session = makeSession();
    session.messages = [
      { id: 'old', role: 'assistant', speakerId: 'role-b', speakerName: '乙', content: '我先说', timestamp: 1, status: 'sent' },
    ] as GroupChatMessage[];
    const harness = createHarness(session, async () => ({ content: '轮到我。' }));
    await harness.engine.step();
    expect(harness.calls[0].messages.some((message) => message.content === '乙：我先说')).toBe(true);
  });
});

describe('GroupChatEngine 控制与介入', () => {
  it('暂停在当前轮结束后生效', async () => {
    const session = makeSession();
    session.config.turnPolicy.maxTurnsPerBurst = 5;
    let release: ((value: { content: string }) => void) | undefined;
    const harness = createHarness(
      session,
      () => new Promise((resolve) => {
        release = resolve;
      })
    );

    const running = harness.engine.startAuto();
    await tick();
    harness.engine.pause();
    release?.({ content: '半句' });
    await running;

    expect(harness.calls).toHaveLength(1);
    expect(harness.getSession().runtime.status).toBe('paused');
  });

  it('停止立即中止在途请求并标记为已中断', async () => {
    const session = makeSession();
    let rejectRun: ((error: Error) => void) | undefined;
    let emitToken: ((chunk: string) => void) | undefined;
    const harness = createHarness(session, (_request, _index, handlers) => {
      emitToken = handlers?.onToken;
      return new Promise((_resolve, reject) => {
        rejectRun = reject;
      });
    });

    const running = harness.engine.startAuto();
    await tick();
    emitToken?.('半截内容');
    harness.engine.stop();
    rejectRun?.(new Error('cancelled'));
    await running;

    const messages = harness.getSession().messages;
    expect(messages).toHaveLength(1);
    expect(messages[0].status).toBe('interrupted');
    expect(harness.engine.getState().phase).toBe('idle');
  });

  it('用户介入：追加用户消息、中止当前请求、按配置不自动恢复', async () => {
    const session = makeSession();
    session.config.turnPolicy.autoResumeAfterUserInterject = false;
    let rejectRun: ((error: Error) => void) | undefined;
    let emitToken: ((chunk: string) => void) | undefined;
    const harness = createHarness(session, (_request, _index, handlers) => {
      emitToken = handlers?.onToken;
      return new Promise((_resolve, reject) => {
        rejectRun = reject;
      });
    });

    const running = harness.engine.startAuto();
    await tick();
    emitToken?.('半截');
    await harness.engine.userInterject('等一下，先听我说。');
    rejectRun?.(new Error('cancelled'));
    await running;

    const messages = harness.getSession().messages;
    expect(messages).toHaveLength(2);
    expect(messages[1].role).toBe('user');
    expect(messages[1].content).toBe('等一下，先听我说。');
    expect(messages[0].status).toBe('interrupted');
    expect(harness.getSession().runtime.status).toBe('paused');
  });

  it('用户介入后默认自动恢复调度', async () => {
    const session = makeSession();
    session.config.turnPolicy.autoResumeAfterUserInterject = true;
    session.config.turnPolicy.maxTurnsPerBurst = 2;
    let rejectRun: ((error: Error) => void) | undefined;
    let callCount = 0;
    const harness = createHarness(session, () => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise((_resolve, reject) => {
          rejectRun = reject;
        });
      }
      return Promise.resolve({ content: '继续。' });
    });

    const running = harness.engine.startAuto();
    await tick();
    await harness.engine.userInterject('我插一句。');
    rejectRun?.(new Error('cancelled'));
    await running;

    expect(harness.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe('GroupChatEngine 失败与大纲', () => {
  it('单角色失败后继续下一位（未达阈值）', async () => {
    const session = makeSession();
    session.config.turnPolicy.maxTurnsPerBurst = 2;
    session.config.turnPolicy.failureLimit = 3;
    const harness = createHarness(session, async (_request, index) => {
      if (index === 0) throw new Error('网络错误');
      return { content: '我来接。' };
    });

    await harness.engine.startAuto();
    const aiMessages = harness.getSession().messages.filter((message) => message.role === 'assistant');
    expect(aiMessages).toHaveLength(2);
    expect(aiMessages[0].status).toBe('error');
    expect(aiMessages[1].status).toBe('sent');
  });

  it('连续失败达到阈值后自动暂停并报错', async () => {
    const session = makeSession();
    session.config.turnPolicy.maxTurnsPerBurst = 5;
    session.config.turnPolicy.failureLimit = 2;
    const harness = createHarness(session, async () => {
      throw new Error('后端不可用');
    });

    await harness.engine.startAuto();
    expect(harness.getSession().messages.filter((message) => message.status === 'error')).toHaveLength(2);
    expect(harness.getSession().runtime.status).toBe('error');
    expect(harness.errors.join()).toContain('连续多轮生成失败');
  });

  it('解析进度标签并推进大纲，全部完成后暂停', async () => {
    const session = makeSession();
    session.config.turnPolicy.maxTurnsPerBurst = 1;
    session.outline = {
      enabled: true,
      nodes: [
        {
          id: 'n1',
          title: '初次相遇',
          goal: '建立信任',
          keyEvents: [],
          branchOptions: [],
          preferredSpeakerIds: [],
          status: 'active',
        },
      ],
      currentNodeId: 'n1',
      autoAdvance: true,
      updatedAt: 1,
    };
    const harness = createHarness(session, async () => ({
      content: '我们互相信任了。<<<OUTLINE_DONE:n1>>>',
    }));

    await harness.engine.startAuto();
    const node = harness.getSession().outline.nodes[0];
    expect(node.status).toBe('done');
    expect(harness.getSession().messages[0].content).not.toContain('OUTLINE_DONE');
    expect(harness.getSession().runtime.status).toBe('paused');
    expect(harness.errors.join()).toContain('大纲节点已全部完成');
  });

  it('禁用大纲时不注入节点内容', async () => {
    const session = makeSession();
    session.outline = {
      enabled: false,
      nodes: [
        {
          id: 'n1',
          title: '隐藏节点',
          goal: '目标',
          keyEvents: [],
          branchOptions: [],
          preferredSpeakerIds: [],
          status: 'active',
        },
      ],
      autoAdvance: true,
      updatedAt: 1,
    };
    const harness = createHarness(session, async () => ({ content: '自由发挥。' }));
    await harness.engine.step();
    expect(harness.calls[0].systemPrompt).not.toContain('隐藏节点');
  });

  it('运行中启用大纲：仅下一轮注入节点，且不产生重复消息', async () => {
    const session = makeSession();
    session.config.turnPolicy.maxTurnsPerBurst = 2;
    session.outline = {
      enabled: false,
      nodes: [
        {
          id: 'n1',
          title: '秘密节点',
          goal: '达成秘密',
          keyEvents: ['交接情报'],
          branchOptions: [],
          preferredSpeakerIds: [],
          status: 'active',
        },
      ],
      currentNodeId: 'n1',
      autoAdvance: true,
      updatedAt: 1,
    };
    const harness = createHarness(session, async (_request, index) => {
      if (index === 0) {
        // 第一轮生成期间用户切换大纲开关
        harness.setSession({ ...harness.getSession(), outline: { ...harness.getSession().outline, enabled: true } });
      }
      return { content: `第 ${index + 1} 轮发言。` };
    });

    await harness.engine.startAuto();
    expect(harness.calls).toHaveLength(2);
    expect(harness.calls[0].systemPrompt).not.toContain('秘密节点');
    expect(harness.calls[1].systemPrompt).toContain('秘密节点');
    expect(harness.getSession().messages).toHaveLength(2);
  });
});

describe('自由模式的可见性过滤', () => {
  it('切回自由模式后，他人私密/定向消息不进入角色提示词与历史', async () => {
    const session = makeSession();
    session.config.turnPolicy.maxTurnsPerBurst = 1;
    session.cast = [
      ...session.cast,
      { ...makeRole('judge-1', '法官', -1), kind: 'judge' },
    ];
    session.config.trpg = {
      ...session.config.trpg,
      enabled: false,
      judgeRoleId: 'judge-1',
    };
    session.messages = [
      {
        id: 'm1',
        role: 'assistant',
        speakerId: 'role-b',
        speakerName: '乙',
        content: '乙的秘密行动',
        timestamp: 1,
        status: 'sent',
        visibility: 'judge',
        actionKind: 'declare',
      },
      {
        id: 'm2',
        role: 'assistant',
        speakerId: 'judge-1',
        speakerName: '法官',
        content: '定向给乙的线索',
        timestamp: 2,
        status: 'sent',
        visibility: 'directed',
        visibleTo: ['role-b'],
      },
      {
        id: 'm3',
        role: 'assistant',
        speakerId: 'role-b',
        speakerName: '乙',
        content: '公开的发言',
        timestamp: 3,
        status: 'sent',
        visibility: 'public',
      },
    ];

    const harness = createHarness(session, async () => ({ content: '继续。' }));
    await harness.engine.step();

    const call = harness.calls[0];
    const historyText = call.messages.map((message) => message.content).join('\n');
    expect(call.systemPrompt).not.toContain('乙的秘密行动');
    expect(call.systemPrompt).not.toContain('定向给乙的线索');
    expect(historyText).not.toContain('乙的秘密行动');
    expect(historyText).not.toContain('定向给乙的线索');
    expect(call.systemPrompt).toContain('公开的发言');
  });
});

describe('buildGroupHistoryMessages', () => {
  it('过滤发送中/失败消息，并保留发言人前缀', () => {
    const session = makeSession();
    session.messages = [
      { id: 'm1', role: 'user', speakerId: 'user', speakerName: 'User', content: '你好', timestamp: 1, status: 'sent' },
      { id: 'm2', role: 'assistant', speakerId: 'role-a', speakerName: '甲', content: '在。', timestamp: 2, status: 'sent' },
      { id: 'm3', role: 'assistant', speakerId: 'role-b', speakerName: '乙', content: '', timestamp: 3, status: 'sending' },
      { id: 'm4', role: 'assistant', speakerId: 'role-c', speakerName: '丙', content: '失败', timestamp: 4, status: 'error' },
    ];

    const history = buildGroupHistoryMessages(session);
    expect(history.map((message) => message.content)).toEqual(['你好', '甲：在。']);
  });
});
