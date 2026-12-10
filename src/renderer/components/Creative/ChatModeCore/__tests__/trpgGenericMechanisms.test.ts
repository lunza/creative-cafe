/**
 * [2026-11-09] 通用性回归：跑团/剧本/群聊三模式共用同一套通用机制，不绑定任何具体剧本。
 *
 * 用户明确要求：「针对于全局的跑团/剧本/群聊玩法，找出根因并修复，而不是仅针对某个跑团场景」。
 * 因此本文件用**三个完全不同的题材**（债务 / 太空 / 校园）验证同一套代码路径。
 */
import { describe, expect, it } from 'vitest';
import type { ChatSessionV3 } from '../../../../../shared/types/chatMode.types';
import { createDefaultTrpgConfigV3 } from '../../../../../shared/types/chatMode.types';
import type { GroupChatRole } from '../../../../../shared/types/groupChat.types';
import { migrateV2ToV3 } from '../adapters/migrateV2ToV3';
import { buildJudgeView } from '../domain/infoBroker';
import { buildJudgePrompt } from '../domain/judgeProtocol';
import { extractRestrictedTerms, sanitizeRestrictedTerms } from '../domain/modeProfile';

const JUDGE = 'judge';
const NOW = 1_700_000_000_000;

/** 三个题材互不相干的规则文本，用于证明不绑定任何剧本。 */
const RULES = {
  debt: '你需在 30 天内偿还 1 万美元债务。禁止绝望等相关文字。',
  space: '飞船氧气只够 72 小时，需要修复三号引擎；不得描写血腥场面。',
  campus: '学期末必须拿到 90 分学分；禁用词：摆烂、下跪、退学。',
};

function makeRole(id: string, kind: 'player' | 'judge'): GroupChatRole {
  return {
    id,
    characterCardId: `card-${id}`,
    characterCardName: id,
    displayName: id,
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

function makeSession(rules: string, extra: Partial<NonNullable<ChatSessionV3['config']['trpg']>> = {}): ChatSessionV3 {
  const trpg = createDefaultTrpgConfigV3('GM');
  trpg.judgeRoleId = JUDGE;
  trpg.scenarioRules = rules;
  Object.assign(trpg, extra);
  return {
    schemaVersion: 3,
    id: 's',
    title: 't',
    mode: 'trpg',
    cast: [makeRole('p1', 'player'), makeRole(JUDGE, 'judge')],
    config: { trpg },
    messages: [],
    runtime: { status: 'running', roundIndex: 1, phase: 'ADJUDICATING', totalLlmCalls: 0, totalTokens: 0 },
    createdAt: NOW,
    updatedAt: NOW,
  };
}

describe('受限表达词表：从任意规则的「禁止/不得/禁用词」自动提取', () => {
  it('「禁止绝望等相关文字」→ 提取「绝望」', () => {
    expect(extractRestrictedTerms(RULES.debt)).toContain('绝望');
  });

  it('「不得描写血腥场面」→ 提取「血腥」', () => {
    expect(extractRestrictedTerms(RULES.space)).toContain('血腥');
  });

  it('「禁用词：摆烂、下跪、退学」→ 三个词都提取', () => {
    const terms = extractRestrictedTerms(RULES.campus);
    expect(terms).toContain('摆烂');
    expect(terms).toContain('下跪');
    expect(terms).toContain('退学');
  });

  it('没有禁止语句时返回空数组（不乱提取）', () => {
    expect(extractRestrictedTerms('你需要在 30 天内赚到足够的钱。')).toEqual([]);
  });
});

describe('受限表达清洗：对三个题材同时生效', () => {
  it('债务题材：绝望 → 中性表述', () => {
    const r = sanitizeRestrictedTerms('他陷入了绝望。', { rules: RULES.debt });
    expect(r.hits).toBe(1);
    expect(r.content).not.toContain('绝望');
  });

  it('太空题材：血腥 → 中性表述', () => {
    const r = sanitizeRestrictedTerms('走廊里一片血腥。', { rules: RULES.space });
    expect(r.hits).toBe(1);
    expect(r.content).not.toContain('血腥');
  });

  it('近义扩展：规则写「禁止绝望」时，同义情绪词（走投无路）一并受限', () => {
    // 用户规则原文是「禁止绝望等相关文字」，意图覆盖整类情绪判决词
    const r = sanitizeRestrictedTerms('他感到走投无路。', { rules: RULES.debt });
    expect(r.hits).toBe(1);
    expect(r.content).not.toContain('走投无路');
  });

  it('近义扩展只作用于情绪族，不把「血腥」扩展成无关词', () => {
    const r = sanitizeRestrictedTerms('他决定退学摆烂。', { rules: RULES.space });
    // 太空规则只禁「血腥」，校园题材的词不应被本轮规则清洗
    expect(r.hits).toBe(0);
  });

  it('校园题材：三个禁用词都被清洗', () => {
    const r = sanitizeRestrictedTerms('他决定摆烂，甚至下跪求人退学。', { rules: RULES.campus });
    expect(r.hits).toBe(3);
    ['摆烂', '下跪', '退学'].forEach((term) => expect(r.content).not.toContain(term));
  });

  it('未配置任何受限词时原样返回（不误伤普通题材）', () => {
    const text = '他陷入了绝望。';
    const r = sanitizeRestrictedTerms(text, { rules: '自由跑团，没有限制。' });
    expect(r.hits).toBe(0);
    expect(r.content).toBe(text);
  });

  it('allowDespair=false 时即使规则没写也会纳入通用情绪词', () => {
    const r = sanitizeRestrictedTerms('走投无路。', { allowDespair: false });
    expect(r.hits).toBe(1);
  });
});

describe('全局知识库绑定：对所有模式、所有席位生效', () => {
  it('会话未绑定任何世界书时保持「不注入」', () => {
    const session = makeSession(RULES.space);
    expect(session.config.globalKnowledgeBaseIds ?? []).toEqual([]);
  });

  it('v2 的 globalKnowledgeBaseIds 迁移到 v3 后不丢失（根因修复）', () => {
    const result = migrateV2ToV3({
      id: 'v2-1',
      title: '旧会话',
      cast: [makeRole('p1', 'player')],
      messages: [],
      config: {
        trpg: { enabled: false, judgeName: 'GM' },
        globalKnowledgeBaseIds: ['世界书A', '  ', '世界书B'],
      },
    } as never);
    expect(result.session).not.toBeNull();
    expect(result.session?.config.globalKnowledgeBaseIds).toEqual(['世界书A', '世界书B']);
  });

  it('空白 id 不写入迁移结果（保持「空 = 不检索」语义）', () => {
    const result = migrateV2ToV3({
      id: 'v2-2',
      title: '空绑定',
      cast: [makeRole('p1', 'player')],
      messages: [],
      config: { trpg: { enabled: false, judgeName: 'GM' }, globalKnowledgeBaseIds: [''] },
    } as never);
    expect(result.session?.config.globalKnowledgeBaseIds).toBeUndefined();
  });
});

describe('规则块通用性：三个题材都能进入法官提示词', () => {
  it.each([
    ['债务', RULES.debt, '30 天内偿还'],
    ['太空', RULES.space, '三号引擎'],
    ['校园', RULES.campus, '90 分学分'],
  ])('%s 题材规则逐字进入提示词', (_label, rules, keyword) => {
    const session = makeSession(rules);
    const view = buildJudgeView(session, { roundIndex: 1 });
    const blocks = buildJudgePrompt(view, { scenarioRules: rules, roundIndex: 1 });
    const block = blocks.find((item) => item.id === 'scenario_rules');
    expect(block).toBeDefined();
    expect(block?.content).toContain(keyword);
  });
});
