/**
 * [2026-11-09] 跑团提示词污染与状态链路回归测试。
 *
 * 依据：用户真实跑团会话 `gc-1794211333552-js9p2j`（3 轮 / 33 条消息）的取证：
 * 1. 法官 system 11220 字符里约 11000 是无关世界书（精灵球 / 神界原罪2）；
 *    —— 角色请求里甚至混入「死灵学派」「地卜学派」，导致剧情凭空出现魔法设定；
 * 2. 法官看不到任何状态 key，`effects` 永远为空，状态系统空转；
 * 3. 角色提示词从未渲染状态值，AI 只能自己编 `【当前状态】健康状态…`；
 * 4. 克莱尔替保罗整段代写台词；
 * 5. `runtime.totalLlmCalls` 3 轮跑完仍为 3（未累计）。
 */
import { describe, expect, it } from 'vitest';
import { LoreAdapter } from '../adapters/loreAdapter';
import type { LoreEntry } from '../ports/lorePort';
import { buildJudgeView, stripOtherRoleSpeeches, toStateFields } from '../domain/infoBroker';
import { buildCastStateValues, buildStateBlock, resolveStateStage } from '../domain/modeProfile';
import type { StateDefLike } from '../domain/modeProfile';
import { buildJudgePrompt } from '../domain/judgeProtocol';
import type { ChatSessionV3 } from '../../../../../shared/types/chatMode.types';
import { createDefaultTrpgConfigV3 } from '../../../../../shared/types/chatMode.types';
import type { GroupChatRole } from '../../../../../shared/types/groupChat.types';

const ROLE_A = 'role-a';
const ROLE_B = 'role-b';
const JUDGE = 'role-judge';
const NOW = 1_700_000_000_000;

/** 与真实会话一致的三个状态定义（只有两项带阶段，用于覆盖有/无阶段两种情况）。 */
function makeStateDefs(prefix: string): StateDefLike[] {
  return [
    {
      key: 'health',
      label: '健康状态',
      defaultValue: 5,
      min: 0,
      max: 10,
      stages: [
        { index: 5, name: '尚可', behavior: '轻微疲惫，仍能正常行动' },
        { index: 6, name: '疲惫', behavior: '长期过劳，动作变慢' },
      ],
    },
    { key: 'family_status', label: '家庭地位', defaultValue: 5, min: 0, max: 10 },
    { key: `${prefix}_risk`, label: '风险', defaultValue: 0, min: 0, max: 1 },
  ];
}

function makeRole(id: string, kind: 'player' | 'judge', defs?: StateDefLike[]): GroupChatRole {
  return {
    id,
    characterCardId: `card-${id}`,
    characterCardName: id,
    displayName: id === ROLE_A ? '保罗' : id === ROLE_B ? '克莱尔' : '守秘人',
    color: '#000',
    enabled: true,
    order: 0,
    params: {},
    stateDefs: (defs ?? []) as GroupChatRole['stateDefs'],
    memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
    knowledgeBaseIds: [],
    kind,
  };
}

function makeSession(): ChatSessionV3 {
  const trpg = createDefaultTrpgConfigV3('守秘人');
  trpg.judgeRoleId = JUDGE;
  return {
    schemaVersion: 3,
    id: 'session-1',
    title: '债务游戏',
    mode: 'trpg',
    cast: [makeRole(ROLE_A, 'player', makeStateDefs('std')), makeRole(ROLE_B, 'player', makeStateDefs('preg')), makeRole(JUDGE, 'judge')],
    config: { trpg },
    messages: [],
    runtime: { status: 'running', roundIndex: 1, phase: 'ADJUDICATING', totalLlmCalls: 0, totalTokens: 0 },
    createdAt: NOW,
    updatedAt: NOW,
  };
}

describe('① 世界书注入：会话未绑定就一条都不注入', () => {
  const unrelated: LoreEntry[] = [
    { id: 'lore-1', title: '精灵球', content: '精灵球是一种专门用于捕捉宝可梦的装置。' },
    { id: 'lore-2', title: '死灵学派', content: '死灵学派操控死亡与亡灵之力。' },
  ];

  function makeAdapter(calls: { search: number; constants: number }) {
    return new LoreAdapter({
      search: async () => {
        calls.search += 1;
        return unrelated;
      },
      constants: async () => {
        calls.constants += 1;
        return unrelated;
      },
    });
  }

  it('法官视图：knowledgeBaseIds 为空 → 不检索、返回空', async () => {
    const calls = { search: 0, constants: 0 };
    const entries = await makeAdapter(calls).collectForJudge({
      sessionId: 's',
      visibleText: '债务 / 保罗 / 克莱尔',
      knowledgeBaseIds: [],
      tokenBudget: 12000,
    });
    expect(entries).toEqual([]);
    expect(calls).toEqual({ search: 0, constants: 0 });
  });

  it('角色视图：knowledgeBaseIds 为空 → 不检索、返回空', async () => {
    const calls = { search: 0, constants: 0 };
    const entries = await makeAdapter(calls).collectForRole({
      sessionId: 's',
      roleId: ROLE_A,
      visibleText: '我在擦地板',
      knowledgeBaseIds: [],
      tokenBudget: 4000,
    });
    expect(entries).toEqual([]);
    expect(calls.search).toBe(0);
  });

  it('纯空白 id 不算绑定（脏数据不应触发全量注入）', async () => {
    const calls = { search: 0, constants: 0 };
    const entries = await makeAdapter(calls).collectForJudge({
      sessionId: 's',
      visibleText: 'x',
      knowledgeBaseIds: ['  ', ''],
      tokenBudget: 12000,
    });
    expect(entries).toEqual([]);
    expect(calls.constants).toBe(0);
  });

  it('显式绑定世界书时仍然正常检索（不误伤已配置场景）', async () => {
    const calls = { search: 0, constants: 0 };
    const entries = await makeAdapter(calls).collectForJudge({
      sessionId: 's',
      visibleText: 'x',
      knowledgeBaseIds: ['债务世界书'],
      tokenBudget: 12000,
    });
    expect(entries.map((entry) => entry.id)).toEqual(['lore-1', 'lore-2']);
    expect(calls.constants).toBe(1);
  });
});

describe('② 状态链路：法官能看到可结算 key', () => {
  it('法官提示词「参与角色」段逐字列出 stateDefs 的 key / 当前值 / 范围', () => {
    const view = buildJudgeView(makeSession(), {
      roundIndex: 1,
      stateValues: { [ROLE_A]: { health: 6, family_status: 3 } },
    });
    const prompt = buildJudgePrompt(view);
    const participants = prompt.find((block) => block.id === 'participants')?.content ?? '';

    expect(participants).toContain('health（健康状态）：当前 6，范围 0~10');
    expect(participants).toContain('family_status（家庭地位）：当前 3，范围 0~10');
    // 未写入运行时的状态回退 defaultValue
    expect(participants).toContain('std_risk（风险）：当前 0，范围 0~1');
    expect(participants).toContain('可结算状态（effects[].key 只能用下列 key）');
  });

  it('toStateFields 对越界/缺失值回退 defaultValue，不产生 NaN', () => {
    const fields = toStateFields(
      [{ key: 'health', label: '健康', defaultValue: 5, min: 0, max: 10 }],
      { health: Number.NaN },
    );
    expect(fields).toEqual([{ key: 'health', label: '健康', value: 5, min: 0, max: 10 }]);
  });

  it('无状态定义的角色给出空字段表（不伪造 key）', () => {
    expect(toStateFields(undefined, {})).toEqual([]);
    expect(toStateFields([], {})).toEqual([]);
  });
});

describe('② 角色提示词渲染状态（此前读取后从未注入）', () => {
  it('buildStateBlock 输出当前值与阶段行为', () => {
    const block = buildStateBlock({
      session: makeSession(),
      roleId: ROLE_A,
      visibleMessages: [],
      stateValues: { health: 6, family_status: 2 },
    });

    expect(block).not.toBeNull();
    expect(block?.id).toBe('state');
    expect(block?.content).toContain('健康状态（health）：6（范围 0~10，当前阶段「疲惫」）');
    expect(block?.content).toContain('该阶段的表现要求：长期过劳，动作变慢');
    expect(block?.content).toContain('家庭地位（family_status）：2');
    // 角色卡里没有该定义时不凭空出现
  });

  it('无状态定义返回 null（不产生空块）', () => {
    const block = buildStateBlock({ session: makeSession(), roleId: JUDGE, visibleMessages: [] });
    expect(block).toBeNull();
  });

  it('resolveStateStage 按 20 档取值并夹紧边界', () => {
    const def: StateDefLike = { key: 'k', min: 0, max: 200, stages: Array.from({ length: 20 }, (_, i) => ({ index: i + 1, name: `第${i + 1}档` })) };
    expect(resolveStateStage(def, -500)?.index).toBe(1);
    expect(resolveStateStage(def, 5000)?.index).toBe(20);
    expect(resolveStateStage(def, 100)?.index).toBe(11);
  });

  it('buildCastStateValues 供角色状态栏使用（值 + 值域 + 阶段名）', () => {
    const values = buildCastStateValues(makeStateDefs('std'), { health: 6 });
    expect(values[0]).toEqual({ key: 'health', label: '健康状态', value: 6, min: 0, max: 10, stageName: '疲惫' });
    expect(values[1]).toMatchObject({ key: 'family_status', value: 5 });
    expect(values[1].stageName).toBeUndefined();
  });
});

describe('⑤ 代码闸门：角色不得替其他角色发言', () => {
  it('剥离「保罗：『…』」这类他人台词，并回报命中', () => {
    const text = '（我看着他）\n保罗：“你说什么？！克莱尔，你疯了！”\n（我沉默）';
    const { content, hits } = stripOtherRoleSpeeches(text, '克莱尔', ['保罗']);
    expect(hits).toHaveLength(1);
    expect(hits[0].name).toBe('保罗');
    expect(content).toContain('（我看着他）');
    expect(content).toContain('（我沉默）');
    expect(content).not.toContain('你疯了');
    expect(content).toContain('此处已移除替「保罗」代写的台词');
  });

  it('整条都是他人台词 → 返回空内容（按缺申报处理）', () => {
    const { content, hits } = stripOtherRoleSpeeches('保罗：「我走了。」', '克莱尔', ['保罗']);
    expect(hits).toHaveLength(1);
    expect(content).toBe('');
  });

  it('不误伤：叙述中提及他人名字、或写自己的台词都不剥离', () => {
    const mention = '（我抬头看向保罗，他正低头。）';
    expect(stripOtherRoleSpeeches(mention, '克莱尔', ['保罗']).hits).toHaveLength(0);

    const ownSpeech = '克莱尔：“别走。”';
    expect(stripOtherRoleSpeeches(ownSpeech, '克莱尔', ['保罗']).hits).toHaveLength(0);
  });

  it('名字含正则元字符也不会抛错或误匹配', () => {
    const { content, hits } = stripOtherRoleSpeeches('A.B：「台词」', '我', ['A.B']);
    expect(hits).toHaveLength(1);
    expect(content).not.toContain('台词');
  });
});
