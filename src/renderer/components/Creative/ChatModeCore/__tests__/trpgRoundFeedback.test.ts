/**
 * [2026-11-09] 本轮用户反馈的回归测试。
 *
 * 用户实测（会话 gc-1794217248447-iczcae，3 轮 / 36 条消息）提出四点：
 * 1. 法官/旁白太碎片化 → 要求表格化结算；
 * 2. 跑团开始后 暂停/继续/介入/结束 全部不可用；
 * 3. 文本依旧奇怪（角色输出「系统引导 / 操作手册」）；
 * 4. 剧情偏黑暗悲观、三轮原地打转。
 * 外加一个根因：用户写的整套跑团规则**一条都没进模型**。
 */
import { describe, expect, it } from 'vitest';
import type { ChatSessionV3 } from '../../../../../shared/types/chatMode.types';
import { createDefaultTrpgConfigV3 } from '../../../../../shared/types/chatMode.types';
import type { GroupChatRole } from '../../../../../shared/types/groupChat.types';
import { buildJudgeView } from '../domain/infoBroker';
import { findRepetitionRatio, stripMetaGuidance } from '../domain/infoBroker';
import { buildJudgePrompt, parseJudgeReport, renderSettlementTable } from '../domain/judgeProtocol';
import { buildScenarioBlock } from '../domain/modeProfile';

const ROLE_A = 'role-a';
const JUDGE = 'judge';
const NOW = 1_700_000_000_000;

const USER_RULES = `背景故事：保罗和克莱尔借了 1 万美元，30 天内不还钱就会被抓走。
游戏规则：每天分 3 个阶段，每个阶段 1 个行动点；卖淫带套 200 美元、不戴 400 美元。
禁止绝望等相关文字。
每条消息后输出结构化表格：债务总额、伴侣好感度、家庭地位、怀孕概率、是否性病。`;

function makeRole(id: string, kind: 'player' | 'judge'): GroupChatRole {
  return {
    id,
    characterCardId: `card-${id}`,
    characterCardName: id,
    displayName: id === ROLE_A ? '保罗' : '守秘人',
    color: '#000',
    enabled: true,
    order: 0,
    params: {},
    stateDefs: [],
    memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
    knowledgeBaseIds: [],
    kind,
  };
}

function makeSession(withRules = true): ChatSessionV3 {
  const trpg = createDefaultTrpgConfigV3('守秘人');
  trpg.judgeRoleId = JUDGE;
  if (withRules) {
    trpg.scenarioRules = USER_RULES;
    trpg.allowDespair = false;
    trpg.totalRounds = null;
  }
  return {
    schemaVersion: 3,
    id: 's',
    title: '债务游戏',
    mode: 'trpg',
    cast: [makeRole(ROLE_A, 'player'), makeRole(JUDGE, 'judge')],
    config: { trpg },
    messages: [],
    runtime: { status: 'running', roundIndex: 1, phase: 'ADJUDICATING', totalLlmCalls: 0, totalTokens: 0 },
    createdAt: NOW,
    updatedAt: NOW,
  };
}

describe('① 用户跑团规则必须真正进入提示词', () => {
  it('法官提示词含规则块：原文逐字可见 + 执行要求', () => {
    const session = makeSession();
    const view = buildJudgeView(session, { roundIndex: 1 });
    const blocks = buildJudgePrompt(view, {
      scenarioRules: session.config.trpg?.scenarioRules,
      roundIndex: 1,
      totalRounds: null,
      allowDespair: false,
    });

    const rules = blocks.find((block) => block.id === 'scenario_rules');
    expect(rules).toBeDefined();
    expect(rules?.content).toContain('30 天内不还钱就会被抓走');
    expect(rules?.content).toContain('带套 200 美元');
    expect(rules?.content).toContain('禁止绝望等相关文字');
    expect(rules?.content).toContain('当前轮次：第 1 轮');
    // 规则块优先级仅次于身份（100），高于场景（95）
    expect(rules?.priority).toBe(97);
  });

  it('未填规则时不产生规则块（不出现空块）', () => {
    const view = buildJudgeView(makeSession(false), { roundIndex: 1 });
    const blocks = buildJudgePrompt(view, {});
    expect(blocks.some((block) => block.id === 'scenario_rules')).toBe(false);
  });

  it('角色提示词含「本局规则与行动要求」块', () => {
    const block = buildScenarioBlock({
      session: makeSession(),
      roleId: ROLE_A,
      visibleMessages: [],
      scenarioRules: USER_RULES,
      allowDespair: false,
    });
    expect(block).not.toBeNull();
    expect(block?.content).toContain('卖淫带套 200 美元');
    expect(block?.content).toContain('只能决定**你自己**的行动');
    expect(block?.content).toContain('禁止使用「绝望');
  });

  it('角色提示词区分「绝望」开关：允许时不追加禁令', () => {
    const block = buildScenarioBlock({
      session: makeSession(),
      roleId: ROLE_A,
      visibleMessages: [],
      scenarioRules: USER_RULES,
      allowDespair: true,
    });
    expect(block?.content).not.toContain('禁止使用「绝望');
  });
});

describe('② 法官输出表格化结算（解决碎片化）', () => {
  it('解析 settlement.rows 并生成 Markdown 表格', () => {
    const raw = JSON.stringify({
      narration: ['本轮局势：两人在客厅对峙，鬣狗帮的期限又近了一天。'],
      rulings: [
        { roleId: ROLE_A, actionId: 'a1', outcome: 'success', summary: '去拳击场', effects: [{ key: 'health', delta: -1 }] },
      ],
      settlement: {
        rows: [
          { item: '债务总额', value: '10000', change: '0', note: '尚未还款' },
          { item: '伴侣好感度', value: '72', change: '+2', note: '安慰了对方' },
        ],
      },
      nextPhase: 'next_round',
      roundBrief: '期限逼近',
    });

    const parsed = parseJudgeReport(raw);
    expect(parsed.degraded).toBe(false);
    const settlement = (parsed.json as { settlement: unknown }).settlement;
    expect(Array.isArray(settlement)).toBe(true);
    expect((settlement as unknown[]).length).toBe(2);

    const table = renderSettlementTable(1, settlement as never);
    expect(table).toContain('**第 1 轮结算**');
    expect(table).toContain('| 结算项 | 当前值 | 本轮变化 | 说明 |');
    expect(table).toContain('| 债务总额 | 10000 | 0 | 尚未还款 |');
  });

  it('结算表兼容「键值对」与纯文本行，非法行丢弃不抛错', () => {
    const kv = parseJudgeReport(JSON.stringify({ narration: ['x'], settlement: { 债务总额: '9000', 好感度: 70 } }));
    expect((kv.json as { settlement: unknown[] }).settlement).toEqual([
      { item: '债务总额', value: '9000', change: '' },
      { item: '好感度', value: '70', change: '' },
    ]);

    const junk = parseJudgeReport(JSON.stringify({ narration: ['x'], settlement: [null, 42, {}, { item: '   ' }] }));
    expect((junk.json as { settlement: unknown[] }).settlement).toEqual([]);
  });

  it('硬上限与契约都把旁白收敛到最多 2 条（不再逐角色复述）', () => {
    const view = buildJudgeView(makeSession(), { roundIndex: 1 });
    const blocks = buildJudgePrompt(view, {});
    const hard = blocks.find((block) => block.id === 'hard_limits');
    const contract = blocks.find((block) => block.id === 'output_contract');
    expect(hard?.content).toContain('narration 不超过 2 条');
    expect(hard?.content).toContain('禁止按角色逐条复述');
    expect(contract?.content).toContain('settlement.rows');
    expect(contract?.content).toContain('在上一轮数值上累加');
  });

  it('allowDespair=false 时契约里带「禁止绝望」硬约束', () => {
    const view = buildJudgeView(makeSession(), { roundIndex: 1 });
    const blocks = buildJudgePrompt(view, { allowDespair: false });
    expect(blocks.find((b) => b.id === 'output_contract')?.content).toContain('禁止使用「绝望');
  });
});

describe('③ 剥离「系统引导 / 操作手册」式旁白', () => {
  it('移除界面化的系统引导段，保留正常叙事', () => {
    const polluted = [
      '（检测到你选择了扮演**克莱尔**。现在我将由NPC身份转化为**系统引导角色**，为你提供场景切入。）',
      '### ⚙️ 系统引导：克莱尔的操作手册\n你好，克莱尔。你现在正处于极度压抑的边缘。',
      '（我放下手中的抹布，转身看向保罗，声音很轻。）\n“别骗我了，保罗。”',
    ].join('\n\n');

    const result = stripMetaGuidance(polluted);
    expect(result.removed.length).toBe(2);
    expect(result.content).not.toContain('系统引导角色');
    expect(result.content).not.toContain('操作手册');
    expect(result.content).toContain('别骗我了，保罗');
  });

  it('不误伤：叙事情节里的「系统」二字保持不变', () => {
    const normal = '（公寓的门禁系统发出刺耳的警报，保罗下意识地屏住了呼吸。）';
    const result = stripMetaGuidance(normal);
    expect(result.removed).toHaveLength(0);
    expect(result.content).toBe(normal);
  });

  it('不误伤：角色正常打招呼（你好，我叫X）不被当作 GM 主持', () => {
    const normal = '你好，我叫保罗。今天天气不错，我们去看看工作。';
    const result = stripMetaGuidance(normal);
    expect(result.removed).toHaveLength(0);
    expect(result.content).toBe(normal);
  });

  it('剥离 GM 式第二人称主持开场（你好，<角色> + 主持口吻）', () => {
    const polluted = [
      '你好，克莱尔。你现在正处于一个极度压抑的危险边缘。请记住，你的每一次选择都将影响你的数值状态。',
      '保罗刚刚下班回家，他看起来精疲力竭。',
    ].join('\n\n');
    const result = stripMetaGuidance(polluted);
    expect(result.removed.length).toBe(1);
    expect(result.content).not.toContain('请记住，你的每一次选择');
    expect(result.content).toContain('保罗刚刚下班回家');
  });

  it('剥离「你的状态快照」式主持段落', () => {
    const polluted = [
      '（克莱尔攥紧了抹布。）',
      '**你的状态快照：**\n* **健康：** 5\n* **好感：** 80',
    ].join('\n\n');
    const result = stripMetaGuidance(polluted);
    expect(result.removed.length).toBe(1);
    expect(result.content).toContain('攥紧了抹布');
    expect(result.content).not.toContain('状态快照');
  });
});

describe('④ 反重复：识别原地打转的申报', () => {
  it('高度相似的三轮会得到高重合度（≥0.45 触发提醒）', () => {
    const a = '（保罗坐在破旧的沙发上，双手撑在膝盖上，眼神中充满了绝望与焦虑，他紧紧抱住克莱尔，低声说着对不起。）';
    const b = '（保罗坐在破旧的沙发上，双手撑在膝盖上，眼神中充满焦虑，他紧紧抱住克莱尔，低声说着对不起。）';
    const ratio = findRepetitionRatio(b, [a]);
    expect(ratio).toBeGreaterThanOrEqual(0.45);
  });

  it('真正推进的新行动重合度低', () => {
    const a = '（保罗坐在沙发上，抱住克莱尔，说不出话。）';
    const b = '（保罗走进拳击场，付了 750 美元买肾上腺素，签下 1500 美元的赌注，戴上护齿走上擂台。）';
    expect(findRepetitionRatio(b, [a])).toBeLessThan(0.45);
  });

  it('无历史时返回 0，不误报', () => {
    expect(findRepetitionRatio('任意一段足够长的申报文本用于测试无历史的情况', [])).toBe(0);
  });
});
