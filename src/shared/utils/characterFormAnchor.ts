/**
 * [2026-10-24] 角色**形态锚点 / 画风锚点**契约（纯函数，主进程 / 渲染进程共用）。
 *
 * ============ 为什么需要它（用户报障） ============
 * 角色卡「Milf dog」的立绘 / 素材生成结果是**人类面孔**，而角色卡与参考图是犬科兽人。
 * 排查结论（证据见 CHANGELOG v1.12.0）：
 *   Qwen 路径在「有参考图」时会把 basic / head / body 三类外观特征**整组丢弃**
 *   （`qwenPromptBuilder.groupQwenTraits` + `identityFromReference` 分支），
 *   提示词里于是**一个物种词都没有**，只剩一句「物种…以参考图为准」。
 *   而 Qwen-Image 2.1 的参考图条件强度有限（3000×4000 全身图缩到 1024 后，头部仅约 100px），
 *   furry 属于长尾类别 → 模型回落到人类面部先验，出现「人身 + 人脸」。
 *
 * 画风同理：`STYLE_FROM_REFERENCE_STATE` 是**写死的通用句式**（勾线粗细 / 平涂厚涂 / 阴影高光…），
 * 与参考图真实的画法无关。用户要求：「画风也要动态提取…按照参考图的实际内容进行编写」。
 *
 * 修复方向不能是写死「犬科」「赛璐璐」这类词表（换角色卡 / 换画风就失效），而是**运行时动态分析**：
 * 让视觉模型读取参考图与角色卡内容，产出
 *   ① 形态锚点：物种、面部结构、耳 / 吻、毛发 / 鳞片、尾巴…（只描述**结构**，不描述颜色 / 服装）
 *   ② 画风锚点：实际勾线方式、上色技法、阴影与高光处理、眼睛与头发的画法、色彩倾向…
 * 本模块只负责「结果解析 + 文案生成」，调用与缓存见
 * `main/services/characterFormAnchorService.ts`。
 *
 * 设计约束：
 *  - 形态锚点**只描述结构形态**，颜色 / 发型 / 服装交给参考图，避免「文字与参考图互相打架」重演；
 *  - 画风锚点只描述**画法**，不描述角色外观；
 *  - 人类角色（nonHuman=false）不产出形态句，行为与改造前完全一致；
 *  - 拿不到画风分析时由调用方回退到 `STYLE_FROM_REFERENCE_STATE`（不阻断出图）；
 *  - 全部为纯函数，便于单测（仓库无 React 测试库）。
 */

/** AI 动态分析出的角色形态 */
export interface CharacterFormAnchor {
  /** 是否非人类形态（兽人 / 半兽人 / 拟人动物 / 异形 / 机械等） */
  nonHuman: boolean;
  /** 物种 / 形态名称（由 AI 从角色卡内容动态得出，如「犬科兽人」），可为空串 */
  species: string;
  /** 结构锚点（面部结构、耳 / 角 / 吻部、毛发 / 鳞片、尾巴、爪等），2~8 条短句 */
  anchors: string[];
}

/**
 * [2026-10-24] AI 动态分析出的**画风**（从参考图的实际画法得出，而非写死的通用句式）。
 *
 * 每个字段都是一句可直接嵌进提示词的中文描述，例如：
 *  `linework: '线条较粗、深棕近黑，轮廓线闭合且略带手绘抖动'`、
 *  `coloring: '赛璐璐平涂，色块硬边、无渐变过渡'`。
 */
export interface CharacterStyleAnchor {
  /** 画风类别概括（如「日系赛璐璐动漫插画」「厚涂半写实」「水彩轻涂」），≤40 字 */
  styleName: string;
  /** 勾线方式（有无清晰线稿、线条粗细、线色、是否闭合 / 抖动）≤80 字 */
  linework: string;
  /** 上色技法（平涂 / 赛璐璐 / 厚涂 / 水彩 / 半厚涂）与色块过渡方式 ≤80 字 */
  coloring: string;
  /** 阴影与高光处理（硬边 / 柔边、阴影层数、有无光泽高光 / 环境反光）≤80 字 */
  shading: string;
  /** 眼睛与头发的画法（高光形状、睫毛处理、发丝分组方式）≤80 字 */
  eyesAndHair: string;
  /** 色彩倾向与饱和度（整体色调、明度对比、饱和度高低）≤80 字 */
  palette: string;
  /**
   * [2026-10-24] 背景处理（背景明度 / 色调、是否虚化、有无环境光或光斑）≤80 字。
   * 追加原因：用户实测生成图的背景明度与参考图相反（参考图偏暗，生成图偏亮），
   * 而原提示词只写「纯净的单色」不给颜色 / 明度 → 模型自由选择，整张图的观感就不属于同一部作品。
   */
  background?: string;
  /** 其它可辨识的画风特征（笔触纹理、网点、纸张质感等），可为空 */
  other?: string;
}

/** 单条形态锚点最大长度（字符），超出截断，避免稀释提示词里的构图与画风指令 */
const MAX_ANCHOR_CHARS = 40;
/** 形态锚点条数上限 */
const MAX_ANCHOR_COUNT = 8;
/** 单条画风描述最大长度（字符） */
const MAX_STYLE_FIELD_CHARS = 80;

/** 把 AI 返回内容剥成可 JSON.parse 的片段（去 code fence、取首 { 到末 }）。 */
function extractJsonObject(content: string): Record<string, unknown> | null {
  if (!content) return null;
  const text = content.replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * 解析 AI 返回的形态分析。
 *
 * 入参既可以是**整段分析结果**（`{"form":{…},"style":{…}}`），
 * 也可以是**只有形态的 JSON**（`{"nonHuman":…}`，向后兼容）。
 *
 * 容错：代码块包裹、前后噪声、`nonHuman` 为字符串 "true"/"false"。
 * 拒绝：无法解析、`nonHuman` 缺失、非人类却没给出任何 species / anchors（等于没分析出东西）。
 */
export function parseFormAnchor(content: string): CharacterFormAnchor | null {
  const parsed = extractJsonObject(content);
  if (!parsed) return null;

  const nested = parsed.form;
  const raw = (nested && typeof nested === 'object' ? nested : parsed) as Record<string, unknown>;

  let nonHuman: boolean;
  if (typeof raw.nonHuman === 'boolean') {
    nonHuman = raw.nonHuman;
  } else if (typeof raw.nonHuman === 'string') {
    nonHuman = raw.nonHuman.trim().toLowerCase() === 'true';
  } else {
    return null;
  }

  const species = typeof raw.species === 'string' ? raw.species.trim().slice(0, 40) : '';

  const anchors: string[] = [];
  const rawAnchors = Array.isArray(raw.anchors) ? raw.anchors : [];
  for (const item of rawAnchors) {
    if (typeof item !== 'string') continue;
    const value = item.trim();
    if (!value) continue;
    if (anchors.includes(value)) continue;
    anchors.push(value.length > MAX_ANCHOR_CHARS ? `${value.slice(0, MAX_ANCHOR_CHARS)}…` : value);
    if (anchors.length >= MAX_ANCHOR_COUNT) break;
  }

  // 非人类却什么都没抽出来 → 视为无效结果（否则注入的是空话）
  if (nonHuman && !species && anchors.length === 0) return null;

  return { nonHuman, species, anchors };
}

/**
 * [2026-10-24] 解析 AI 返回的画风分析（`{"style":{…}}`）。
 *
 * 拒绝条件：没有 `style` 对象、或没有任何一个有效描述字段。
 * 只要有两项以上有效字段即接受 —— 画风本来就是多维度描述，
 * 缺一两项（例如线条不明显）不该导致整条结果作废。
 */
export function parseStyleAnchor(content: string): CharacterStyleAnchor | null {
  const parsed = extractJsonObject(content);
  if (!parsed) return null;

  const raw = parsed.style;
  if (!raw || typeof raw !== 'object') return null;

  const read = (key: keyof CharacterStyleAnchor): string => {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value !== 'string') return '';
    const text = value.trim();
    if (!text) return '';
    return text.length > MAX_STYLE_FIELD_CHARS ? `${text.slice(0, MAX_STYLE_FIELD_CHARS)}…` : text;
  };

  const style: CharacterStyleAnchor = {
    styleName: read('styleName'),
    linework: read('linework'),
    coloring: read('coloring'),
    shading: read('shading'),
    eyesAndHair: read('eyesAndHair'),
    palette: read('palette'),
    background: read('background'),
    other: read('other'),
  };

  const fields = [
    style.styleName, style.linework, style.coloring,
    style.shading, style.eyesAndHair, style.palette,
    style.background || '', style.other || '',
  ].filter(Boolean);

  // 至少两项有效描述才算分析成功（只有画风名没有细节 = 等于没分析）
  if (fields.length < 2) return null;
  return style;
}

/**
 * 把形态锚点转成提示词里的一段话。
 *
 * 返回空串表示「不注入」：人类角色（nonHuman=false）与无内容的情况都走这条路径，
 * 保证人类角色的生成行为与改造前一致。
 *
 * [2026-10-24] 措辞刻意只锁「形态 / 结构 / 物种」，并明确把「配色与细节」交回参考图 ——
 * 这与 `IDENTITY_FROM_REFERENCE_STATE` 的既有结论（外观交给参考图）不冲突：
 * 只补上参考图在小尺度下传不动的**物种身份**这一项。
 */
export function buildFormAnchorClause(anchor: CharacterFormAnchor | null | undefined): string {
  if (!anchor || !anchor.nonHuman) return '';
  const parts = [...(anchor.species ? [anchor.species] : []), ...anchor.anchors];
  if (parts.length === 0) return '';

  const head = anchor.species
    ? `这个角色是${anchor.species}，不是普通人类`
    : '这个角色不是普通人类';
  const detail = anchor.anchors.length > 0 ? `：${anchor.anchors.join('、')}` : '';

  return `${head}${detail}。`
    + '生成时必须保持上述物种与身体结构，头部、耳朵、口鼻、皮肤或毛发、四肢都按该形态绘制，'
    + '不要画成人类的面孔、人类的耳朵或人类的皮肤；'
    + '具体的配色与细节仍严格以参考图片中的角色为准。';
}

/**
 * [2026-10-24] 把画风锚点转成提示词里的一段话（**按参考图实际内容编写**）。
 *
 * 与写死的 `STYLE_FROM_REFERENCE_STATE` 的区别：
 *  - 写死版罗列「勾线 / 平涂厚涂 / 阴影高光 / 眼睛头发 / 色彩」这些**维度名**，
 *    但不含任何来自参考图的实际画法，模型只能自行猜测；
 *  - 本函数输出的是分析得到的**具体画法**（如「赛璐璐平涂、色块硬边、无渐变」），
 *    模型有了可执行的具体约束。
 *
 * 句尾只保留一句**与具体画法无关**的一致性要求（不要改成另一种技法），
 * 不再堆叠「不要油亮高光 / 不要背景光斑」这类写死清单 —— 那些维度已由实际描述覆盖
 * （例如分析出「硬边阴影、无光泽高光」时，模型自然不会叠加油亮质感）。
 */
export function buildStyleClause(style: CharacterStyleAnchor | null | undefined): string {
  if (!style) return '';
  const segments: string[] = [];
  if (style.styleName) segments.push(`整体是${style.styleName}`);
  if (style.linework) segments.push(`勾线：${style.linework}`);
  if (style.coloring) segments.push(`上色：${style.coloring}`);
  if (style.shading) segments.push(`阴影与高光：${style.shading}`);
  if (style.eyesAndHair) segments.push(`眼睛与头发的画法：${style.eyesAndHair}`);
  if (style.palette) segments.push(`色彩倾向：${style.palette}`);
  if (style.background) segments.push(`背景处理：${style.background}`);
  if (style.other) segments.push(`其它：${style.other}`);

  if (segments.length < 2) return '';

  return '画面风格必须严格按参考图的实际画法复现：'
    + `${segments.join('；')}。`
    + '生成结果应当与参考图看起来出自同一位画师、同一部作品，'
    + '不要换成另一种上色技法或线稿风格，也不要为了「更精致」而改变画法。';
}

/**
 * [2026-10-24] 降级拼接：AI 融合失败时，把锚点句直接追加到原画面描述之后。
 *
 * 只用于「分析成功但融合请求失败」的兜底 —— 保持用户原始画面描述一字不动，
 * 仅在其后补充形态 / 画风约束。已包含的句子不重复追加（幂等）。
 */
export function mergeAnchorsIntoPrompt(
  basePrompt: string,
  formClause?: string,
  styleClause?: string,
): string {
  const base = (basePrompt || '').trim();
  const extras: string[] = [];
  const form = (formClause || '').trim();
  const style = (styleClause || '').trim();
  if (form && !base.includes(form)) extras.push(form);
  if (style && !base.includes(style)) extras.push(style);
  if (extras.length === 0) return base;
  return base ? `${base}\n${extras.join('\n')}` : extras.join('\n');
}
