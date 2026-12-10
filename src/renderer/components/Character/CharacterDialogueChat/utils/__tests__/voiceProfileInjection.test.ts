/**
 * 画像注入位置测试
 *
 * [2026-10-25] Spec: optimize-example-dialogue-character-consistency / Task 2.5
 *
 * 断言：
 * - 画像块位于 `<role_identity>` 之前（系统提示最优先级位）
 * - 画像存在时 `<priority_note>` 把"示例对话特征"置于裁决顺序首位
 * - 原始示例块不再带 `style_only="true"`（语义升级为直接证据）
 * - 无示例卡不产生画像块、裁决顺序保持原样（零新增）
 */

import { describe, it, expect } from 'vitest';
import { buildCharacterContext } from '../../promptCore';

const CARD_WITH_EXAMPLES = {
  name: '阿岚',
  personality: '冷淡、嘴硬心软，说话简短。',
  description: '一位常年待在旧书店的少女，习惯用动作掩藏情绪。',
  mes_example: `<START>
{{user}}: 今天天气不错，出去走走吗？
{{char}}: *她抬起头，眼神淡淡地扫过来。*
哼，你还真闲。
<START>
{{user}}: 你到底在想什么？
{{char}}: *她沉默了片刻，垂下眼。*
……与你无关。`,
};

describe('buildCharacterContext 画像注入', () => {
  it('画像块位于 <role_identity> 之前', () => {
    const context = buildCharacterContext(CARD_WITH_EXAMPLES, 'User');
    const profileIdx = context.indexOf('<character_voice_profile');
    const identityIdx = context.indexOf('<role_identity>');

    expect(profileIdx).toBeGreaterThanOrEqual(0);
    expect(identityIdx).toBeGreaterThan(profileIdx);
    expect(context).toContain('priority="highest"');
    expect(context).toContain('source="mes_example"');
  });

  it('画像存在时裁决顺序以"示例对话特征"开头', () => {
    const context = buildCharacterContext(CARD_WITH_EXAMPLES, 'User');
    expect(context).toContain('示例对话特征 > 角色设定 > 数值状态阶段行为');
    expect(context).toContain('以示例特征为准');
  });

  it('原始示例块去掉 style_only 并声明为直接证据', () => {
    const context = buildCharacterContext(CARD_WITH_EXAMPLES, 'User');
    expect(context).not.toContain('style_only');
    expect(context).toContain('<example_dialogue>');
    expect(context).toContain('语言与行为直接证据');
  });

  it('无示例卡零新增：无画像块，裁决顺序保持原样', () => {
    const context = buildCharacterContext(
      { name: '阿岚', personality: '冷淡。', description: '旧书店少女。' },
      'User'
    );
    expect(context).not.toContain('<character_voice_profile');
    expect(context).not.toContain('<example_dialogue>');
    expect(context).toContain('冲突裁决顺序（高优先级胜出）：角色设定 > 数值状态阶段行为');
  });

  it('画像块长度受上限约束', () => {
    const context = buildCharacterContext(CARD_WITH_EXAMPLES, 'User');
    const start = context.indexOf('<character_voice_profile');
    const end = context.indexOf('</character_voice_profile>') + '</character_voice_profile>'.length;
    expect(end).toBeGreaterThan(start);
    expect(end - start).toBeLessThanOrEqual(1200);
  });

  // [2026-10-29] Spec: enforce-dialogue-boundary-and-state-reaction-consistency / Task 5.3
  it('含示例分支：裁决顺序后追加底线例外句（底线高于示例特征与阶段行为）', () => {
    const context = buildCharacterContext(CARD_WITH_EXAMPLES, 'User');
    expect(context).toContain('但角色设定中明文的禁止事项与底线声明是绝对约束，优先级高于示例对话特征与数值状态阶段行为');
  });

  it('无示例分支：同样携带底线例外句', () => {
    const context = buildCharacterContext(
      { name: '阿岚', personality: '冷淡。', description: '旧书店少女。' },
      'User'
    );
    expect(context).toContain('但角色设定中明文的禁止事项与底线声明是绝对约束，优先级高于示例对话特征与数值状态阶段行为');
  });
});
