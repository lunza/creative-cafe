/**
 * [2026-10-23] LoRA 标签构建的单元测试。
 *
 * 背景：Qwen-Image 2.1 的 LoRA 支持是通过 Forge 的 prompt 标签实现的，
 * 拼接规则一旦出错（权重格式、名字含分隔符、同名重复叠加）会静默失效或强度异常，
 * 因此把规则抽成纯函数并在此锁死。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  buildLoraPromptTags,
  prependLoraTags,
  normalizeLoraWeight,
  validateLoraName,
  LORA_WEIGHT_MIN,
  LORA_WEIGHT_MAX,
} from '../loraPromptTags';

describe('[2026-10-23] buildLoraPromptTags：基本拼接', () => {
  it('单个 LoRA → <lora:name:weight>', () => {
    expect(buildLoraPromptTags([{ name: 'pussyV2', weight: 1 }])).toBe('<lora:pussyV2:1>');
  });

  it('多个 LoRA 用空格分隔，顺序与输入一致', () => {
    expect(
      buildLoraPromptTags([
        { name: 'a', weight: 0.8 },
        { name: 'b', weight: 1 },
      ]),
    ).toBe('<lora:a:0.8> <lora:b:1>');
  });

  it('缺省权重按 1 处理', () => {
    expect(buildLoraPromptTags([{ name: 'x' }])).toBe('<lora:x:1>');
  });

  it('空数组 / null / undefined 返回空串（调用方据此跳过前缀拼接）', () => {
    expect(buildLoraPromptTags([])).toBe('');
    expect(buildLoraPromptTags(null)).toBe('');
    expect(buildLoraPromptTags(undefined)).toBe('');
  });

  it('名字自动 trim', () => {
    expect(buildLoraPromptTags([{ name: '  pussyV2  ', weight: 1 }])).toBe('<lora:pussyV2:1>');
  });
});

describe('[2026-10-23] buildLoraPromptTags：同名去重', () => {
  it('同名（忽略大小写）只保留最后一条权重', () => {
    // 若都保留，Forge 会叠加两次补丁，实际强度变成和，与用户改权重的直觉不符
    expect(
      buildLoraPromptTags([
        { name: 'pussyV2', weight: 0.5 },
        { name: 'pussyV2', weight: 1.5 },
      ]),
    ).toBe('<lora:pussyV2:1.5>');
  });

  it('大小写不同也算同名', () => {
    expect(
      buildLoraPromptTags([
        { name: 'PussyV2', weight: 0.5 },
        { name: 'pussyv2', weight: 2 },
      ]),
    ).toBe('<lora:pussyv2:2>');
  });
});

describe('[2026-10-23] buildLoraPromptTags：非法输入', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { warnSpy.mockRestore(); });

  it('名字含冒号会破坏标签语法 → 跳过并告警', () => {
    expect(buildLoraPromptTags([{ name: 'a:b', weight: 1 }])).toBe('');
    expect(warnSpy).toHaveBeenCalled();
  });

  it('名字含尖括号 → 跳过（防止注入额外标签）', () => {
    expect(buildLoraPromptTags([{ name: 'x><lora:evil', weight: 1 }])).toBe('');
    expect(warnSpy).toHaveBeenCalled();
  });

  it('空名字跳过', () => {
    expect(buildLoraPromptTags([{ name: '   ', weight: 1 }])).toBe('');
  });

  it('混入非法项时，合法项仍然保留', () => {
    expect(
      buildLoraPromptTags([
        { name: 'ok', weight: 1 },
        { name: 'bad:name', weight: 1 },
      ]),
    ).toBe('<lora:ok:1>');
  });
});

describe('[2026-10-23] normalizeLoraWeight', () => {
  it('非有限值回落 1', () => {
    expect(normalizeLoraWeight(undefined)).toBe(1);
    expect(normalizeLoraWeight(NaN)).toBe(1);
    expect(normalizeLoraWeight(Infinity)).toBe(1);
  });

  it('越界钳制到 ±4', () => {
    expect(normalizeLoraWeight(99)).toBe(LORA_WEIGHT_MAX);
    expect(normalizeLoraWeight(-99)).toBe(LORA_WEIGHT_MIN);
  });

  it('保留 3 位小数，消除浮点噪声', () => {
    expect(normalizeLoraWeight(0.1 + 0.2)).toBe(0.3);
    expect(normalizeLoraWeight(0.12345)).toBe(0.123);
  });

  it('负数权重保留（Forge 支持反向 LoRA）', () => {
    expect(normalizeLoraWeight(-0.75)).toBe(-0.75);
  });
});

describe('[2026-10-23] validateLoraName', () => {
  it('合法名字返回 null', () => {
    expect(validateLoraName('pussyV2')).toBeNull();
    // 子目录名（Forge 支持 models/Lora/子目录/xxx）应允许
    expect(validateLoraName('身体、状态/Perfect_Pussy')).toBeNull();
  });

  it('空 / 含分隔符 / 含换行 返回原因', () => {
    expect(validateLoraName('')).toBeTruthy();
    expect(validateLoraName('a:b')).toBeTruthy();
    expect(validateLoraName('a<b')).toBeTruthy();
    expect(validateLoraName('a\nb')).toBeTruthy();
  });
});

describe('[2026-10-23] prependLoraTags', () => {
  it('有 LoRA 时前置到提示词，并保留一个空格', () => {
    expect(prependLoraTags('一个角色立绘', [{ name: 'pussyV2', weight: 1 }]))
      .toBe('<lora:pussyV2:1> 一个角色立绘');
  });

  it('无 LoRA 时原样返回（不产生多余空格）', () => {
    expect(prependLoraTags('一个角色立绘', [])).toBe('一个角色立绘');
    expect(prependLoraTags('一个角色立绘', undefined)).toBe('一个角色立绘');
  });

  it('自然语言提示词不会被改写', () => {
    const nl = '一张角色立绘，画中的角色全身入镜。';
    expect(prependLoraTags(nl, [{ name: 'x', weight: 1 }])).toBe(`<lora:x:1> ${nl}`);
  });
});
