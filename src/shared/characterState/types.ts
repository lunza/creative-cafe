/**
 * 数值驱动角色状态系统——类型定义（纯数据层，无运行时依赖）。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 6.1
 * 位置：src/shared/characterState/ —— 主进程（存储层 Task 7）与渲染进程
 * （UI 层 Task 8 / 注入层 Task 9）共用的单一事实来源。
 *
 * 设计参数（spec 固定）：
 * - 数值范围分两类，均以 20 档位驱动（每档 (max-min)/20 点）：
 *   - 对称型（默认，min=-100/max=100）：好感度/信任度等"从极差到极好"的双极态度。
 *     阶段公式 stage = clamp(floor((v+100)/10), 0, 19) + 1，阶段 1 锚点 -100（"极度憎恨"）… 阶段 20 锚点 +90（"挚爱"）。
 *   - 绝对型（min=0/max=200）：理智/健康等"只有高低、无正负"的单极量。
 *     阶段公式 stage = clamp(floor(v/10), 0, 19) + 1，阶段 1 锚点 0 … 阶段 20 锚点 190（值域到 200）。
 *   两类统一为通用公式 stage = clamp(floor((v-min)/width), 0, 19) + 1（width=(max-min)/20），
 *   由 CharacterStateDef 的 min/max 决定；缺失时回退对称型（向后兼容旧角色卡）。
 * - 状态以"阶段"驱动 AI 剧情表现：注入提示词的是当前阶段的行为描述，
 *   而非裸数值（AI 对"处于第 12 阶段（好感），行为：…"的遵循度远高于
 *   "好感度=15，你应稍有好感"这类数值指令）
 */

/** 单个态度转变阶段定义（20 档位内每档一段，锚点随 min/max 而定） */
export interface StageDef {
  /** 1-based 阶段序号（1 ~ 20） */
  index: number;
  /** 阶段锚点值（阶段下界）：anchor(i) = min + (i-1)*width。对称型阶段 1 = -100 … 阶段 20 = +90；绝对型阶段 1 = 0 … 阶段 20 = +190 */
  anchorValue: number;
  /** 阶段名称（如"憎恨"/"戒备"/"友善"/"挚爱"） */
  name: string;
  /** 处于该阶段时角色的行为描述（注入状态驱动层提示词的核心内容） */
  behavior: string;
}

/** 角色状态定义（角色卡 character_state 字段的标准属性结构） */
export interface CharacterStateDef {
  /** 状态键名（英文标识，如 affinity / trust / fear，AI 标签内引用此键） */
  key: string;
  /** 展示名称（如"好感度"/"信任度"，右侧面板与提示词中显示） */
  label: string;
  /** 角色卡默认初始值（取值须落在 [min, max] 内），AI 生成角色卡或用户自定义时配置 */
  defaultValue: number;
  /** 是否系统内置状态（内置好感度态不可删除，自定义态可删除） */
  isBuiltin: boolean;
  /** 20 阶段定义（必须恰好 20 项，index 1-20 连续） */
  stages: StageDef[];
  /**
   * 跨阶段阈值触发世界书（Task 12.2）：数值跨阶段时强制注入的世界书文件路径列表（无需关键词）。
   * 路径为世界书文件绝对路径（与 character.getWorldBookRelations 的 worldBookPath 同源）。
   */
  worldBookPaths?: string[];
  /**
   * 数值下界（可选）。缺省 -100（对称型）。绝对型状态（理智/健康等）为 0。
   * 与 max 共同决定 20 档位的锚点分布：anchor(i) = min + (i-1) * (max-min)/20。
   */
  min?: number;
  /**
   * 数值上界（可选）。缺省 100（对称型）。绝对型状态（理智/健康等）为 200。
   * min/max 缺失或非法时一律回退对称型 [-100, 100]（向后兼容旧角色卡）。
   */
  max?: number;
  /**
   * 阶段划分语义引导词（可选）。用户用自然语言告诉 AI 这个数值的真实语义——
   * 方向（升高/降低代表恶化还是好转）、基准点、双极分布等。
   * 例：理智值"200 是正常人理智基准，理智只会不断降低"（AI 据此把高阶段写成清醒、低阶段写成崩溃，
   * 而非机械地"数值越高越好"）；淫乱值"负数越高越纯洁，正数越高越淫乱"（AI 据此按双极分布划分）。
   * AI 生成/润色 20 阶段定义时注入此引导，让阶段名称与行为描述贴合数值真实语义。
   */
  stageHint?: string;
  /**
   * 行为描述目标字数下限（可选，AI 生成/润色阶段定义时生效，缺省 100）。
   * 提供 stageHint 语义引导时，行为描述字数按 [stageWordMin, stageWordMax] 生成，
   * 覆盖 BEHAVIOR_RULES 默认的 30-80 字（多部位/多维度描述需要更长篇幅）。
   */
  stageWordMin?: number;
  /** 行为描述目标字数上限（可选，缺省 250） */
  stageWordMax?: number;
  /**
   * [2026-12-07] 自然回落步长（可选）。
   * 本轮 AI 未提及该状态时，每轮向 decayTarget（缺省 defaultValue）回归的点数：
   * - 0 = 不回落；
   * - 缺省 = 自动判断（情欲/愤怒/恐惧/疲惫/压力/理智等瞬时类默认 3，好感/信任等关系类默认 0）。
   * 用于解决“角色状态只升不降、几轮就触顶”的问题。
   */
  decayStep?: number;
  /**
   * [2026-12-07] 自然回落目标值（可选），缺省为 defaultValue。
   * 例如情欲初始值 0 时回落到 0；如需回落到 20，可显式设置。
   */
  decayTarget?: number;
  /**
   * [2026-10-29] AI 定义该角色初始值时给出的理由。
   * 由「AI 定义角色初始值」写入（含首轮对话自动补全），状态配置面板在「阶段定义」
   * 按钮后展示这段理由（替代原世界书路径输入框）；用户手动修改初始值时清空。
   */
  initialValueReason?: string;
}

/** 运行时状态（per-chatId 持久化的当前数值快照） */
export interface RuntimeState {
  /** 对话会话标识（characterCardName || characterCardId，与消息存储 chatId 同源） */
  chatId: string;
  /** 各状态当前值：{ [stateKey]: value }，value ∈ [-100, 100] */
  values: Record<string, number>;
  /** 最后更新时间戳（ms） */
  updatedAt: number;
  /** 历史快照（Task 12 趋势折线数据源，近 20 轮） */
  history?: StateHistoryEntry[];
}

/** 单轮状态历史快照 */
export interface StateHistoryEntry {
  /** 轮次时间戳（ms） */
  timestamp: number;
  /** 该轮更新后的各状态值 */
  values: Record<string, number>;
}

/** AI 标签解析出的单键增量（尚未钳制） */
export interface StateUpdate {
  /** 状态键名 */
  key: string;
  /** 本轮变动量（可正可负，未经钳制的 AI 原始输出） */
  delta: number;
}

/** 标签解析结果 */
export interface StateTagParseResult {
  /** 解析出的增量列表（空数组 = 无变化或标签不存在） */
  deltas: StateUpdate[];
  /** 剥离标签后的干净内容（标签不存在时原样返回） */
  cleanedContent: string;
  /** 匹配到的容错模式名（诊断用，null = 未匹配任何模式） */
  matchedPattern: string | null;
}
