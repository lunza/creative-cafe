import { describe, it, expect } from 'vitest';
import type { GroupChatRole } from '../../../../../../shared/types/groupChat.types';
import {
  buildCharacterCardPayload,
  resolveAvatarBase64,
  sanitizeCardFileName,
  stripPngDataUrl,
} from '../saveRoleToCard';

function makeRole(overrides: Partial<GroupChatRole> = {}): GroupChatRole {
  return {
    id: 'role-1',
    characterCardId: '',
    characterCardName: '林默',
    displayName: '林默',
    characterCardContent: '一位沉默的调查员',
    personality: '冷静、谨慎',
    scenario: '雨夜列车',
    first_mes: '你也在等这班车？',
    mes_example: '',
    system_prompt: '保持克制',
    creator_notes: '',
    tags: ['调查员', '克苏鲁'],
    color: '#6366f1',
    enabled: true,
    order: 0,
    params: { temperature: 0.85, max_tokens: 900, responseHintChars: 300 },
    stateDefs: [],
    memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
    knowledgeBaseIds: [],
    ...overrides,
  };
}

describe('sanitizeCardFileName', () => {
  it('保留中文、字母与数字', () => {
    expect(sanitizeCardFileName('林默Lin2')).toBe('林默Lin2');
  });

  it('非法字符转下划线并去掉首尾下划线', () => {
    expect(sanitizeCardFileName(' 林/默: "调查员" ')).toBe('林_默___调查员');
  });

  it('空名与纯符号回退为「角色」', () => {
    expect(sanitizeCardFileName('')).toBe('角色');
    expect(sanitizeCardFileName('   ')).toBe('角色');
    expect(sanitizeCardFileName('///')).toBe('角色');
  });
});

describe('stripPngDataUrl', () => {
  it('PNG data URL 返回纯 base64', () => {
    expect(stripPngDataUrl('data:image/png;base64,AAAA')).toBe('AAAA');
  });

  it('非 PNG 或空值返回 null', () => {
    expect(stripPngDataUrl('data:image/jpeg;base64,AAAA')).toBeNull();
    expect(stripPngDataUrl('')).toBeNull();
    expect(stripPngDataUrl(undefined)).toBeNull();
  });
});

describe('buildCharacterCardPayload', () => {
  it('席位字段映射到角色卡 data', () => {
    const payload = buildCharacterCardPayload(makeRole());
    expect(payload.data).toMatchObject({
      name: '林默',
      description: '一位沉默的调查员',
      personality: '冷静、谨慎',
      scenario: '雨夜列车',
      first_mes: '你也在等这班车？',
      system_prompt: '保持克制',
      tags: ['调查员', '克苏鲁'],
    });
  });

  it('displayName 为空时回退 characterCardName，再回退「未命名角色」', () => {
    expect(
      buildCharacterCardPayload(makeRole({ displayName: '', characterCardName: '周' })).data.name
    ).toBe('周');
    expect(
      buildCharacterCardPayload(makeRole({ displayName: '', characterCardName: '' })).data.name
    ).toBe('未命名角色');
  });

  it('tags 缺省时给空数组，creator_notes 缺省时写入来源说明', () => {
    const payload = buildCharacterCardPayload(
      makeRole({ tags: undefined, creator_notes: '' })
    );
    expect(payload.data.tags).toEqual([]);
    expect(String(payload.data.creator_notes)).toContain('一键存档');
  });
});

describe('resolveAvatarBase64', () => {
  it('已有 PNG 头像时直接复用其 base64', () => {
    expect(resolveAvatarBase64(makeRole({ avatarDataUrl: 'data:image/png;base64,QUJD' }))).toBe(
      'QUJD'
    );
  });

  it('无可用头像时回退为合法 PNG（魔数正确）', () => {
    const base64 = resolveAvatarBase64(makeRole({ avatarDataUrl: undefined }));
    const buffer = Buffer.from(base64, 'base64');
    expect(buffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  });

  it('非 PNG 头像不直接复用，仍产出合法 PNG', () => {
    const base64 = resolveAvatarBase64(makeRole({ avatarDataUrl: 'data:image/jpeg;base64,QUJD' }));
    expect(base64).not.toBe('QUJD');
    expect(Buffer.from(base64, 'base64').subarray(1, 4).toString('ascii')).toBe('PNG');
  });
});
