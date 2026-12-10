/**
 * [2026-10-24] Qwen-Image 2.1 图片生成：**角色个性 / 气质线索**提取（纯函数，无依赖）。
 *
 * 由 `qwenExpressionDemeanor.ts` 泛化而来（原名只服务表情图，实际用户要求「任何角色卡、
 * 任何图片类型都应自动带上这个角色的个性」）。
 *
 * ============ 为什么需要这个模块（用户报障） ============
 *
 * 1. **提示词从来没有携带角色性格**：`buildQwenAssetPrompt` 只接收角色名、特征标签与情绪 key，
 *    性格字段根本不在数据流里（`AssetGenerateModal` 也没有对应 props），
 *    所以模型没有任何途径知道角色是「慵懒、总是半闭着眼」的 —— 生成结果像「随便一个人」。
 * 2. **参考图无法传递神态**：角色卡是全身图，眼睛只占几十像素，缩到 1024² 后基本不可见。
 * 3. **不能只对某一个角色写死**：初版关键词是照着 Lynne 的角色卡挑的（半闭/懒/慵），
 *    换一张角色卡（如「傲娇、毒舌、元气」）就完全抽不到东西。本版按「通用角色卡写法」重排：
 *    显式字段行 > 通用个性关键词 > 干净的性格原文兜底。
 *
 * ============ 提取规则（三遍，按优先级） ============
 *
 *  1. **显式字段行**：「性格：/个性：/人设：/设定：/气质：」整行 —— 作者对个性的直接定义，
 *     即使不含任何关键词也优先采用；刻意**不含「外观：」**（长相交给参考图，别在气质里复述）。
 *  2. **通用个性关键词**：覆盖常见的中文角色卡形容词（傲娇/毒舌/元气/高冷/腹黑/害羞/认真…），
 *     只取命中片段，避免把身世、剧情、癖好带进提示词。
 *  3. **兜底**：前三遍都没抽到、且 `personality` 原文不是爱好/身世、长度 ≤60 字时，直接用它
 *     （SillyTavern 角色卡的 personality 字段本来就等价于「性格」）。
 *
 * 候选按「段」切分只为**去重**，不做任何内容过滤。
 *
 * [2026-10-24] 用户要求**不过滤成人词**：本地 Forge 不经过服务端内容审查，角色卡写什么就带什么，
 * 由角色设定本身决定画面取向。原先的「段级成人词过滤」已移除。
 *
 * 该模块**只产出文本**，不关心模式；「注入到哪一段、用哪种措辞」由
 * `buildQwenAssetPrompt` 负责（见 qwenPromptBuilder.ts 第 9 段）。
 */

/** 气质线索的最大长度（字符）。超过则截断，避免末尾长句稀释情绪与构图指令。 */
export const PERSONA_MAX_CHARS = 90;

/**
 * 最多选几条候选（1 条显式性格行 + 2 条神态/关键词句）。
 *
 * [2026-10-24] 从 2 提到 3：只给 2 条时，来自 personality 的弱线索会先把名额占满，
 * 描述里真正有画面价值的「总是半闭着眼睛」反而被挤掉（Lynne 真实卡实测）。
 * 总长仍由 PERSONA_MAX_CHARS 兜底，不会让末尾句无限膨胀。
 */
const MAX_CANDIDATES = 3;

/** 兜底 pass：`personality` 原文的最大长度（超过说明它是一段设定文，不适合整段入提示词）。 */
const MAX_PERSONALITY_FALLBACK_CHARS = 60;

/**
 * 通用个性 / 神态关键词：只有**看得见或能直接指导表演**的词才进入气质线索。
 *
 * 刻意不收单字「眼」：角色卡里「翠绿色大眼睛」这类外貌句也含「眼」，
 * 但那是长相描述，复述它会与参考图抢外观定义权。
 *
 * [2026-10-24] 从 17 个扩充到 70+：初版只覆盖 Lynne 那类「慵懒系」写法，
 * 换角色卡（傲娇/毒舌/元气/冷静…）就抽不到任何线索。
 */
const PERSONA_KEYWORDS: readonly string[] = [
  // 神态 / 表情（看得见的）
  '半闭', '没睡醒', '睡眼', '眯', '神情', '神态', '表情', '眼神', '目光', '神采', '面容',
  '面瘫', '无表情', '三无', '笑', '挑眉', '皱眉', '垂眼',
  // 气质 / 性格（常见角色卡形容词）
  '懒', '慵', '慢吞吞', '慢性子', '嗜睡', '冷淡', '冷漠', '高冷', '温柔', '傲慢', '羞涩', '害羞', '腼腆',
  '开朗', '活泼', '元气', '热情', '毒舌', '傲娇', '腹黑', '病娇', '天然', '呆萌', '迷糊',
  '认真', '严肃', '冷静', '暴躁', '急躁', '急性子', '耐心', '优雅', '粗鲁', '豪爽', '狡黠',
  '顽皮', '天真', '幼稚', '成熟', '强势', '胆小', '懦弱', '阴郁', '忧郁', '乐观', '悲观',
  '话痨', '沉默', '寡言', '内向', '外向', '撒娇', '粘人', '独立', '洁癖', '贪吃', '淡定', '从容',
  '大大咧咧', '随性', '任性', '固执', '爱管闲事', '操劳',
  // [2026-10-24] 第二轮补漏：用真实角色卡（Judy Hopps / Ceroba）核对时发现
  // 「乐观、独立、善良、热心、冲动、清冷、坚韧、务实、犀利」这些高频形容词缺失，
  // 导致英文原作卡与表格型角色卡抽不到任何线索。
  '善良', '热心', '冲动', '自信', '机智', '勇敢', '果断', '坚韧', '稳重', '沉稳', '精明',
  '清冷', '务实', '犀利', '贤妻良母', '长姐如母', '重情', '护短', '怕生', '易怒', '情绪化',
];

/**
 * 兜底 pass 的排除词：偏好 / 爱好 / 身世类短语**不是气质**。
 *
 * 兜底会把 `personality` 原文整段当成个性，但角色卡的该字段也常被用来写爱好
 * （「喜欢做饭和打扫」）。若不加排除，提示词里会出现「整体气质始终是喜欢做饭和打扫」
 * 这种既不通顺、又可能把锅碗瓢盆带进画面的句子。
 */
const NON_PERSONA_PATTERN =
  /喜欢|讨厌|爱好|擅长|住在|来自|职业|工作|年龄|岁数|收集|向往|爱吃|爱喝|梦想|目标/;

/**
 * 显式「性格」字段前缀（第一遍提取用）。
 *
 * 刻意**不含「外观：」**：外观行是长相描述（翠绿色大眼睛…），
 * 整行收进气质线索会与参考图抢外观定义权；它只应在第二遍按关键词取片段。
 */
const PERSONALITY_LABEL_PATTERN =
  /^\s*(性格特点|性格特征|性格|个性特点|个性|神态|人设|设定|气质)\s*[：:]\s*/;

/** 第二遍剥标签用：在性格标签之外，额外剥掉外观类标签 */
const STRIP_LABEL_PATTERN =
  /^\s*(性格特点|性格特征|性格|个性特点|个性|神态|气质|外观|外貌|外表|人设|设定)\s*[：:]\s*/;

/** 去掉括号补充（「总是半闭着眼（其实很精神）」→「总是半闭着眼」）。 */
function stripParenthetical(text: string): string {
  return text.replace(/[（(][^）)]*[）)]/g, '').trim();
}

/** 按中文/英文句末标点与换行切句 */
function splitSentences(text: string): string[] {
  return (text || '')
    .split(/[。！？!?；;\n\r]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 按中文顿号/逗号切段（用于段级去重） */
function splitSegments(sentence: string): string[] {
  return sentence
    .split(/[，,、]+/)
    .map((s) => stripParenthetical(s).trim())
    .filter(Boolean);
}

/**
 * 从角色卡的「性格」与「描述」中提取气质线索短语。
 *
 * 优先级：显式「性格：」行 > 通用个性关键词句 > 干净的 personality 原文兜底。
 * 三遍都跨字段合并排序（先全量扫显式字段，再全量扫关键词），最后去重连接、超 90 字截断。
 *
 * @param personality 角色性格（CharacterInfo.personality）
 * @param description 角色描述（角色卡 description / 角色卡正文）
 * @returns 可直接进提示词的短语；无可用数据返回空串
 */
export function extractPersonaCues(
  personality?: string,
  description?: string,
): string {
  const picked: string[] = [];
  const seen = new Set<string>();

  const push = (phrase: string) => {
    const text = phrase.trim();
    if (!text || picked.length >= MAX_CANDIDATES) return;
    const key = text.toLowerCase();
    if (seen.has(key)) return;
    // 已被前面的候选覆盖（如「性格：」行已含「懒散」，第二遍又抽到「懒散」）→ 跳过，
    // 把名额留给真正的新信息（「总是半闭着眼睛」）。
    if (picked.some((p) => p.includes(text))) return;
    seen.add(key);
    picked.push(text);
  };

  // 三遍提取**跨字段统一排序**（而不是「先跑完 personality 再跑 description」）：
  // 先跑 personality 会让它的弱关键词句抢走名额，把 description 里更关键的显式性格行挤掉。
  const sources = [(personality || '').trim(), (description || '').trim()].filter(Boolean);

  // 1) 显式性格字段：即便不含关键词也优先（作者对个性的直接定义）
  for (const raw of sources) {
    for (const line of raw.split(/[\n\r]+/)) {
      if (!PERSONALITY_LABEL_PATTERN.test(line)) continue;
      const content = stripParenthetical(line.replace(PERSONALITY_LABEL_PATTERN, ''));
      for (const sentence of splitSentences(content)) {
        const segs = splitSegments(sentence);
        if (segs.length > 0) push(segs.join('，'));
      }
    }
  }

  // 2) 通用个性关键词：只保留命中的片段（丢长相句、身世与剧情）
  for (const raw of sources) {
    for (const sentence of splitSentences(raw)) {
      const stripped = sentence.replace(STRIP_LABEL_PATTERN, '');
      const hits = splitSegments(stripped).filter(
        (seg) =>
          // [2026-10-24] 段级去重：该片段已出现在前面候选里（如显式性格行已写过「懒散」）
          // 就不再重复收录，把候选名额留给真正的新信息（「总是半闭着眼睛」）。
          !picked.some((p) => p.includes(seg))
          && PERSONA_KEYWORDS.some((kw) => seg.includes(kw)),
      );
      if (hits.length > 0) push(hits.join('，'));
    }
  }

  // 3) 兜底：personality 字段本身就是「性格」，短且干净时直接采用
  if (picked.length === 0) {
    const raw = stripParenthetical(personality || '').trim();
    if (
      raw
      && raw.length <= MAX_PERSONALITY_FALLBACK_CHARS
      && !NON_PERSONA_PATTERN.test(raw)
    ) {
      push(raw);
    }
  }

  if (picked.length === 0) return '';

  let joined = picked.join('，');
  if (joined.length > PERSONA_MAX_CHARS) {
    joined = `${joined.slice(0, PERSONA_MAX_CHARS - 1)}…`;
  }
  return joined;
}
