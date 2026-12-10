/**
 * 角色一致性校验与纠正反馈测试
 *
 * [2026-10-25] Spec: optimize-example-dialogue-character-consistency / Task 3.5
 */

import { describe, it, expect } from 'vitest';
import { buildExampleVoiceProfile, type ExampleVoiceProfile } from '../exampleDialogueProfile';
import { checkVoiceConsistency, buildVoiceFeedback, VOICE_FEEDBACK_MAX_CHARS } from '../voiceConsistency';

const CARD = `<START>
{{user}}: 今天天气不错，出去走走吗？
{{char}}: *她抬起头，眼神淡淡地扫过来。*
哼，你还真闲。
<START>
{{user}}: 你到底在想什么？
{{char}}: *她沉默了片刻，垂下眼。*
……与你无关。
<START>
{{user}}: 能帮我拿下那本书吗？
{{char}}: *她伸手把书推过来，别开视线。*
自己拿。`;

function makeProfile(): ExampleVoiceProfile {
  const profile = buildExampleVoiceProfile({ mesExample: CARD, charName: '阿岚', userName: 'User' });
  expect(profile).not.toBeNull();
  return profile!;
}

describe('checkVoiceConsistency', () => {
  it('干净回复（有动作、句长接近示例）无违规', () => {
    const result = checkVoiceConsistency(
      '*她抬眼看他，慢慢放下手里的书。* "坐吧，我又不会吃了你。……别乱翻。"',
      makeProfile()
    );
    expect(result.clean).toBe(true);
    expect(result.violations.filter(v => v.severity === 'hard')).toHaveLength(0);
  });

  it('助手腔命中硬违规', () => {
    const result = checkVoiceConsistency(
      '*她抬起头* "作为一个 AI，我很高兴为您服务，请问还有什么可以帮您的吗？"',
      makeProfile()
    );
    expect(result.clean).toBe(false);
    expect(result.violations.some(v => v.code === 'assistant-tone' && v.severity === 'hard')).toBe(true);
  });

  it('元声明命中硬违规', () => {
    const result = checkVoiceConsistency(
      '*她沉默* "按照角色设定，我这个时候应该保持冷淡。……与本示例对话一致。"',
      makeProfile()
    );
    expect(result.clean).toBe(false);
    expect(result.violations.some(v => v.code === 'meta-declaration' && v.severity === 'hard')).toBe(true);
  });

  it('语言错配命中硬违规', () => {
    const result = checkVoiceConsistency(
      '*she looks up slowly and puts down the cup* "Well I suppose you could stay here for a while if you really want to."',
      makeProfile()
    );
    expect(result.clean).toBe(false);
    expect(result.violations.some(v => v.code === 'language-mismatch')).toBe(true);
  });

  it('示例有动作习惯但回复无动作 → 硬违规', () => {
    const result = checkVoiceConsistency('"哼，你还真闲，走吧。"', makeProfile());
    expect(result.clean).toBe(false);
    expect(result.violations.some(v => v.code === 'missing-action' && v.severity === 'hard')).toBe(true);
  });

  it('软信号（Markdown 结构）只记录，不判定为不干净', () => {
    const result = checkVoiceConsistency('*她抬眼看他* **坐吧**。', makeProfile());
    expect(result.clean).toBe(true);
    expect(result.violations.some(v => v.code === 'markdown-structure' && v.severity === 'soft')).toBe(true);
  });

  it('无画像时直接返回干净（调用方零分支）', () => {
    const result = checkVoiceConsistency('作为一个 AI，我很高兴为您服务。', null);
    expect(result.clean).toBe(true);
    expect(result.violations).toHaveLength(0);
  });
});

describe('buildVoiceFeedback', () => {
  it('只汇总硬违规，长度 ≤400，含角色名与重写要求', () => {
    const profile = makeProfile();
    const { violations } = checkVoiceConsistency(
      '*她抬起头* "作为一个 AI，我很高兴为您服务，按照角色设定应该这样。"',
      profile
    );
    const feedback = buildVoiceFeedback(violations, profile, '阿岚');

    expect(feedback.length).toBeLessThanOrEqual(VOICE_FEEDBACK_MAX_CHARS);
    expect(feedback).toContain('角色一致性反馈');
    expect(feedback).toContain('阿岚');
    expect(feedback).toContain('不要解释');
    expect(feedback).toContain('重写整条回复');
    // [2026-10-25] 反馈不得与去AI味规则互相拉扯：示例既有说话习惯不被改写
    expect(feedback).toContain('不要为了去 AI 味而改掉');
    expect(feedback.startsWith('\n\n')).toBe(true);
  });

  it('无硬违规时返回空串', () => {
    const feedback = buildVoiceFeedback(
      [{ code: 'markdown-structure', severity: 'soft', evidence: '**x**', message: 'Markdown' }],
      makeProfile(),
      '阿岚'
    );
    expect(feedback).toBe('');
  });
});
