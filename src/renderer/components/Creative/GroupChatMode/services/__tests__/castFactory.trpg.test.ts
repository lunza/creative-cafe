import { describe, it, expect } from 'vitest';
import {
  TRPG_DEFAULT_JUDGE_NAME,
  TRPG_JUDGE_ROLE_ID,
} from '../../../../../../shared/types/groupChat.types';
import { makeSession } from '../../engine/__tests__/fixtures';
import { ensureTrpgJudge } from '../castFactory';

describe('ensureTrpgJudge', () => {
  it('自动创建唯一法官席位并绑定 judgeRoleId，重复调用幂等', () => {
    const base = makeSession();
    const once = ensureTrpgJudge(base);

    const judges = once.cast.filter((role) => role.kind === 'judge');
    expect(judges).toHaveLength(1);
    expect(judges[0].id).toBe(TRPG_JUDGE_ROLE_ID);
    expect(judges[0].displayName).toBe(TRPG_DEFAULT_JUDGE_NAME);
    expect(once.config.trpg.judgeRoleId).toBe(TRPG_JUDGE_ROLE_ID);

    const twice = ensureTrpgJudge(once);
    expect(twice.cast.filter((role) => role.kind === 'judge')).toHaveLength(1);
    expect(twice.cast).toHaveLength(once.cast.length);
  });
});
