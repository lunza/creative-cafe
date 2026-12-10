/**
 * [2026-10-24] characterInfoAudit 纯函数单元测试
 *
 * Spec: audit-character-info-from-images / Task 2.4
 *
 * 背景：v1.11.1 真实运行 4 张图 → 0 条建议，根因是代码用「整串精确相等」计票聚合，
 * 而模型返回的是自由文本（「紫红色马尾，齐刘海」/「紫色长发高马尾」/…）。
 * 现改为「逐图结果全部交给 AI 并集聚合」，本文件只测**解析与安全兜底**：
 * - 合法条目正确映射（共识 / 冲突 / 缺失 / 证据 / 支持率）
 * - 冲突原文必须真实存在于字段（防幻觉替换、防误删）
 * - 缺失值已存在则丢弃
 * - 非法 field / kind / suggested 丢弃；未知图片 id 过滤；重复建议去重
 * - 并集场景：仅 1 张图支持的独立特征也要保留（用户要求计入审核要点）
 * - applyAcceptedSuggestions：替换 / 追加 / 标签去重 / 不删除原文
 * - parseMergedFields（[2026-10-24] AI 自然融合结果）：正常 JSON / 代码块 / 空描述拒绝 /
 *   tags 缺失沿用原值 / 非 JSON 拒绝
 */
import { describe, it, expect } from 'vitest';
import {
  parseAggregationResponse,
  parseMergedFields,
  applyAcceptedSuggestions,
  MAX_SUGGESTIONS,
  type AcceptedSuggestion,
  type AggregationImageRef,
  type ParseAggregationOptions,
} from '../characterInfoAudit';

const ANALYZED: AggregationImageRef[] = [
  { imageId: 'card', label: 'Milf dog主图' },
  { imageId: 'general:a', label: '一般图像-a' },
  { imageId: 'general:b', label: '一般图像-b' },
  { imageId: 'general:c', label: '一般图像-c' },
];

function options(fields: ParseAggregationOptions['fields']): ParseAggregationOptions {
  return { analyzed: ANALYZED, fields };
}

describe('parseAggregationResponse', () => {
  it('正常解析共识、冲突、缺失、证据与支持率', () => {
    const content = JSON.stringify({
      consensus: [
        {
          key: '头发',
          label: '头发',
          value: '紫红色长发',
          supportImages: ['card', 'general:a', 'general:b'],
          outlierImages: ['general:c'],
        },
      ],
      suggestions: [
        {
          field: 'description',
          kind: 'conflict',
          key: '头发',
          label: '头发',
          original: '栗色的短发',
          suggested: '紫红色长发',
          reason: '4 张图中有 3 张为紫红色长发，1 张为紫色长发；字段写的是栗色短发。',
          supportImages: ['card', 'general:a', 'general:b'],
        },
        {
          field: 'description',
          kind: 'missing',
          key: '标志性特征',
          label: '标志性特征',
          original: '',
          suggested: '獠牙',
          supportImages: ['card', 'general:a'],
        },
      ],
    });

    const result = parseAggregationResponse(
      content,
      options({ description: '她有一头栗色的短发，性格温和。', tags: '' }),
    );
    expect(result).not.toBeNull();
    expect(result!.dropped).toBe(0);
    expect(result!.consensus).toHaveLength(1);
    expect(result!.consensus[0].value).toBe('紫红色长发');
    expect(result!.consensus[0].ratio).toBeCloseTo(0.75);
    expect(result!.consensus[0].totalAnalyzed).toBe(4);
    expect(result!.consensus[0].outliers).toEqual([
      { imageId: 'general:c', label: '一般图像-c', value: '' },
    ]);

    expect(result!.suggestions).toHaveLength(2);
    const [conflict, missing] = result!.suggestions;
    expect(conflict.kind).toBe('conflict');
    expect(conflict.field).toBe('description');
    expect(conflict.featureLabel).toBe('头发');
    expect(conflict.original).toBe('栗色的短发');
    expect(conflict.suggested).toBe('紫红色长发');
    expect(conflict.evidence).toHaveLength(3);
    expect(conflict.evidence[0].label).toBe('Milf dog主图');
    expect(missing.kind).toBe('missing');
    expect(missing.original).toBe('');
    expect(missing.suggested).toBe('獠牙');
    // id 唯一（同一特征键可产出多条缺失项）
    expect(new Set(result!.suggestions.map((s) => s.id)).size).toBe(2);
  });

  it('安全兜底：冲突原文不在字段中时丢弃（防幻觉替换 / 防误删）', () => {
    const content = JSON.stringify({
      consensus: [],
      suggestions: [
        {
          field: 'description',
          kind: 'conflict',
          key: '头发',
          original: '栗色的短发',
          suggested: '紫红色长发',
        },
      ],
    });
    const result = parseAggregationResponse(
      content,
      options({ description: '她有一头银色长发。', tags: '' }),
    );
    expect(result!.suggestions).toHaveLength(0);
    expect(result!.dropped).toBe(1);
  });

  it('安全兜底：缺失值已被字段包含时丢弃（不重复追加）', () => {
    const content = JSON.stringify({
      suggestions: [
        { field: 'tags', kind: 'missing', key: '体型', suggested: '丰满' },
      ],
    });
    const result = parseAggregationResponse(content, options({ description: '', tags: '丰满，温柔' }));
    expect(result!.suggestions).toHaveLength(0);
    expect(result!.dropped).toBe(1);
  });

  it('并集场景：仅 1 张图支持的独立特征也要保留为审核要点', () => {
    const content = JSON.stringify({
      consensus: [
        { key: '服装', value: '裸体', supportImages: ['card', 'general:a', 'general:b'] },
        { key: '服装', value: '黑色紧身衣', supportImages: ['general:c'] },
      ],
      suggestions: [
        {
          field: 'description',
          kind: 'missing',
          key: '服装',
          label: '服装',
          suggested: '裸体（3/4 张图）',
          supportImages: ['card', 'general:a', 'general:b'],
        },
        {
          field: 'description',
          kind: 'missing',
          key: '服装',
          label: '服装',
          suggested: '黑色紧身衣（仅 general:c）',
          supportImages: ['general:c'],
        },
      ],
    });
    const result = parseAggregationResponse(content, options({ description: '一位少女。', tags: '' }));
    expect(result!.suggestions).toHaveLength(2);
    expect(result!.consensus).toHaveLength(2);
    expect(result!.consensus[1].ratio).toBeCloseTo(0.25);
  });

  it('非法条目（字段 / 类型 / 空建议值）全部丢弃', () => {
    const content = JSON.stringify({
      suggestions: [
        { field: 'personality', kind: 'missing', suggested: '温柔' },
        { field: 'description', kind: 'replace', suggested: '温柔' },
        { field: 'description', kind: 'missing', suggested: '   ' },
        'not-an-object',
      ],
    });
    const result = parseAggregationResponse(content, options({ description: '一位少女。', tags: '' }));
    expect(result!.suggestions).toHaveLength(0);
    expect(result!.dropped).toBe(4);
  });

  it('未知图片 id 被过滤；共识无有效证据则跳过', () => {
    const content = JSON.stringify({
      consensus: [
        { key: '头发', value: '银发', supportImages: ['ghost-id'] },
        { key: '眼睛', value: '红瞳', supportImages: ['card', 'ghost-id'] },
      ],
      suggestions: [
        {
          field: 'description',
          kind: 'missing',
          key: '眼睛',
          suggested: '红瞳',
          supportImages: ['ghost-id'],
        },
      ],
    });
    const result = parseAggregationResponse(content, options({ description: '一位少女。', tags: '' }));
    expect(result!.consensus).toHaveLength(1);
    expect(result!.consensus[0].supportImages).toEqual(['card']);
    expect(result!.consensus[0].ratio).toBeCloseTo(0.25);
    // 建议本身有效，证据为空也应保留（支持率由调用方按 0 展示）
    expect(result!.suggestions).toHaveLength(1);
    expect(result!.suggestions[0].evidence).toEqual([]);
  });

  it('重复建议去重', () => {
    const duplicate = {
      field: 'description',
      kind: 'missing',
      key: '标志性特征',
      suggested: '獠牙',
    };
    const content = JSON.stringify({ suggestions: [duplicate, { ...duplicate }] });
    const result = parseAggregationResponse(content, options({ description: '一位少女。', tags: '' }));
    expect(result!.suggestions).toHaveLength(1);
    expect(result!.dropped).toBe(1);
  });

  it('容忍 Markdown 代码块包裹与前后噪声', () => {
    const content = [
      '分析如下：',
      '```json',
      JSON.stringify({
        consensus: [],
        suggestions: [
          { field: 'tags', kind: 'missing', key: '体型', suggested: '丰满' },
        ],
      }),
      '```',
      '以上。',
    ].join('\n');
    const result = parseAggregationResponse(content, options({ description: '', tags: '' }));
    expect(result!.suggestions).toHaveLength(1);
  });

  it('非 JSON 响应返回 null；空对象返回空结果（表示无问题）', () => {
    expect(parseAggregationResponse('模型今天不想输出 JSON', options({ description: '', tags: '' }))).toBeNull();
    const empty = parseAggregationResponse('{"consensus":[],"suggestions":[]}', options({ description: '', tags: '' }));
    expect(empty).toEqual({ consensus: [], suggestions: [], dropped: 0 });
  });

  it('建议条数上限生效', () => {
    const suggestions = Array.from({ length: MAX_SUGGESTIONS + 3 }, (_, i) => ({
      field: 'description',
      kind: 'missing',
      key: `部位${i}`,
      suggested: `特征${i}`,
    }));
    const result = parseAggregationResponse(
      JSON.stringify({ consensus: [], suggestions }),
      options({ description: '一位少女。', tags: '' }),
    );
    expect(result!.suggestions).toHaveLength(MAX_SUGGESTIONS);
    expect(result!.dropped).toBe(3);
  });
});

describe('applyAcceptedSuggestions', () => {
  const base = {
    description: '她有一头黑色长发，性格温和。',
    tags: '少女，温和',
  };

  it('描述冲突项做片段替换', () => {
    const accepted: AcceptedSuggestion[] = [
      { id: 'hair:conflict', field: 'description', kind: 'conflict', original: '黑色', suggested: '银色' },
    ];
    const result = applyAcceptedSuggestions(base, accepted);
    expect(result.description).toContain('银色');
    expect(result.description).not.toContain('黑色');
    expect(result.tags).toBe(base.tags);
  });

  it('描述缺失项追加到末尾', () => {
    const accepted: AcceptedSuggestion[] = [
      { id: 'markings:missing', field: 'description', kind: 'missing', original: '', suggested: '狐耳' },
    ];
    const result = applyAcceptedSuggestions(base, accepted);
    expect(result.description).toBe('她有一头黑色长发，性格温和，狐耳');
  });

  it('描述已包含建议值时不重复追加', () => {
    const accepted: AcceptedSuggestion[] = [
      { id: 'x', field: 'description', kind: 'missing', original: '', suggested: '性格温和' },
    ];
    const result = applyAcceptedSuggestions(base, accepted);
    expect(result.description).toBe(base.description);
  });

  it('标签去重追加', () => {
    const accepted: AcceptedSuggestion[] = [
      { id: 'a', field: 'tags', kind: 'missing', original: '', suggested: '狐耳' },
      { id: 'b', field: 'tags', kind: 'missing', original: '', suggested: '少女' },
    ];
    const result = applyAcceptedSuggestions(base, accepted);
    expect(result.tags).toBe('少女，温和，狐耳');
  });

  it('标签冲突项替换同名 token', () => {
    const accepted: AcceptedSuggestion[] = [
      { id: 'c', field: 'tags', kind: 'conflict', original: '温和', suggested: '清冷' },
    ];
    const result = applyAcceptedSuggestions(base, accepted);
    expect(result.tags).toBe('少女，清冷');
  });

  it('无采用项时字段原样返回', () => {
    expect(applyAcceptedSuggestions(base, [])).toEqual(base);
  });

  it('空字段合并时直接写入建议值', () => {
    const accepted: AcceptedSuggestion[] = [
      { id: 'a', field: 'description', kind: 'missing', original: '', suggested: '银发红瞳的少女' },
    ];
    const result = applyAcceptedSuggestions({ description: '', tags: '' }, accepted);
    expect(result.description).toBe('银发红瞳的少女');
  });

  it('冲突替换不产生重复后缀（黑色长发 → 银色，而非银色长发长发）', () => {
    const accepted: AcceptedSuggestion[] = [
      { id: 'hair:conflict', field: 'description', kind: 'conflict', original: '黑色', suggested: '银色长发' },
    ];
    const result = applyAcceptedSuggestions({ description: '她有一头黑色长发。', tags: '' }, accepted);
    expect(result.description).toBe('她有一头银色长发。');
  });

  it('应用建议不删除原有未被提及的内容', () => {
    const accepted: AcceptedSuggestion[] = [
      { id: 'a', field: 'description', kind: 'conflict', original: '黑色', suggested: '银色' },
      { id: 'b', field: 'description', kind: 'missing', original: '', suggested: '狐耳' },
    ];
    const result = applyAcceptedSuggestions(
      { description: '她有一头黑色长发，穿着蓝色披风。', tags: '少女' },
      accepted,
    );
    expect(result.description).toContain('蓝色披风');
    expect(result.description).toContain('银色长发');
    expect(result.description).toContain('狐耳');
    expect(result.description).not.toContain('黑色');
  });
});

describe('parseMergedFields（AI 自然融合结果）', () => {
  const before = { description: '她有一头黑色长发，穿着蓝色披风。', tags: '少女，温和' };

  it('解析正常 JSON 并返回完整字段', () => {
    const merged = parseMergedFields(
      '{"description":"她有一头银色长发，身着蓝色披风。","tags":"少女，清冷"}',
      before,
    );
    expect(merged).not.toBeNull();
    expect(merged!.description).toContain('银色长发');
    expect(merged!.tags).toBe('少女，清冷');
  });

  it('容忍 Markdown 代码块包裹', () => {
    const merged = parseMergedFields(
      '```json\n{"description":"银发少女。","tags":"少女"}\n```',
      before,
    );
    expect(merged).not.toBeNull();
    expect(merged!.description).toBe('银发少女。');
  });

  it('原文非空但融合结果为空 → 拒绝采用（防止清空正文）', () => {
    expect(parseMergedFields('{"description":"","tags":"少女"}', before)).toBeNull();
    expect(parseMergedFields('{"description":"   ","tags":""}', before)).toBeNull();
  });

  it('tags 缺失时沿用原标签', () => {
    const merged = parseMergedFields('{"description":"银发少女。"}', before);
    expect(merged!.tags).toBe(before.tags);
  });

  it('description 不是字符串或非 JSON → 拒绝采用', () => {
    expect(parseMergedFields('{"description":123,"tags":""}', before)).toBeNull();
    expect(parseMergedFields('不是 JSON', before)).toBeNull();
  });

  it('原文为空时允许空描述（仅标签被采纳的场景）', () => {
    const merged = parseMergedFields('{"description":"","tags":"银发，红瞳"}', { description: '', tags: '' });
    expect(merged).toEqual({ description: '', tags: '银发，红瞳' });
  });
});
