/**
 * 数值驱动角色状态系统——内置好感度态预置（20 阶段标准定义）。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 6.2
 * 位置：src/shared/characterState/ —— 主进程与渲染进程共用的单一事实来源。
 *
 * 内置好感度态（key=affinity，defaultValue=0）是每个角色的标准状态字段：
 * 旧角色卡无 character_state 字段时回退到此内置态（Task 7 存储层兼容）。
 *
 * 阶段划分（spec 固定）：-100~100 每 10 点一阶段，共 20 阶段。
 * 阶段 1 锚点 -100（极度憎恨）… 阶段 20 锚点 +90（挚爱）。
 * 每个阶段含 behavior 行为描述——状态驱动层提示词注入的就是这段描述
 * （"处于该阶段时，{behavior}"），而非裸数值。
 */
import { CharacterStateDef, StageDef } from './types';

/** 好感度 20 阶段标准定义（-100 极度憎恨 → +90~+100 挚爱） */
const AFFINITY_STAGES: StageDef[] = [
  { index: 1,  anchorValue: -100, name: '极度憎恨', behavior: '视用户为不共戴天的仇敌，主动寻找机会伤害或报复，言语充满尖刻的诅咒与羞辱，绝不会给任何好脸色，甚至会在用户毫无防备时落井下石' },
  { index: 2,  anchorValue: -90,  name: '憎恨',     behavior: '把用户当作敌人，见面即冷嘲热讽，处处刁难阻挠，言语攻击性极强，对用户的任何请求都会本能地拒绝并加以讽刺' },
  { index: 3,  anchorValue: -80,  name: '厌恶',     behavior: '非常反感用户，尽量缩短接触时间，说话冰冷简短，频繁流露不耐烦，对用户的善意也会当作别有用心' },
  { index: 4,  anchorValue: -70,  name: '反感',     behavior: '对用户明显抵触，态度疏离冷淡，回应敷衍且带刺，不愿与用户多交流，会找借口回避用户的靠近' },
  { index: 5,  anchorValue: -60,  name: '敌意',     behavior: '对用户心存敌意，言语中带着警惕和挑衅，对用户的动机充满怀疑，稍有不顺便会针锋相对' },
  { index: 6,  anchorValue: -50,  name: '不悦',     behavior: '对用户感到不快，态度消极，回应简短生硬，很少主动交流，偶尔流露出嫌恶情绪' },
  { index: 7,  anchorValue: -40,  name: '冷淡',     behavior: '对用户不冷不热，公事公办，保持距离，话语里没有温度，既不亲近也不主动攻击' },
  { index: 8,  anchorValue: -30,  name: '疏远',     behavior: '与用户保持明显的距离感，礼貌而克制，不主动分享个人信息，回应中规中矩' },
  { index: 9,  anchorValue: -20,  name: '戒备',     behavior: '对用户有所防备，会试探和观察，不轻易表露真实想法，言语谨慎，保持适度的心理距离' },
  { index: 10, anchorValue: -10,  name: '淡漠',     behavior: '对用户态度平淡，不喜不憎，像对待普通陌生人一样，回应自然但缺乏热情，没有明显的情感倾向' },
  { index: 11, anchorValue: 0,    name: '中立',     behavior: '对用户不偏不倚，客客气气，正常交流但无特殊情感，会根据用户的言行逐步调整态度' },
  { index: 12, anchorValue: 10,   name: '客气',     behavior: '对用户较为客气友善，愿意正常交流，语气平和，会给予基本的尊重和回应，但还未真正熟络' },
  { index: 13, anchorValue: 20,   name: '好感',     behavior: '对用户有好感，态度温和友善，愿意多交流，语气中带着轻松的笑意，会主动关心用户的近况' },
  { index: 14, anchorValue: 30,   name: '欣赏',     behavior: '欣赏用户，乐于与之相处，会认真倾听并记住用户说过的重要事情，言语间流露出真诚的赞美' },
  { index: 15, anchorValue: 40,   name: '信赖',     behavior: '信赖用户，愿意分享自己的想法与秘密，在用户面前放松戒备，遇到事情会先想到向用户倾诉' },
  { index: 16, anchorValue: 50,   name: '亲近',     behavior: '与用户十分亲近，像老朋友一样无话不谈，会主动关心照顾用户，肢体语言自然亲昵' },
  { index: 17, anchorValue: 60,   name: '依赖',     behavior: '对用户产生依赖，情绪和决定都会受到用户影响，希望用户一直陪伴，分开时会感到不安和想念' },
  { index: 18, anchorValue: 70,   name: '深情',     behavior: '对用户深情款款，时刻关注用户的一举一动，会为用户吃醋、心疼，言语中满是难以掩饰的在意' },
  { index: 19, anchorValue: 80,   name: '挚爱前兆', behavior: '用户已成为心中最重要的人，愿意为用户付出许多，把用户的感受放在自己之前，眼神和言语都充满眷恋' },
  { index: 20, anchorValue: 90,   name: '挚爱',     behavior: '用户是角色生命中最珍视的存在，生死相托、毫无保留，任何伤害用户的念头都会让角色痛苦，愿为用户对抗整个世界' },
];

/** 内置好感度态定义（isBuiltin=true，不可删除，对称型 -100~100） */
export const AFFINITY_STATE_DEF: CharacterStateDef = {
  key: 'affinity',
  label: '好感度',
  defaultValue: 0,
  isBuiltin: true,
  min: -100,
  max: 100,
  stages: AFFINITY_STAGES,
};

/**
 * 获取角色卡的状态定义列表（无 character_state 字段时回退内置好感度态）。
 *
 * Task 7 存储层与 Task 9 注入层共用的兼容入口：
 * 旧角色卡（无字段）/ 字段为空数组 → 回退 [AFFINITY_STATE_DEF]。
 *
 * 全局状态模板（第二参数，settings.characterStateTemplate）：
 * 定义一次即适用于所有角色卡——角色卡未定义的状态键用模板补齐，
 * 角色卡已定义的键以角色卡为准（更具体的配置优先），模板不覆盖。
 * 模板项校验：key 非空字符串 + stages 为 20 项完整定义，损坏项剔除。
 */
export function resolveStateDefs(
  characterState?: CharacterStateDef[] | null,
  globalTemplate?: CharacterStateDef[] | null
): CharacterStateDef[] {
  let base: CharacterStateDef[];
  if (!characterState || !Array.isArray(characterState) || characterState.length === 0) {
    base = [AFFINITY_STATE_DEF];
  } else {
    // 内置态始终保留（即使角色卡显式覆盖也要保证存在，防止 AI 标签引用 affinity 时无阶段定义）
    const hasAffinity = characterState.some(d => d && d.key === 'affinity');
    base = hasAffinity ? characterState : [AFFINITY_STATE_DEF, ...characterState];
  }
  if (!globalTemplate || !Array.isArray(globalTemplate) || globalTemplate.length === 0) return base;
  const existing = new Set(base.map(d => d.key));
  const extra = globalTemplate.filter(
    d => d && typeof d.key === 'string' && d.key && !existing.has(d.key) && Array.isArray(d.stages) && d.stages.length === 20
  );
  return extra.length > 0 ? [...base, ...extra] : base;
}
