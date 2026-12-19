/**
 * 同模型定向修复策略。
 *
 * [2026-12-18] Spec: design-multi-model-orchestration-and-rp-prompt-audit / Task 5.2
 *
 * 仅在「确定性校验判定 violation」且「开启自动修复」时触发；始终调用当前同一模型
 * （桌面端当前 ChatEngine / LAN aiService），最多 1 次；超时、失败或取消时
 * fail-open 交付原回复，不重复回写状态/记忆。
 */
import type {
  ModelProfile,
  NormalizedAdaptationSettings,
  RepairRequest,
  TaskKind,
  ValidationReport,
} from './types';
import { normalizeAdaptationSettings } from './matchProfile';

const REPAIRABLE_TASKS: TaskKind[] = ['dialogue_reply', 'self_drive'];

export function shouldRepair(
  report: ValidationReport | null | undefined,
  settings?: Partial<NormalizedAdaptationSettings> | null,
  taskKind: TaskKind = 'dialogue_reply'
): boolean {
  const normalized = normalizeAdaptationSettings(settings as any);
  if (!normalized.enabled || !normalized.autoRepair) return false;
  if (!REPAIRABLE_TASKS.includes(taskKind)) return false;
  if (!report || report.severity !== 'violation') return false;
  return report.issues.some((i) => i.severity === 'violation');
}

const FAMILY_REPAIR_NOTES: Record<string, string> = {
  gamma:
    '模型特性注意：去掉讨好、附和、道歉式顺从与任何出戏/元叙述表述；保持 Gamma 的文笔与指令遵循优势，拒绝也用角色口吻表达。',
  deepseek:
    '模型特性注意：把抽象总结、套话与 AI 味高频修辞改写为具体动作、感官细节与潜台词，保持原有剧情逻辑与推进质量。',
  qwen:
    '模型特性注意：去掉说教、训斥、命令式反驳与拒答话术，严格遵循权威层级与输出契约，保持角色自己的口吻表达分歧。',
  generic: '',
};

/**
 * 构建同模型定向修复请求（system + messages）。
 */
export function buildRepairRequest(
  originalText: string,
  report: ValidationReport,
  profile: ModelProfile | null | undefined,
  meta: { charName?: string; userName?: string; taskKind?: TaskKind }
): RepairRequest {
  const charName = (meta.charName || '').trim() || '角色';
  const userName = (meta.userName || '').trim() || '用户';
  const issues = (report?.issues || []).filter((i) => i.severity === 'violation');
  const issueLines = issues.map((i, idx) => `${idx + 1}. [${i.code}] ${i.detail}${i.quote ? `（命中："${i.quote}"）` : ''}`).join('\n');
  const familyNote = FAMILY_REPAIR_NOTES[profile?.family || 'generic'] || '';
  const repairNote = String(profile?.dialect?.repairNote || '').trim();

  const systemPrompt = [
    '【定向修复任务】',
    `你是 ${charName}，刚刚完成了一条角色扮演回复，但其中存在需要修复的确定性违规问题。请只针对下列问题做最小必要修改，输出修复后的完整回复。`,
    familyNote,
    repairNote,
    '',
    '【必须修复的问题】',
    issueLines || '1. 修正违规内容',
    '',
    '【硬性要求】',
    '1. 只输出修复后的完整回复本身：不要解释、不要道歉、不要加任何前缀或标记；',
    '2. 完整保留原回复中所有系统协议标签及其内容：<memoryEdit>...</memoryEdit>、<<<STATE_UPDATE>>>...<<<END_STATE_UPDATE>>>、<<<EXPRESSION>>>...<<<END_EXPRESSION>>>、<<<SUGGESTED_OPTIONS>>>...<<<END_OPTIONS>>>；',
    '3. 不得改动剧情走向与已发生事实；不得替用户（' + userName + '）发言或行动；',
    '4. 保持角色第一人称/视角与格式：台词用英文双引号包裹，动作神态用星号包裹；',
    '5. 与角色设定、状态及风格护栏保持一致，修复后不要引入新的违规。',
  ].filter(Boolean).join('\n');

  return {
    systemPrompt,
    messages: [
      { role: 'user', content: `【待修复的原回复】\n${String(originalText || '')}` },
    ],
  };
}

export function getRepairTimeoutMs(settings?: Partial<NormalizedAdaptationSettings> | null): number {
  return normalizeAdaptationSettings(settings as any).repairTimeoutMs;
}
