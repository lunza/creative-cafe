/**
 * [2026-10-23] 表情景别回归守护（用户实测 bug 的端到端形态断言）。
 *
 * 用户实测问题：生成「钦佩」表情，结果不是面部特写，而是照抄角色卡的**全身坐姿照**，
 * 且画面模糊。直接使用默认提示词、未做任何修改。
 *
 * 复现出的原始提示词（修复前）：
 *   「一张带有角色互动的场景插画…角色的外貌特征包括：兽人形态、anthro、female、
 *     golden hair、tall、athletic以及绿色的眼睛。角色的带着仰慕的神情…构图完整，
 *     人物清晰可见，画面有明确的场景氛围。」
 *   → 6 个景别关键词全部缺失，模型只能延续参考图的全身坐姿构图；
 *     全身主体塞进 1024×1024、面部占比过小 → 表现为「模糊」。
 *
 * 根因（对比 SDXL）：SDXL 侧有显式标签 `portrait, looking_at_viewer`
 * （见 AssetGenerateModal.getCameraDefaultForMode 的 single-expression 分支），
 * 而 Qwen 侧表情生成借用了 `general` 场景，其 framing 不含任何景别约束 ——
 * 自然语言路径把「景别」这个语义整个丢掉了。
 *
 * 修复在 `qwenPromptBuilder.ts`：新增 `expression` 场景 + 扩充中文词典
 * + 同义组去重 + 情绪句语病修复。细粒度断言见 `qwenPromptBuilder.test.ts`，
 * 本文件保留一条端到端形态断言，直接对照「修复前会出现的坏形态」防回归。
 */
import { describe, it, expect } from 'vitest';
import { buildQwenAssetPrompt } from '../qwenPromptBuilder';

describe('[2026-10-23] 表情景别回归守护（用户实测 bug）', () => {
  const traits = [
    { text: 'furry' }, { text: 'anthro' }, { text: 'female' }, { text: 'golden_hair' },
    { text: 'tall' }, { text: 'athletic' }, { text: 'green_eyes' },
  ];

  it('钦佩表情：必须是头肩/胸像景别、含中文外貌、无标签泄漏、无语病', () => {
    const p = buildQwenAssetPrompt('expression', {
      characterName: 'Lynne',
      traits,
      emotionKey: 'admiration',
      includeEmotion: true,
    });

    // 1) 景别：必须有明确的范围约束（修复前一个都没有）
    // [2026-10-23] 由「上半身」收窄为「头肩/胸像」：删除手部动作后，面部才是唯一重点
    // [2026-10-24] 不再写死「双手不要入镜」——上半身出现手臂/手是自然的，让模型自由发挥
    expect(p).toContain('头肩');
    expect(p).toContain('面部占据画面主要面积');
    expect(p).not.toContain('双手不要入镜');

    // 2) 显式排除沿用参考图的全身坐姿构图（放宽景别后这条更关键）
    expect(p).toContain('不要画成全身像');
    expect(p).toContain('不要照搬原图的构图');

    // 3) 外貌全部中文（修复前泄漏 anthro/female/golden hair/tall/athletic）
    for (const leaked of ['anthro', 'female', 'golden hair', 'golden_hair', 'athletic']) {
      expect(p).not.toContain(leaked);
    }
    expect(p).toContain('兽人');
    expect(p).toContain('金色的头发');

    // 4) 同义组不重复
    expect(p).not.toContain('拟人化的兽人');

    // 5) 语病
    expect(p).not.toContain('角色的带着');

    // 6) 不得复用 general 的「场景插画」语义
    expect(p).not.toContain('场景插画');
  });
});
