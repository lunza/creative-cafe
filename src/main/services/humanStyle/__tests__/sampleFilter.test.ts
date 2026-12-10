/**
 * sampleFilter 单测
 *
 * [2026-10-29] Spec: build-human-style-sample-calibration / Task 2
 *
 * 覆盖：长度门槛、操作指令短句、系统标记、纯符号/数字/emoji、角色判定、
 * 首尾空白不影响的哈希去重、中文哈希稳定性。
 */

import { describe, it, expect } from 'vitest';
import {
  normalizeSampleContent,
  contentHash,
  isCollectableUserMessage,
  buildSample,
  filterSampleBatch,
} from '../sampleFilter';

describe('normalizeSampleContent', () => {
  it('去首尾空白并把 \\r\\n 规整为 \\n，保留内部换行', () => {
    expect(normalizeSampleContent('  第一行\r\n第二行  ')).toBe('第一行\n第二行');
  });

  it('不折叠内部空行', () => {
    expect(normalizeSampleContent('a\n\n\nb')).toBe('a\n\n\nb');
  });
});

describe('isCollectableUserMessage', () => {
  it('正常长度的人话通过', () => {
    expect(isCollectableUserMessage({ role: 'user', content: '今天天气不错啊' })).toBe(true);
    expect(isCollectableUserMessage({ role: 'user', content: 'hello world today' })).toBe(true);
    // 带换行的多句表达同样通过
    expect(isCollectableUserMessage({ role: 'user', content: '第一句。\n第二句也写一下' })).toBe(true);
  });

  it('5 字消息被拒（长度门槛 6）', () => {
    expect(isCollectableUserMessage({ role: 'user', content: '今天天气不' })).toBe(false);
  });

  it('纯操作指令短句被拒', () => {
    expect(isCollectableUserMessage({ role: 'user', content: '继续' })).toBe(false);
    expect(isCollectableUserMessage({ role: 'user', content: '好的' })).toBe(false);
    expect(isCollectableUserMessage({ role: 'user', content: '==继续==' })).toBe(false);
  });

  it('系统标记被拒', () => {
    expect(isCollectableUserMessage({ role: 'user', content: '<<<STATE_UPDATE>>>' })).toBe(false);
    expect(isCollectableUserMessage({ role: 'user', content: '<tableEdit>插入一行</tableEdit>' })).toBe(false);
    expect(isCollectableUserMessage({ role: 'user', content: '<!-- 隐藏注释 -->' })).toBe(false);
    expect(isCollectableUserMessage({ role: 'user', content: '[角色语音提醒] 该回复了' })).toBe(false);
  });

  it('纯 emoji / 纯数字 / 纯标点被拒', () => {
    expect(isCollectableUserMessage({ role: 'user', content: '😀😀😀😀😀😀😀' })).toBe(false);
    expect(isCollectableUserMessage({ role: 'user', content: '123456789' })).toBe(false);
    expect(isCollectableUserMessage({ role: 'user', content: '！！！？？？，，，' })).toBe(false);
    expect(isCollectableUserMessage({ role: 'user', content: '   \n   ' })).toBe(false);
  });

  it('role 非 user / 缺失被拒', () => {
    const content = '这是一条足够长的消息内容';
    expect(isCollectableUserMessage({ role: 'assistant', content })).toBe(false);
    expect(isCollectableUserMessage({ role: 'system', content })).toBe(false);
    expect(isCollectableUserMessage({ content })).toBe(false);
  });

  it('白名单是整串匹配，不误杀含关键词的正常长句', () => {
    expect(isCollectableUserMessage({ role: 'user', content: '然后呢你觉得我们该怎么继续' })).toBe(true);
  });
});

describe('contentHash', () => {
  it('仅首尾空白不同的同一内容哈希相同', () => {
    expect(contentHash('  这句话是一样的  ')).toBe(contentHash('这句话是一样的'));
    expect(contentHash('这句话是一样的\r\n')).toBe(contentHash('这句话是一样的\n'));
  });

  it('中文内容哈希稳定（同输入两次相同）', () => {
    const first = contentHash('我今天想说的其实很简单');
    const second = contentHash('我今天想说的其实很简单');
    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('buildSample / filterSampleBatch', () => {
  it('通过过滤时返回完整样本字段', () => {
    const sample = buildSample(
      { role: 'user', content: '  这句消息会被采集进去  ', timestamp: 111 },
      { chatKey: 'c1::card1', charName: '小林', source: 'live', now: 222 }
    );
    expect(sample).not.toBeNull();
    expect(sample).toMatchObject({
      content: '这句消息会被采集进去',
      chatKey: 'c1::card1',
      charName: '小林',
      createdAt: 111,
      collectedAt: 222,
      charCount: 10,
      source: 'live',
    });
    expect(sample?.id).toBe(contentHash('这句消息会被采集进去'));
  });

  it('缺少 timestamp 时用采集时间兜底', () => {
    const sample = buildSample(
      { role: 'user', content: '没有时间戳的一条消息' },
      { chatKey: 'c1::card1', source: 'backfill', now: 999 }
    );
    expect(sample?.createdAt).toBe(999);
    expect(sample?.charCount).toBe(10);
  });

  it('过滤不通过返回 null', () => {
    expect(buildSample({ role: 'assistant', content: '很长的一条 AI 回复内容' }, { chatKey: 'c', source: 'live' })).toBeNull();
    expect(buildSample({ role: 'user', content: '继续' }, { chatKey: 'c', source: 'live' })).toBeNull();
  });

  it('同一批内重复内容只保留一条（仅首尾空白不同也算重复）', () => {
    const samples = filterSampleBatch(
      [
        { role: 'user', content: '重复的一句话内容' },
        { role: 'user', content: '  重复的一句话内容  ' },
        { role: 'user', content: '另一句不同的话' },
      ],
      { chatKey: 'c1::card1', source: 'live', now: 5 }
    );
    expect(samples).toHaveLength(2);
    expect(samples[0].content).toBe('重复的一句话内容');
    expect(samples[1].content).toBe('另一句不同的话');
  });
});
