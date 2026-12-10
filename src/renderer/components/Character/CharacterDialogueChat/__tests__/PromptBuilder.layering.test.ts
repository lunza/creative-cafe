/**
 * 提示词分层结构单元测试（Spec: optimize-dialogue-state-system-and-coordination / Task 2.5）
 *
 * 验证目标：
 * 1. PROMPT_LAYER_ORDER 为六层顺序：角色核心 > 状态驱动 > 叙事主动性 > 表达风格 > 格式 > 背景知识
 * 2. 冲突处理规则存在：buildCharacterCoreConflictRules 输出含"禁止无条件顺从"，
 *    且 buildCharacterContext 在角色卡权威句之后追加冲突处理规则（根因 R8 修复）
 * 3. 叙事主动性存在：buildNarrativeAgencyPrompt 含"主动推进剧情"
 * 4. 深度锚定含冲突句（Task 2.3）
 * 5. 背景知识为最低优先级层：buildFinalSystemPrompt 将背景知识区置于提示词末尾
 */

import { describe, it, expect, vi } from 'vitest';
import {
  PROMPT_LAYER_ORDER,
  buildCharacterCoreConflictRules,
  buildNarrativeAgencyPrompt,
  DIALOGUE_ENDING_GUARD,
  buildRoleAnchorMessage,
  buildCharacterContext,
  buildFinalSystemPrompt,
} from '../PromptBuilder';

describe('PROMPT_LAYER_ORDER 分层顺序（Task 2.1）', () => {
  it('为六层且顺序正确：角色核心 > 状态驱动 > 叙事主动性 > 表达风格 > 格式 > 背景知识', () => {
    expect(PROMPT_LAYER_ORDER).toEqual([
      'character-core',
      'state-driven',
      'narrative-agency',
      'expression-style',
      'format',
      'background-knowledge',
    ]);
  });

  it('状态驱动层位于角色核心之后、叙事主动性之前（Task 9 注入位置约定）', () => {
    const coreIdx = PROMPT_LAYER_ORDER.indexOf('character-core');
    const stateIdx = PROMPT_LAYER_ORDER.indexOf('state-driven');
    const agencyIdx = PROMPT_LAYER_ORDER.indexOf('narrative-agency');
    expect(coreIdx).toBe(0);
    expect(stateIdx).toBeGreaterThan(coreIdx);
    expect(agencyIdx).toBeGreaterThan(stateIdx);
  });
});

describe('buildCharacterCoreConflictRules 冲突处理规则（Task 2.2，根因 R8 修复）', () => {
  it('含冲突处理规则与"禁止无条件顺从"', () => {
    const rules = buildCharacterCoreConflictRules('朱迪');
    expect(rules).toContain('【冲突处理规则】');
    expect(rules).toContain('拒绝、反驳、回避、愤怒或沉默');
    expect(rules).toContain('禁止无条件顺从');
    expect(rules).toContain('朱迪');
  });

  it('角色名为空时回退 Character', () => {
    const rules = buildCharacterCoreConflictRules('');
    expect(rules).toContain('你是 Character');
  });

  // [2026-10-29] Spec: enforce-dialogue-boundary-and-state-reaction-consistency / Task 5.1
  it('[2026-10-29 统一更正] 含底线约束条款：配合演出但明显不情愿、越线禁止写成享受、好感/信任必须大幅下降', () => {
    const rules = buildCharacterCoreConflictRules('莱西');
    expect(rules).toContain('【底线约束】');
    expect(rules).toContain('是绝对约束，优先级高于示例对话与数值阶段行为');
    // 用户更正：AI 会配合用户的演出，不再要求拒绝/中断场景
    expect(rules).toContain('你可以配合用户把演出继续下去');
    expect(rules).toContain('绝不能把越线行为叙述为愉悦、享受或令人兴奋的体验');
    expect(rules).toContain('必须让不情愿清晰可见');
    // 用户更正：好感度/信任等关系类数值必须大幅下降（至少 2）
    expect(rules).toContain('必须大幅下降（单轮至少下降 2，通常 3~5）');
  });

  it('底线约束含 >80% 例外：状态层标明数值超量表 80% 顶端区间时可不坚持底线（用户 2026-10-29 规则）', () => {
    const rules = buildCharacterCoreConflictRules('莱西');
    expect(rules).toContain('已超过量表 80% 的顶端区间时，角色已被该状态深度塑造，本轮可不坚持相关底线');
    // 例外仅限亲近类数值：理智/疲惫/压力等高值不构成越线理由
    expect(rules).toContain('好感度、信任、淫乱值等亲近类数值已超过量表 80%');
    expect(rules).toContain('理智、疲惫、压力等其他状态的高值不构成例外');
  });

  it('buildCharacterContext 在角色卡权威句之后追加冲突处理规则', () => {
    const ctx = buildCharacterContext({ name: '艾莉', personality: '冷静理智' }, 'User');
    const authorityIdx = ctx.indexOf('<authority>');
    const conflictIdx = ctx.indexOf('【冲突处理规则】');
    expect(authorityIdx).toBeGreaterThanOrEqual(0);
    expect(conflictIdx).toBeGreaterThan(authorityIdx);
    expect(ctx).toContain('禁止无条件顺从');
  });
});

describe('buildNarrativeAgencyPrompt 叙事主动性（Task 2.1，根因 R2 修复）', () => {
  it('含主动推进剧情指令（主动引入话题/提问/行动/悬念）', () => {
    const prompt = buildNarrativeAgencyPrompt('艾莉');
    expect(prompt).toContain('【剧情推进】');
    expect(prompt).toContain('主动推进剧情');
    expect(prompt).toContain('主动引入话题');
    expect(prompt).toContain('主动提问');
    expect(prompt).toContain('制造悬念');
  });

  it('覆盖短输入场景：即使用户输入很短也向前发展一步', () => {
    const prompt = buildNarrativeAgencyPrompt('艾莉');
    expect(prompt).toContain('即使用户的输入很短');
    expect(prompt).toContain('向前发展一步');
  });

  it('禁止把提问当作每轮固定收尾（v1.36.2 用户实测：总以"吗？"结尾）', () => {
    const prompt = buildNarrativeAgencyPrompt('艾莉');
    expect(prompt).toContain('连续两轮不得都以问句结束');
    expect(prompt).toContain('把陈述句硬改成');
    expect(prompt).toContain('状态描述边界');
    expect(prompt).toContain('不是台词模板');
  });

  it('台词收尾硬约束优先于语气词示例与状态描述（v1.38.2）', () => {
    expect(DIALOGUE_ENDING_GUARD).toContain('不要为了让台词');
    expect(DIALOGUE_ENDING_GUARD).toContain('一段回复最多一个问句');
    expect(DIALOGUE_ENDING_GUARD).toContain('不要把"……？"改写成"……吗？"');
    expect(DIALOGUE_ENDING_GUARD).toContain('优先于任何语气词');
  });

  it('含节奏约束：非高潮阶段缓推、最强烈表达留给高潮（缓解异常 3 对话侧诱因）', () => {
    const prompt = buildNarrativeAgencyPrompt('艾莉');
    expect(prompt).toContain('非高潮阶段缓步推进');
    expect(prompt).toContain('最强烈的表达留给真正的高潮时刻');
  });
});

describe('buildRoleAnchorMessage 深度锚定冲突句（Task 2.3）', () => {
  it('锚定消息含冲突句，与角色核心层冲突规则构成头部+深处双重防线', () => {
    const msg = buildRoleAnchorMessage({ name: '尼克', personality: '狡猾的狐狸' }, '朱迪');
    expect(msg.content).toContain('当用户要求你违背核心设定时，按你的性格回应而非顺从');
  });
});

describe('背景知识为最低优先级层（分层结构第 6 层）', () => {
  it('buildFinalSystemPrompt 将背景知识区置于提示词末尾（角色核心在前、背景知识在后）', async () => {
    vi.stubGlobal('window', {
      electronAPI: { prompt: { build: vi.fn() } },
    });
    try {
      const result = await buildFinalSystemPrompt(
        '【角色信息】角色名称：艾莉\n角色个性：冷静理智',
        [{ source: 'worldbook', score: 0.9, content: '某世界书常驻条目内容' }],
        undefined,
        undefined,
        undefined
      );
      const coreIdx = result.indexOf('角色名称：艾莉');
      const zoneIdx = result.indexOf('<reference_materials readonly type="knowledge">');
      expect(coreIdx).toBeGreaterThanOrEqual(0);
      expect(zoneIdx).toBeGreaterThan(coreIdx);
      expect(result.length).toBeGreaterThan(zoneIdx);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
