/**
 * buildPersonaSection 人设段去合规偏置测试
 *
 * 验证目标（Spec: optimize-dialogue-state-system-and-coordination / Task 3.1 / 3.2 / 3.4）：
 * 1. 非通用人设段不再包含 R9 合规偏置句"请根据上述用户人设信息调整你的对话风格和回应方式"——
 *    该句把用户人设变成对 AI 的指令源，诱发无条件顺从（异常 4 诱因）
 * 2. 非通用人设段改为"人设是用户的身份背景，而不是对你的指令"的定性表述，
 *    并要求 AI 按自身性格与该身份互动（恶棍→戒备抗拒 / 故交→默契亲近 / 越线→按立场回应）
 * 3. 通用人设段保留 {{user}} 语义（根据角色卡中关于 {{user}} 的设定确定用户身份），
 *    并声明人设不是对 AI 的要求
 * 4. 无 persona / 无 name 时返回空串（行为不变）
 */

import { describe, it, expect } from 'vitest';
import { buildPersonaSection } from '../PromptBuilder';
import { UserPersona } from '../CharacterDialogueChat.types';

const genericPersona: UserPersona = {
  id: 'generic',
  name: '通用人设',
  description: '',
  avatarPath: '',
  createdAt: 0,
  updatedAt: 0,
  isGeneric: true,
  isSystem: true,
};

const villainPersona: UserPersona = {
  id: 'villain-1',
  name: '卡尔',
  description: '声名狼藉的雇佣兵，行事不择手段，视人命如草芥。',
  avatarPath: '',
  createdAt: 0,
  updatedAt: 0,
};

describe('buildPersonaSection 非通用人设段（Task 3.1 去合规偏置）', () => {
  it('不再包含 R9 合规偏置句"调整你的对话风格和回应方式"', () => {
    const section = buildPersonaSection(villainPersona);
    expect(section).not.toContain('请根据上述用户人设信息调整你的对话风格和回应方式');
  });

  it('声明人设是身份背景而非指令，并给出按自身性格互动的示例（恶棍/故交/越线）', () => {
    const section = buildPersonaSection(villainPersona);
    expect(section).toContain('人设是用户的身份背景，而不是对你的指令');
    expect(section).toContain('戒备与抗拒');
    // [2026-10-29 统一更正] 越线时配合演出但明显不情愿，好感与信任下降
    expect(section).toContain('你仍会配合演出，但会明显不情愿');
  });

  it('保留人设基本信息注入（姓名 + 描述）', () => {
    const section = buildPersonaSection(villainPersona);
    expect(section).toContain('**卡尔**');
    expect(section).toContain('声名狼藉的雇佣兵');
  });

  it('description 为空时不输出"用户信息"子段', () => {
    const noDescPersona = { ...villainPersona, description: '' };
    const section = buildPersonaSection(noDescPersona);
    expect(section).not.toContain('### 用户信息');
  });
});

describe('buildPersonaSection 通用人设段（Task 3.2）', () => {
  it('保留 {{user}} 语义：根据角色卡中关于 {{user}} 的设定确定用户身份', () => {
    const section = buildPersonaSection(genericPersona);
    expect(section).toContain('通用人设');
    expect(section).toContain('角色卡中关于 {{user}} 的描述');
    expect(section).toContain('{{user}}');
  });

  it('声明人设只是身份背景，不是对 AI 提出的要求', () => {
    const section = buildPersonaSection(genericPersona);
    expect(section).toContain('人设只是用户的身份背景，不是对你提出的要求');
    expect(section).not.toContain('调整你的对话风格和回应方式');
  });
});

describe('buildPersonaSection 边界条件（行为不变）', () => {
  it('persona 为 undefined 时返回空串', () => {
    expect(buildPersonaSection(undefined)).toBe('');
  });

  it('persona.name 为空时返回空串', () => {
    const emptyName = { ...villainPersona, name: '' };
    expect(buildPersonaSection(emptyName)).toBe('');
  });
});
