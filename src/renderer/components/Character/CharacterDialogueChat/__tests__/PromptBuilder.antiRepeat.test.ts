/**
 * 背景知识防逐字复读 + 事件行合并规则测试
 *
 * 验证目标（Spec: optimize-dialogue-state-system-and-coordination / Task 4）：
 * 1. buildFinalSystemPrompt 区域 1/2/3 均包含防逐字复读措辞
 *    "不要逐字引用或复述原文"（根因 R5 修复：背景条目被当素材逐字搬进回复，
 *    是长对话语义冗余/机械感的来源之一）
 * 2. buildAsyncTableOrganizeInstructions 动态追加事件类记录合并规则
 *    （模板路径与硬编码回退路径均生效——mergeNewDefaultTemplates 不更新
 *    存量 DB 模板，动态追加是唯一全量生效路径）
 * 3. table-organize SKILL.md（agent 路径）包含事件合并规则
 *
 * 根因映射：R5（防复读）+ R4（事件行无限膨胀）
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as path from 'path';
import { readFileSync } from 'fs';

const promptBuildMock = vi.fn().mockResolvedValue({
  success: false,
  error: 'not configured',
});

let consoleLogSpy: ReturnType<typeof vi.spyOn>;
let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

// 每个测试前重新 stub window + 静音 console：
// 模块级 stubGlobal 会被 afterEach 的 unstubAllGlobals 移除，
// 且 buildAsyncTableOrganizeInstructions 直接裸引用 window（无 electronAPI 守卫），
// window 缺失时抛 ReferenceError 落入硬编码回退——必须逐测试重建 stub。
beforeEach(() => {
  vi.stubGlobal('window', {
    electronAPI: {
      prompt: {
        build: promptBuildMock,
      },
    },
  });
  consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  consoleLogSpy.mockRestore();
  consoleErrorSpy.mockRestore();
});

import { buildFinalSystemPrompt, buildAsyncTableOrganizeInstructions } from '../PromptBuilder';

describe('buildFinalSystemPrompt 防逐字复读措辞（Task 4.1 / 根因 R5）', () => {
  it('区域 1（相关背景知识）包含防逐字复读措辞', async () => {
    const result = await buildFinalSystemPrompt(
      '基础 prompt',
      [{ source: 'worldbook', content: '世界书条目内容', score: 0.9 }],
      undefined,
      undefined,
      undefined,
      undefined
    );
    expect(result).toContain('<reference_materials readonly type="knowledge">');
    expect(result).toContain('不要逐字引用或复述原文');
    expect(result).toContain('用它提供的信息去构造场景与情节');
  });

  it('区域 2（本会话相关历史片段）包含防逐字复读措辞', async () => {
    const result = await buildFinalSystemPrompt(
      '基础 prompt',
      [],
      undefined,
      undefined,
      undefined,
      [{ content: '历史内容', score: 0.8, timestamp: 1000 }]
    );
    expect(result).toContain('<reference_materials readonly type="chat_history">');
    expect(result).toContain('只用于回忆与衔接');
    expect(result).toContain('不要重复其中的句子与动作描写');
  });

  it('区域 3（记忆表格数据）包含防逐字复读措辞', async () => {
    const result = await buildFinalSystemPrompt(
      '基础 prompt',
      [],
      '| 1 | id_1 | 朱迪 | 警官 |',
      undefined,
      undefined,
      undefined
    );
    expect(result).toContain('<reference_materials readonly type="memory">');
    expect(result).toContain('不要逐字引用或复述记忆条目');
    expect(result).toContain('保证角色关系、事实与时间的一致性');
    expect(result).toContain('【当前剧情时间】');
  });

  it('无背景知识/历史/记忆表格时不注入任何防复读措辞（区域 4 异步指令不受影响）', async () => {
    const result = await buildFinalSystemPrompt('基础 prompt', [], undefined, undefined, undefined, undefined);
    expect(result).toBe('基础 prompt');
  });
});

describe('buildAsyncTableOrganizeInstructions 事件行合并规则（Task 4.2 / 根因 R4）', () => {
  it('模板成功路径：baseInstructions 之后动态追加事件类记录合并规则', async () => {
    // mockReset 后重新提供成功实现（模块级 mockResolvedValue 是失败回退实现）
    promptBuildMock.mockReset().mockResolvedValueOnce({
      success: true,
      data: { systemPrompt: '模板固定指令内容' },
    });
    const instructions = await buildAsyncTableOrganizeInstructions();
    expect(instructions).toContain('模板固定指令内容');
    expect(instructions).toContain('【事件类记录合并规则 - 必须遵守】');
    expect(instructions).toContain('必须用 updateRow 更新原事件行的描述与结果字段，禁止 insertRow 追加新行');
    // 合并规则位于模板固定指令之后（动态追加，而非模板自带）
    expect(instructions.indexOf('模板固定指令内容')).toBeLessThan(
      instructions.indexOf('【事件类记录合并规则 - 必须遵守】')
    );
  });

  it('硬编码回退路径：同样包含事件类记录合并规则（存量 DB 模板不更新的兜底）', async () => {
    // 上一个测试 mockReset 后无实现，这里显式恢复失败回退实现
    promptBuildMock.mockResolvedValueOnce({ success: false, error: 'not configured' });
    const instructions = await buildAsyncTableOrganizeInstructions();
    expect(instructions).toContain('【事件类记录合并规则 - 必须遵守】');
    expect(instructions).toContain('只有与已有事件无延续关系的全新事件，才允许 insertRow');
  });
});

describe('table-organize SKILL.md 事件合并规则（Task 4.2 agent 路径）', () => {
  it('SKILL.md 注意事项包含事件类记录合并规则', () => {
    // __tests__ → CharacterDialogueChat → Character → components → renderer → src
    const skillPath = path.resolve(
      __dirname,
      '../../../../../main/services/agent/skills/builtin-skills/table-organize/SKILL.md'
    );
    const content = readFileSync(skillPath, 'utf-8');
    expect(content).toContain('事件类记录必须合并而非追加');
    expect(content).toContain('禁止 `insertRow` 追加新行');
  });
});
