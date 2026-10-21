/**
 * 数值驱动角色状态——角色卡编辑弹窗「状态配置」区（Task 8.3 / 8.4）。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 8
 *
 * 功能：
 * - 各状态默认初始值编辑（InputNumber，-100~100）
 * - 自定义态添加（名称 + 初始值 + 20 阶段定义手写 / AI 生成）
 * - 内置好感度态不可删除，自定义态可删除
 * - 20 阶段定义编辑：Modal 内 20 行（阶段名 + 行为描述），支持 AI 一键生成（生成后可编辑）
 *
 * 数据流：value/onChange 受控模式，CharacterEditModal 在保存时把 value 写入角色卡
 * character_state 字段（character.setCharacterState）。
 */
import React, { useState, useCallback } from 'react';
import { Modal, Button, Input, InputNumber, Space, Tooltip, message, Tag, Checkbox, Radio, Segmented } from 'antd';
import { PlusOutlined, DeleteOutlined, RobotOutlined, EditOutlined, BulbOutlined, AimOutlined } from '@ant-design/icons';
import type { AIEngine } from '../../types/setting';
import { sendAssistantAIStreamRequest } from '../../utils/characterAIUtils';
import { AFFINITY_STATE_DEF } from '@shared/characterState/presets';
import type { CharacterStateDef, StageDef } from '@shared/characterState/types';
import { anchorForIndex, getScale, STAGE_COUNT, StateScale, DEFAULT_SCALE } from '@shared/characterState/stageCalc';
import { useSettingStore } from '../../stores/settingStore';

/** 两种数值范围预设（对称型双极态度 / 绝对型单极量），添加自定义状态时供用户选择 */
const SCALE_PRESETS: { type: 'symmetric' | 'absolute'; label: string; min: number; max: number; default: number }[] = [
  { type: 'symmetric', label: '对称型（-100 ~ 100）', min: -100, max: 100, default: 0 },
  { type: 'absolute', label: '绝对型（0 ~ 200）', min: 0, max: 200, default: 200 },
];

/** 阶段数值区间显示：每阶段覆盖 width 个整数点，最后阶段上界为 max。对称型阶段 12 → "0~9"，绝对型阶段 12 → "110~119" */
const stageRangeText = (s: { index: number; anchorValue: number }, scale: StateScale = DEFAULT_SCALE): string => {
  const upper = s.index === STAGE_COUNT ? scale.max : s.anchorValue + Math.floor(scale.width) - 1;
  return `${s.anchorValue}~${upper}`;
};

/** 行为描述写作要求（生成/润色共用） */
const BEHAVIOR_RULES = `写作要求：
1. 阶段名要像人说话一样直接说清程度，2 字以上、长度不限。简单程度用两三个字就够（清醒、微醺、烂醉、冷淡、亲热、戒备、信任）；程度复杂、两三个字说不清时，就加形容词或短语像赋予称号一样把它说具体（比如"像皮球一样大小""安静的家庭主妇"）。**用大白话讲明白这个程度是什么就行，不要写成文绉绉的固定四字搭配、成语或典故**——那种硬凑的书面套话读着别扭。
2. 【关键语义】行为描述写的是"角色处于该数值/阶段下**可能、或许、例如**会表现出的行为倾向与典型反应"，是**可能性与示例**，不是**确定性指令**。务必用"可能、或许、往往、有时、比如、例如、倾向于、看起来会"等词把行为写成倾向与范例，**禁止**写成"她一定会 / 正在 / 总是 / 必定……"这种确定性断言。这段文字是给 AI 的参考——"角色此刻大概倾向如此反应"，让 AI 据此即兴演绎，而不是"必须一字不差照做"的剧本台词。
3. 行为描述 100-250 字，须含具体行为细节：动作、说话语气、对用户的态度、生理反应（耳朵/尾巴/眼神/呼吸等），但都要以可能性/示例口吻呈现，禁止空泛形容词（"很好/很差/非常亲密"之类）。
4. 从阶段 1 到阶段 20 单调递进，相邻阶段差异明显，20 阶段构成完整梯度。
5. NSFW 支持：本系统为成人向角色扮演平台，大胆、具体、详细地写出NSFW相关的状态、外观和行为描述。
6. 只输出严格 JSON 数组，恰好 20 个元素，每个元素形如 { "name": "阶段名", "behavior": "行为描述" }。不要输出任何多余文字、解释、markdown 或代码块标记。`;

/** 生成空白 20 阶段骨架（锚点按 scale 计算，name/behavior 待填写） */
const emptyStages = (scale: StateScale = DEFAULT_SCALE): StageDef[] =>
  Array.from({ length: STAGE_COUNT }, (_, i) => ({ index: i + 1, anchorValue: anchorForIndex(i + 1, scale), name: '', behavior: '' }));

/** 容错解析 AI 输出的 20 阶段 JSON（剥离 markdown 围栏 / 定位首个 [ ... ]），锚点按 scale 计算 */
function parseStageJson(raw: string, scale: StateScale = DEFAULT_SCALE): StageDef[] | null {
  if (!raw) return null;
  const stripped = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = stripped.indexOf('[');
  const end = stripped.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const arr = JSON.parse(stripped.slice(start, end + 1));
    if (!Array.isArray(arr)) return null;
    const stages: StageDef[] = [];
    for (let i = 0; i < STAGE_COUNT; i++) {
      const item = arr[i] || {};
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      const behavior = typeof item.behavior === 'string' ? item.behavior.trim() : '';
      if (!name || !behavior) return null;
      stages.push({ index: i + 1, anchorValue: anchorForIndex(i + 1, scale), name, behavior });
    }
    return stages;
  } catch {
    return null;
  }
}

interface CharacterStateConfigPanelProps {
  value: CharacterStateDef[];
  onChange: (defs: CharacterStateDef[]) => void;
  getActiveEngineConfig: () => AIEngine | null;
  addLog: (msg: string, level?: 'info' | 'error' | 'warn' | 'debug') => void;
  /** 顶部说明文案覆写（全局状态模板等复用场景）；缺省为角色卡场景文案 */
  description?: string;
  /**
   * 角色卡全部内容（名称/描述/个性/场景/开场白等拼接）。仅角色卡编辑场景传入——
   * 非空时显示「AI 分析角色推荐状态」按钮（AI 据此推荐该角色应有的数值属性，
   * 与全局状态模板及本卡已有状态去重后写入本卡）。全局模板场景不传，按钮隐藏。
   */
  characterCardContext?: string;
}

/** AI 推荐的状态条目（名称 + key + AI 判定的范围类型，不含阶段定义） */
interface RecommendedState {
  /** 稳定标识（列表内索引），作为勾选标识——key 可被用户编辑，不能用作勾选标识 */
  id: number;
  label: string;
  key: string;
  reason?: string;
  /** AI 依据语义判断该数值应为对称型（双极，如好感/恐惧）还是绝对型（单极，如理智/健康/受孕程度） */
  scale?: 'symmetric' | 'absolute';
}

/** 容错解析 AI 输出的推荐状态 JSON 数组（剥离 markdown 围栏 / 定位首个 [ ... ]） */
function parseRecommendedStates(raw: string): RecommendedState[] | null {
  if (!raw) return null;
  const stripped = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = stripped.indexOf('[');
  const end = stripped.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const arr = JSON.parse(stripped.slice(start, end + 1));
    if (!Array.isArray(arr)) return null;
    const list: RecommendedState[] = [];
    for (const item of arr) {
      const label = item && typeof item.label === 'string' ? item.label.trim() : '';
      const key = item && typeof item.key === 'string' ? item.key.trim().toLowerCase() : '';
      const reason = item && typeof item.reason === 'string' ? item.reason.trim() : '';
      const scaleRaw = item && typeof item.scale === 'string' ? item.scale.trim().toLowerCase() : '';
      const scale: 'symmetric' | 'absolute' | undefined =
        scaleRaw === 'absolute' ? 'absolute' : scaleRaw === 'symmetric' ? 'symmetric' : undefined;
      if (!label || !key) continue;
      list.push({ label, key, reason, scale });
    }
    return list.length > 0 ? list : null;
  } catch {
    return null;
  }
}

/** 按范围类型构造 StateScale（复用 SCALE_PRESETS 的 min/max） */
const scaleFromType = (type: 'symmetric' | 'absolute'): StateScale => {
  const preset = SCALE_PRESETS.find(p => p.type === type) ?? SCALE_PRESETS[0];
  return { min: preset.min, max: preset.max, width: (preset.max - preset.min) / STAGE_COUNT };
};

/**
 * 容错解析 AI 输出的初始值 JSON 对象 {key: number}，钳制进各状态范围并取整。
 * 只返回能匹配到已有状态键且为有限数字的项。
 */
function parseInitialValues(raw: string, defs: CharacterStateDef[]): Record<string, number> | null {
  if (!raw) return null;
  const stripped = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const obj = JSON.parse(stripped.slice(start, end + 1));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const result: Record<string, number> = {};
    for (const def of defs) {
      const sc = getScale(def);
      const v = obj[def.key];
      if (typeof v === 'number' && Number.isFinite(v)) {
        result[def.key] = Math.max(sc.min, Math.min(sc.max, Math.round(v)));
      }
    }
    return Object.keys(result).length > 0 ? result : null;
  } catch {
    return null;
  }
}

/**
 * 模块级 AI 生成 20 阶段定义（StageEditorModal 与「保存并生成阶段」循环共用）。
 * 流式请求 → 解析 20 阶段 JSON → 失败返回 null。锚点按传入 scale 计算。
 */
async function aiGenerateStages(opts: {
  label: string;
  key: string;
  scale: StateScale;
  characterCardContext?: string;
  stageHint?: string;
  /** 行为描述目标字数（有语义引导词时生效） */
  wordMin?: number;
  wordMax?: number;
  getActiveEngineConfig: () => AIEngine | null;
  addLog: (msg: string, level?: 'info' | 'error' | 'warn' | 'debug') => void;
}): Promise<StageDef[] | null> {
  const { label, key, scale, characterCardContext, stageHint, wordMin = 100, wordMax = 250, getActiveEngineConfig, addLog } = opts;
  const engine = getActiveEngineConfig();
  if (!engine) {
    addLog(`[StateConfig] AI 生成「${label}」失败：未配置 AI 引擎`, 'error');
    return null;
  }
  const rangeDesc = `数值 ${scale.min} 到 ${scale.max}，每档 ${Math.round(scale.width)} 点共 20 阶段，阶段 1 锚点 ${anchorForIndex(1, scale)}，阶段 20 锚点 ${anchorForIndex(STAGE_COUNT, scale)}`;
  const contextDesc = characterCardContext
    ? `\n\n角色卡背景（生成的阶段行为须贴合该角色的性格、身份与关系模式，用这个角色的口吻与习惯）：\n${characterCardContext}`
    : '';
  const hintDesc = stageHint && stageHint.trim()
    ? `\n\n数值语义引导（用户说明，划分 20 阶段时必须严格遵循，优先级高于"数值越大程度越高"的默认假设）：\n${stageHint.trim()}\n据此理解这个数值的真实语义——它是单方向递增还是递减、还是双极分布（两端各代表相反含义）；哪个值是基准点；高值与低值各代表什么状态。让 20 个阶段的名称与行为描述准确反映这种语义。\n【重要】引导词中列出的每一项描述要求都必须体现在【每一个】阶段的描述中，不得因篇幅而只写其中一项或省略其余。为此，本次每条行为描述字数按 ${wordMin}-${wordMax} 字生成（以此为准，覆盖写作要求中的默认字数），宁可写长也不得遗漏引导词要求的任何维度。`
    : '';
  const systemPrompt = `你是角色数值状态阶段定义生成器。用户给出一个数值状态的名称，你要生成 20 个连续阶段的定义（${rangeDesc}），从最低阶段到最高阶段单调递进。请依据这个状态的实际含义、数值范围与用户提供的语义引导自然生成，不要套用任何预设模板、也不要参照其它类型状态的描述风格。

${BEHAVIOR_RULES}${hintDesc}${contextDesc}`;
  const userPrompt = `数值状态：${label}（标识键：${key}）。请根据这个状态名称，生成该数值从最低到最高的 20 个阶段定义。`;
  let err: string | null = null;
  try {
    let acc = '';
    let finalText = '';
    await sendAssistantAIStreamRequest(engine, [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ], {
      onStream: (chunk) => { if (chunk) acc += chunk; },
      onError: (msg) => { err = msg; },
      onComplete: (full) => { if (full) finalText = full; },
    });
    const text = finalText || acc;
    const parsed = parseStageJson(text, scale);
    if (!parsed) {
      addLog(`[StateConfig] AI 生成「${label}」解析失败，原始输出：${text.slice(0, 200)}`, 'warn');
      return null;
    }
    return parsed;
  } catch (e) {
    const msg = err || (e instanceof Error ? e.message : String(e));
    addLog(`[StateConfig] AI 生成「${label}」异常：${msg}`, 'error');
    return null;
  }
}

/** 20 阶段编辑器 Modal（手写 + AI 生成） */
const StageEditorModal: React.FC<{
  open: boolean;
  label: string;
  key: string;
  initial: StageDef[];
  onClose: () => void;
  onConfirm: (stages: StageDef[]) => void;
  getActiveEngineConfig: () => AIEngine | null;
  addLog: (msg: string, level?: 'info' | 'error' | 'warn' | 'debug') => void;
  /** 数值范围（决定锚点与 AI 提示词中的范围描述）；缺省对称型 */
  scale?: StateScale;
  /** 角色卡背景（非空时注入 AI 生成/润色提示词，使阶段描述贴合角色特点） */
  characterCardContext?: string;
  /** 阶段划分语义引导词（用户说明数值的方向/基准/双极分布，AI 生成/润色时据此划分阶段） */
  stageHint?: string;
  /** 引导词变更回调（实时写回状态定义，持久化到角色卡） */
  onStageHintChange?: (hint: string) => void;
  /** 行为描述目标字数下限（有引导词时生效，缺省 100） */
  stageWordMin?: number;
  /** 行为描述目标字数上限（有引导词时生效，缺省 250） */
  stageWordMax?: number;
  /** 字数范围变更回调（实时写回状态定义，持久化到角色卡） */
  onWordRangeChange?: (min: number, max: number) => void;
}> = ({ open, label, key, initial, onClose, onConfirm, getActiveEngineConfig, addLog, scale = DEFAULT_SCALE, characterCardContext, stageHint, onStageHintChange, stageWordMin, stageWordMax, onWordRangeChange }) => {
  const [stages, setStages] = useState<StageDef[]>(initial);
  const [aiLoading, setAiLoading] = useState(false);
  const [hint, setHint] = useState<string>(stageHint ?? '');
  const [wordMin, setWordMin] = useState<number>(Number.isFinite(stageWordMin) ? stageWordMin! : 100);
  const [wordMax, setWordMax] = useState<number>(Number.isFinite(stageWordMax) ? stageWordMax! : 250);

  const setStageField = (idx: number, field: 'name' | 'behavior', val: string) => {
    setStages(prev => prev.map((s, i) => (i === idx ? { ...s, [field]: val } : s)));
  };

  /** AI 调用公共尾部：流式请求 → 解析 20 阶段 JSON → 失败告警。返回解析结果（成功）或 null。 */
  const runStageAiCall = useCallback(async (
    systemPrompt: string,
    userPrompt: string,
    actionName: string
  ): Promise<StageDef[] | null> => {
    const engine = getActiveEngineConfig();
    if (!engine) {
      message.warning('未配置 AI 引擎，无法执行 AI 操作');
      return null;
    }
    setAiLoading(true);
    let err: string | null = null;
    try {
      let acc = '';
      let finalText = '';
      await sendAssistantAIStreamRequest(engine, [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ], {
        onStream: (chunk) => { if (chunk) acc += chunk; },
        onError: (msg) => { err = msg; },
        onComplete: (full) => { if (full) finalText = full; },
      });
      const text = finalText || acc;
      const parsed = parseStageJson(text, scale);
      if (!parsed) {
        addLog(`[StateConfig] AI ${actionName}解析失败，原始输出：${text.slice(0, 200)}`, 'warn');
        message.error(`AI ${actionName}失败或格式不符，请重试或手写`);
        return null;
      }
      return parsed;
    } catch (e) {
      const msg = err || (e instanceof Error ? e.message : String(e));
      addLog(`[StateConfig] AI ${actionName}异常：${msg}`, 'error');
      message.error(`AI ${actionName}失败：${msg}`);
      return null;
    } finally {
      setAiLoading(false);
    }
  }, [getActiveEngineConfig, addLog]);

  // 范围 / 角色卡背景 / 数值语义引导 注入片段（生成/润色共用）
  const rangeDesc = `数值 ${scale.min} 到 ${scale.max}，每档 ${Math.round(scale.width)} 点共 20 阶段，阶段 1 锚点 ${anchorForIndex(1, scale)}，阶段 20 锚点 ${anchorForIndex(STAGE_COUNT, scale)}`;
  const contextDesc = characterCardContext
    ? `\n\n角色卡背景（生成的阶段行为须贴合该角色的性格、身份与关系模式，用这个角色的口吻与习惯）：\n${characterCardContext}`
    : '';
  // 数值语义引导：用户说明数值的方向/基准/双极分布/描述维度，AI 必须据此划分阶段并完整落实要求
  const hintDesc = hint.trim()
    ? `\n\n数值语义引导（用户说明，划分 20 阶段时必须严格遵循，优先级高于"数值越大程度越高"的默认假设）：\n${hint.trim()}\n据此理解这个数值的真实语义——它是单方向递增还是递减、还是双极分布（两端各代表相反含义）；哪个值是基准点；高值与低值各代表什么状态。让 20 个阶段的名称与行为描述准确反映这种语义，切勿机械地按数值大小排列阶段。\n【重要】引导词中列出的每一项描述要求（例如需要覆盖的每一个身体部位、每一种状态维度）都必须体现在【每一个】阶段的描述中，不得因篇幅而只写其中一项或省略其余。为此，本次每条行为描述字数按 ${wordMin}-${wordMax} 字生成（以此为准，覆盖写作要求中的默认字数），宁可写长也不得遗漏引导词要求的任何维度。`
    : '';

  /** AI 生成：用户仅输入状态名称，AI 自动生成 20 阶段定义（参考角色卡 + 语义引导，支持 NSFW） */
  const handleAiGenerate = useCallback(async () => {
    setAiLoading(true);
    const parsed = await aiGenerateStages({
      label, key, scale, characterCardContext, stageHint: hint, wordMin, wordMax,
      getActiveEngineConfig, addLog,
    });
    setAiLoading(false);
    if (parsed) {
      setStages(parsed);
      addLog(`[StateConfig] AI 生成「${label}」20 阶段定义成功`, 'info');
    }
  }, [label, key, scale, characterCardContext, hint, wordMin, wordMax, getActiveEngineConfig, addLog]);

  /** AI 润色：对现有 20 阶段定义原地优化（保留递进结构，提升描述具体度，支持 NSFW，参考角色卡） */
  const handleAiPolish = useCallback(async () => {
    const current = stages.map(s => ({ name: s.name.trim(), behavior: s.behavior.trim() }));
    const systemPrompt = `你是角色数值状态阶段定义的润色编辑。用户给出一个数值状态（${rangeDesc}）的现有 20 阶段定义（JSON 数组），你要原地润色：
1. 保持 20 阶段结构与单调递进顺序不变，不得增删阶段。
2. 润色行为描述：更具体（补上动作、说话语气、生理反应、互动细节），去掉空泛形容词与 AI 腔，并统一为**可能性/示例口吻**（"可能、或许、往往、比如、例如"），把确定性断言（"一定会/正在/总是"）改写为倾向与范例。阶段名若是文绉绉的固定四字搭配、成语或书面套话，改写成自然说人话的程度表达——简单程度两三个字（烂醉、清醒），复杂程度带形容词说具体（醉得不成样子、嘴上嫌弃心里软），长度 2 字以上不设上限，保持程度递进不变。
3. 依据该状态的实际含义与用户语义引导自然润色，不要套用任何预设模板、也不要参照其它类型状态的描述风格。

${BEHAVIOR_RULES}${hintDesc}${contextDesc}`;
    const parsed = await runStageAiCall(
      systemPrompt,
      `数值状态「${label}」（标识键：${key}）的现有 20 阶段定义：\n${JSON.stringify(current, null, 0)}\n请润色这 20 个阶段定义。`,
      '润色'
    );
    if (parsed) {
      setStages(parsed);
      addLog(`[StateConfig] AI 润色「${label}」20 阶段定义成功`, 'info');
    }
  }, [runStageAiCall, stages, label, key, addLog, rangeDesc, hintDesc, contextDesc, wordMin, wordMax]);

  const handleConfirm = () => {
    const invalid = stages.findIndex(s => !s.name.trim() || !s.behavior.trim());
    if (invalid !== -1) {
      message.warning(`第 ${invalid + 1} 阶段的名称或行为描述为空`);
      return;
    }
    onConfirm(stages.map(s => ({ ...s, name: s.name.trim(), behavior: s.behavior.trim() })));
  };

  return (
    <Modal
      title={`编辑 20 阶段定义 — ${label}`}
      open={open}
      onCancel={onClose}
      onOk={handleConfirm}
      okText="确认"
      cancelText="取消"
      width={640}
      destroyOnClose
    >
      <Space style={{ marginBottom: 12 }} wrap>
        <Button
          icon={<RobotOutlined />}
          loading={aiLoading}
          onClick={handleAiGenerate}
        >
          AI 生成 20 阶段
        </Button>
        <Tooltip title={stages.every(s => !s.behavior.trim()) ? '先填写或生成阶段定义后再润色' : '对现有 20 阶段定义原地优化（更具体的动作/语气/生理反应，支持 NSFW）'}>
          <Button
            icon={<EditOutlined />}
            loading={aiLoading}
            disabled={stages.every(s => !s.behavior.trim())}
            onClick={handleAiPolish}
          >
            AI 润色
          </Button>
        </Tooltip>
        <span style={{ fontSize: 12, color: 'var(--text-secondary, #94a3b8)' }}>
          只需输入状态名称即可 AI 生成（质量对齐内置好感度，支持 NSFW）；生成/手写后可 AI 润色或逐行修改。每个阶段覆盖一个数值区间（每 10 点一阶段，如阶段 12 = 0~9 分），区间按索引自动计算。
        </span>
      </Space>
      <div style={{ marginBottom: 12 }}>
        <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary, #94a3b8)' }}>
          数值语义引导（可选）——告诉 AI 这个数值的真实语义，AI 生成/润色阶段时会严格据此划分（优先级高于"数值越大程度越高"）
        </div>
        <Input.TextArea
          value={hint}
          onChange={(e) => { setHint(e.target.value); onStageHintChange?.(e.target.value); }}
          placeholder="如：理智值——200 是正常人理智基准，理智只会不断降低；或 淫乱值——负数越高越纯洁，正数越高越淫乱"
          autoSize={{ minRows: 1, maxRows: 3 }}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
          <span style={{ fontSize: 12, color: 'var(--text-secondary, #94a3b8)' }}>目标字数（填了引导词时生效）</span>
          <InputNumber
            size="small"
            min={1}
            max={1000}
            value={wordMin}
            onChange={(v) => { const n = v ?? 100; setWordMin(n); onWordRangeChange?.(n, wordMax); }}
            style={{ width: 70 }}
          />
          <span style={{ fontSize: 12, color: 'var(--text-secondary, #94a3b8)' }}>~</span>
          <InputNumber
            size="small"
            min={1}
            max={1000}
            value={wordMax}
            onChange={(v) => { const n = v ?? 250; setWordMax(n); onWordRangeChange?.(wordMin, n); }}
            style={{ width: 70 }}
          />
          <span style={{ fontSize: 11, color: 'var(--text-secondary, #94a3b8)' }}>字/阶段</span>
        </div>
      </div>
      <div style={{ maxHeight: 420, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {stages.map((s, i) => (
          <div key={s.index} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <Tag color="blue" style={{ flexShrink: 0, marginTop: 4 }}>
              {s.index} · {stageRangeText(s, scale)}
            </Tag>
            <Input
              size="small"
              placeholder="阶段名"
              value={s.name}
              onChange={(e) => setStageField(i, 'name', e.target.value)}
              style={{ width: 120, flexShrink: 0 }}
            />
            <Input.TextArea
              size="small"
              placeholder="处于该阶段时角色的行为表现"
              value={s.behavior}
              onChange={(e) => setStageField(i, 'behavior', e.target.value)}
              autoSize={{ minRows: 1, maxRows: 3 }}
            />
          </div>
        ))}
      </div>
    </Modal>
  );
};

const CharacterStateConfigPanel: React.FC<CharacterStateConfigPanelProps> = ({ value, onChange, getActiveEngineConfig, addLog, description, characterCardContext }) => {
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState('');
  const [newKey, setNewKey] = useState('');
  const [newDefault, setNewDefault] = useState(0);
  // 新状态数值范围类型（对称型 -100~100 / 绝对型 0~200）
  const [newScaleType, setNewScaleType] = useState<'symmetric' | 'absolute'>('symmetric');
  const [addingOpen, setAddingOpen] = useState(false);
  // AI 分析角色推荐状态（仅角色卡场景，characterCardContext 非空时可用）
  const [analyzing, setAnalyzing] = useState(false);
  // AI 为角色定义初始值（仅角色卡场景）
  const [definingInit, setDefiningInit] = useState(false);
  const [recommendOpen, setRecommendOpen] = useState(false);
  const [recommendList, setRecommendList] = useState<RecommendedState[]>([]);
  const [recommendChecked, setRecommendChecked] = useState<number[]>([]);
  const [generating, setGenerating] = useState(false);
  const globalTemplate = useSettingStore(s => s.setting?.characterStateTemplate);

  const updateDef = (key: string, patch: Partial<CharacterStateDef>) => {
    onChange(value.map(d => (d.key === key ? { ...d, ...patch } : d)));
  };

  /** 编辑推荐列表中的某项（用户可在写入/生成前调整名称/键/范围类型） */
  const updateRecommend = (id: number, patch: Partial<Omit<RecommendedState, 'id'>>) => {
    setRecommendList(prev => prev.map(r => (r.id === id ? { ...r, ...patch } : r)));
  };

  const handleAddCustom = () => {
    const label = newLabel.trim();
    let key = newKey.trim();
    if (!label) { message.warning('请填写状态名称'); return; }
    if (!key) {
      // 未填标识键时由名称派生一个简单 key（中文转拼音不可靠，直接用 label 的 hash 风格键）
      key = `custom_${value.length + 1}`;
    }
    if (value.some(d => d.key === key)) { message.warning('标识键已存在'); return; }
    // 按所选范围类型构造 min/max/默认值/阶段锚点（对称型 -100~100 / 绝对型 0~200）
    const preset = SCALE_PRESETS.find(p => p.type === newScaleType) ?? SCALE_PRESETS[0];
    const scale = { min: preset.min, max: preset.max, width: (preset.max - preset.min) / STAGE_COUNT };
    const def: CharacterStateDef = {
      key,
      label,
      min: preset.min,
      max: preset.max,
      defaultValue: Math.max(preset.min, Math.min(preset.max, newDefault)),
      isBuiltin: false,
      stages: emptyStages(scale),
    };
    onChange([...value, def]);
    message.info('已添加自定义状态，请编辑其 20 阶段定义');
    setNewLabel('');
    setNewKey('');
    setNewDefault(preset.default);
    setNewScaleType('symmetric');
    setAddingOpen(false);
    setEditingKey(key); // 直接打开阶段编辑器
  };

  const handleDelete = (key: string) => {
    const def = value.find(d => d.key === key);
    if (!def) return;
    if (def.isBuiltin) { message.warning('内置好感度态不可删除'); return; }
    Modal.confirm({
      title: `删除自定义状态「${def.label}」？`,
      content: '删除后该状态将从角色卡移除，已进行的对话运行时状态不受影响。',
      okText: '删除',
      cancelText: '取消',
      onOk: () => onChange(value.filter(d => d.key !== key)),
    });
  };

  /**
   * 切换某状态的范围类型（对称型 -100~100 ↔ 绝对型 0~200）。
   * 重算 20 阶段锚点、把初始值钳制进新范围。⚠️ 阶段行为描述是按旧范围撰写的，
   * 切换后锚点含义已变（如对称阶段 1 = -100 变绝对阶段 1 = 0），描述与新范围不再匹配，
   * 需提示用户重新 AI 生成阶段。
   */
  const changeDefScale = (key: string, newType: 'symmetric' | 'absolute') => {
    const def = value.find(d => d.key === key);
    if (!def) return;
    const curType: 'symmetric' | 'absolute' = def.min === -100 ? 'symmetric' : 'absolute';
    if (curType === newType) return;
    const newScale = scaleFromType(newType);
    Modal.confirm({
      title: `把「${def.label}」从${curType === 'symmetric' ? '对称型(-100~100)' : '绝对型(0~200)'}改为${newType === 'symmetric' ? '对称型(-100~100)' : '绝对型(0~200)'}？`,
      content: '20 阶段锚点将按新范围重算，初始值会被钳制进新范围。⚠️ 注意：现有阶段行为描述是按旧范围撰写的，切换后与新范围语义不再匹配，建议切换后重新点「阶段定义」→「AI 生成」重写。已进行对话的运行时数值含义也会随之改变。',
      okText: '确认切换',
      cancelText: '取消',
      onOk: () => {
        updateDef(key, {
          min: newScale.min,
          max: newScale.max,
          defaultValue: Math.max(newScale.min, Math.min(newScale.max, def.defaultValue)),
          stages: def.stages.map((s, i) => ({ ...s, anchorValue: anchorForIndex(i + 1, newScale) })),
        });
        addLog(`[StateConfig] 「${def.label}」范围类型切换为${newType === 'symmetric' ? '对称型' : '绝对型'}，阶段锚点已重算，请重新生成阶段描述`, 'warn');
        message.warning('范围已切换，阶段行为描述需重新生成以匹配新范围');
      },
    });
  };

  /**
   * AI 分析角色卡内容，推荐该角色应具备的数值属性（仅名称 + key）。
   * 去重：内置 affinity + 本卡已有状态 + 全局状态模板，均不重复推荐。
   */
  const handleAnalyzeCharacter = useCallback(async () => {
    if (!characterCardContext) return;
    const engine = getActiveEngineConfig();
    if (!engine) {
      message.warning('未配置 AI 引擎，无法分析角色');
      return;
    }
    const globalKeys = (Array.isArray(globalTemplate) ? globalTemplate : [])
      .map(d => d?.key)
      .filter((k): k is string => !!k && k !== 'affinity');
    setAnalyzing(true);
    let err: string | null = null;
    try {
      let acc = '';
      let finalText = '';
      await sendAssistantAIStreamRequest(engine, [
        {
          role: 'system',
          content: `你是角色扮演平台的角色数值状态设计师。用户会给出一个角色卡的全部内容，你要分析这个角色的性格、身份、关系模式与剧情特征，推荐在扮演该角色时应该追踪哪些影响角色行为、表现、状态的数值属性（如：淫乱值、理智值、饥饿度、健康度、受孕程度、羞耻心、阴道使用程度等——完全依据角色特点，不要泛泛而谈）。
要求：
1. 推荐多个状态（根据角色复杂度灵活决定，不强求凑数），每个给出：名称（label，2-10 字中文）、标识键（key，英文小写单词，如 trust / fear / hunger）、一句推荐理由（reason，说明该角色为什么需要这个数值），以及数值范围类型 scale——判断这个数值是【双极态度型】还是【单极量型】：有正负两端、两端代表相反含义的（如好感/厌恶、恐惧/安心、羞耻/坦然）用 "symmetric"（-100~100）；只有高低、没有正负的（如理智、健康、饥饿、受孕程度、信任积累，从 0 或低值一路升到满值）用 "absolute"（0~200）。
2. 不要推荐"好感度"（affinity 是内置状态，所有角色已有）。
3. 不要推荐用户已列出的已有状态。
4. 只输出严格 JSON 数组，每个元素形如 { "label": "状态名", "key": "英文键", "reason": "推荐理由", "scale": "symmetric" 或 "absolute" }。不要输出任何多余文字、解释、markdown 或代码块标记。`,
        },
        {
          role: 'user',
          content: `已有状态（本卡 + 全局模板，勿重复推荐）：affinity${value.map(d => `、${d.key}`).join('')}${globalKeys.length > 0 ? `、${globalKeys.join('、')}` : ''}
` +`
\n\n角色卡内容：
${characterCardContext}

请分析这个角色应该具备哪些数值属性。`,
        },
      ], {
        onStream: (chunk) => { if (chunk) acc += chunk; },
        onError: (msg) => { err = msg; },
        onComplete: (full) => { if (full) finalText = full; },
      });
      const text = finalText || acc;
      const parsed = parseRecommendedStates(text);
      if (!parsed) {
        addLog(`[StateConfig] AI 角色状态推荐解析失败，原始输出：${text.slice(0, 200)}`, 'warn');
        message.error('AI 分析失败或格式不符，请重试');
        return;
      }
      // 去重：affinity + 本卡已有 + 全局模板 + 推荐列表内部重复（保留首个）
      const excluded = new Set(['affinity', ...value.map(d => d.key), ...globalKeys]);
      const seen = new Set<string>();
      const fresh = parsed.filter(r => {
        if (excluded.has(r.key) || seen.has(r.key)) return false;
        seen.add(r.key);
        return true;
      }).map((r, i) => ({ ...r, id: i }));
      if (fresh.length === 0) {
        message.info('AI 推荐的状态均已存在于本卡或全局模板，无需添加');
        return;
      }
      setRecommendList(fresh);
      setRecommendChecked(fresh.map(r => r.id));
      setRecommendOpen(true);
      addLog(`[StateConfig] AI 分析角色推荐 ${fresh.length} 个数值状态（已去重）`, 'info');
    } catch (e) {
      const msg = err || (e instanceof Error ? e.message : String(e));
      addLog(`[StateConfig] AI 分析角色状态异常：${msg}`, 'error');
      message.error(`AI 分析失败：${msg}`);
    } finally {
      setAnalyzing(false);
    }
  }, [characterCardContext, getActiveEngineConfig, globalTemplate, value, addLog]);

  /** 校验勾选的推荐项：剔除空 key、key 与本卡/全局/彼此重复的项，返回可用项与被跳过原因 */
  const validateChosen = (chosen: RecommendedState[]): { valid: RecommendedState[]; skipped: string[] } => {
    const existing = new Set(['affinity', ...value.map(d => d.key), ...(Array.isArray(globalTemplate) ? globalTemplate : []).map(d => d?.key).filter(Boolean) as string[]]);
    const seen = new Set<string>();
    const valid: RecommendedState[] = [];
    const skipped: string[] = [];
    for (const r of chosen) {
      const key = (r.key || '').trim().toLowerCase();
      const label = (r.label || '').trim() || '(未命名)';
      if (!key) { skipped.push(`${label}（标识键为空）`); continue; }
      if (existing.has(key) || seen.has(key)) { skipped.push(`${label}（键 ${key} 已存在或重复）`); continue; }
      seen.add(key);
      valid.push({ ...r, key, label: (r.label || '').trim() });
    }
    return { valid, skipped };
  };

  /** 确认推荐：勾选的状态批量写入本卡（20 阶段留空骨架，可逐个 AI 生成） */
  const handleConfirmRecommend = () => {
    const chosen = recommendList.filter(r => recommendChecked.includes(r.id));
    if (chosen.length === 0) { message.warning('请至少勾选一个状态'); return; }
    const { valid, skipped } = validateChosen(chosen);
    if (valid.length === 0) { message.error(`无可写入的状态：${skipped.join('；')}`); return; }
    // 按 AI 判定/用户调整后的范围类型构造（对称型 -100~100 初始 0 / 绝对型 0~200 初始 200）
    const defs: CharacterStateDef[] = valid.map(r => {
      const type = r.scale ?? 'symmetric';
      const scale = scaleFromType(type);
      const preset = SCALE_PRESETS.find(p => p.type === type) ?? SCALE_PRESETS[0];
      return {
        key: r.key, label: r.label, min: scale.min, max: scale.max,
        defaultValue: preset.default, isBuiltin: false, stages: emptyStages(scale),
      };
    });
    onChange([...value, ...defs]);
    setRecommendOpen(false);
    addLog(`[StateConfig] AI 推荐状态已写入角色卡：${valid.map(r => `${r.label}(${r.scale ?? 'symmetric'})`).join('、')}${skipped.length ? `；跳过：${skipped.join('、')}` : ''}`, 'info');
    message.success(`已添加 ${valid.length} 个状态${skipped.length ? `（跳过 ${skipped.length} 个无效项）` : ''}，请逐个点击「阶段定义」补全 20 阶段（可 AI 生成）`);
  };

  /** 保存并 AI 生成阶段：先串行生成勾选状态的 20 阶段（按 AI 判定范围类型 + 参考角色卡），再一次写入本卡 */
  const handleConfirmAndGenerate = useCallback(async () => {
    const chosen = recommendList.filter(r => recommendChecked.includes(r.id));
    if (chosen.length === 0) { message.warning('请至少勾选一个状态'); return; }
    const { valid, skipped } = validateChosen(chosen);
    if (valid.length === 0) { message.error(`无可生成的状态：${skipped.join('；')}`); return; }
    setGenerating(true);
    const loadingKey = 'stateGenProgress';
    message.loading({ content: `准备为 ${valid.length} 个状态 AI 生成 20 阶段…${skipped.length ? `（跳过 ${skipped.length} 个无效项）` : ''}`, key: loadingKey, duration: 0 });
    const builtDefs: CharacterStateDef[] = [];
    let successCount = 0;
    for (let i = 0; i < valid.length; i++) {
      const r = valid[i];
      const type = r.scale ?? 'symmetric';
      const scale = scaleFromType(type);
      const preset = SCALE_PRESETS.find(p => p.type === type) ?? SCALE_PRESETS[0];
      const def: CharacterStateDef = {
        key: r.key, label: r.label, min: scale.min, max: scale.max,
        defaultValue: preset.default, isBuiltin: false, stages: emptyStages(scale),
      };
      message.loading({ content: `正在生成「${r.label}」(${i + 1}/${valid.length})…`, key: loadingKey, duration: 0 });
      const stages = await aiGenerateStages({
        label: r.label, key: r.key, scale, characterCardContext,
        getActiveEngineConfig, addLog,
      });
      if (stages) { def.stages = stages; successCount++; }
      builtDefs.push(def);
    }
    onChange([...value, ...builtDefs]);
    setGenerating(false);
    setRecommendOpen(false);
    message.success({
      content: `已添加 ${builtDefs.length} 个状态，${successCount} 个完成 20 阶段生成${successCount < builtDefs.length ? `，${builtDefs.length - successCount} 个失败可稍后手动补全` : ''}`,
      key: loadingKey,
    });
    addLog(`[StateConfig] 保存并生成：${builtDefs.length} 个状态写入，${successCount} 个阶段生成成功${skipped.length ? `，跳过：${skipped.join('、')}` : ''}`, 'info');
  }, [recommendList, recommendChecked, characterCardContext, getActiveEngineConfig, addLog, onChange, value, globalTemplate]);

  /**
   * AI 为角色定义初始值：结合角色卡内容 + 每个数值状态的名称/范围/阶段两端含义，
   * 为每个状态设定符合该角色设定的初始值（不同角色因设定不同，初始值各异），写入本卡 defaultValue。
   */
  const handleDefineInitialValues = useCallback(async () => {
    if (!characterCardContext) return;
    const engine = getActiveEngineConfig();
    if (!engine) { message.warning('未配置 AI 引擎，无法定义初始值'); return; }
    setDefiningInit(true);
    let err: string | null = null;
    try {
      const stateLines = value.map(def => {
        const sc = getScale(def);
        const s1 = def.stages[0]?.name ?? '（未定义）';
        const s20 = def.stages[STAGE_COUNT - 1]?.name ?? '（未定义）';
        return `- ${def.key}（${def.label}）：范围 ${sc.min}~${sc.max}，阶段 1 =「${s1}」，阶段 ${STAGE_COUNT} =「${s20}」`;
      }).join('\n');
      let acc = '';
      let finalText = '';
      await sendAssistantAIStreamRequest(engine, [
        {
          role: 'system',
          content: `你是角色扮演平台的角色数值状态设计师。用户给出一个角色卡的内容，以及它的全部数值状态（每个状态的名称、数值范围、最低阶段与最高阶段的含义）。你要结合这个角色的性格、身份、背景与初始处境，为【每一个】数值状态设定一个符合该角色设定的初始值（必须落在该状态范围内，取整）。不同角色因设定不同，初始值应各不相同——请基于这个角色此刻的真实状态合理推断，不要一律给 0 或中间值。只输出严格 JSON 对象，键为状态标识键，值为初始值数字，形如 { "affinity": -20, "hunger": 60 }。不要输出任何多余文字、解释、markdown 或代码块标记。`,
        },
        {
          role: 'user',
          content: `角色卡内容：\n${characterCardContext}\n\n该角色的数值状态：\n${stateLines}\n\n请为每个状态设定符合该角色设定的初始值。`,
        },
      ], {
        onStream: (chunk) => { if (chunk) acc += chunk; },
        onError: (msg) => { err = msg; },
        onComplete: (full) => { if (full) finalText = full; },
      });
      const text = finalText || acc;
      const parsed = parseInitialValues(text, value);
      if (!parsed) {
        addLog(`[StateConfig] AI 初始值解析失败，原始输出：${text.slice(0, 200)}`, 'warn');
        message.error('AI 定义初始值失败或格式不符，请重试');
        return;
      }
      onChange(value.map(d => (parsed[d.key] !== undefined ? { ...d, defaultValue: parsed[d.key] } : d)));
      addLog(`[StateConfig] AI 已为 ${Object.keys(parsed).length} 个状态设定符合角色设定的初始值`, 'info');
      message.success(`已为 ${Object.keys(parsed).length} 个状态设定符合该角色设定的初始值`);
    } catch (e) {
      const msg = err || (e instanceof Error ? e.message : String(e));
      addLog(`[StateConfig] AI 定义初始值异常：${msg}`, 'error');
      message.error(`AI 定义初始值失败：${msg}`);
    } finally {
      setDefiningInit(false);
    }
  }, [characterCardContext, getActiveEngineConfig, value, addLog, onChange]);

  const editingDef = value.find(d => d.key === editingKey) ?? null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ fontSize: 13, color: 'var(--text-secondary, #94a3b8)' }}>
        {description ?? '配置角色的数值状态（-100~100，每 10 点一阶段）。内置好感度态不可删除；可添加自定义数值（信任度/恐惧度等），阶段定义可手写或由 AI 生成。保存后写入角色卡 character_state 字段。'}
      </div>
      {value.map(def => {
        const defScale = getScale(def);
        return (
        <div key={def.key} style={{ border: '1px solid var(--config-panel-card-border, rgba(255,255,255,0.1))', borderRadius: 8, padding: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
            <Input
              size="small"
              value={def.label}
              onChange={(e) => updateDef(def.key, { label: e.target.value })}
              style={{ width: 140 }}
            />
            <span style={{ fontSize: 11, color: 'var(--text-secondary, #94a3b8)' }}>键：{def.key}</span>
            {def.isBuiltin && <Tag color="blue" style={{ margin: 0 }}>内置</Tag>}
            <Tag color="cyan" style={{ margin: 0, fontSize: 11 }}>{defScale.min}~{defScale.max}</Tag>
            <Tooltip title="切换数值范围类型：对称型（-100~100，双极态度）/ 绝对型（0~200，单极量）。切换后阶段锚点重算，阶段行为描述需重新生成">
              <Segmented
                size="small"
                value={def.min === -100 ? 'symmetric' : 'absolute'}
                onChange={(v) => changeDefScale(def.key, v as 'symmetric' | 'absolute')}
                options={[
                  { label: '对称', value: 'symmetric' },
                  { label: '绝对', value: 'absolute' },
                ]}
              />
            </Tooltip>
            <span style={{ fontSize: 12, color: 'var(--text-secondary, #94a3b8)' }}>初始值</span>
            <InputNumber
              size="small"
              min={defScale.min}
              max={defScale.max}
              value={def.defaultValue}
              onChange={(v) => updateDef(def.key, { defaultValue: Math.max(defScale.min, Math.min(defScale.max, v ?? defScale.min)) })}
              style={{ width: 80 }}
            />
            <Tooltip title="编辑 20 阶段定义（手写 / AI 生成）">
              <Button size="small" icon={<EditOutlined />} onClick={() => setEditingKey(def.key)}>阶段定义</Button>
            </Tooltip>
            <Tooltip title="跨阶段阈值触发世界书（Task 12.2）：数值跨阶段时强制注入的世界书文件路径，多条用英文逗号分隔，无需关键词命中">
              <Input
                size="small"
                placeholder="世界书路径（逗号分隔，可选）"
                value={def.worldBookPaths?.join(', ') ?? ''}
                onChange={(e) => {
                  const paths = e.target.value.split(',').map(s => s.trim()).filter(Boolean);
                  updateDef(def.key, { worldBookPaths: paths.length > 0 ? paths : undefined });
                }}
                style={{ width: 240 }}
              />
            </Tooltip>
            <Button
              size="small"
              danger
              icon={<DeleteOutlined />}
              onClick={() => handleDelete(def.key)}
              disabled={def.isBuiltin}
              style={{ marginLeft: 'auto' }}
            />
          </div>
          {def.stages.length === STAGE_COUNT ? (
            <div style={{ fontSize: 11, color: 'var(--text-secondary, #94a3b8)' }}>
              阶段 1「{def.stages[0].name}」… 阶段 {STAGE_COUNT}「{def.stages[STAGE_COUNT - 1].name}」
            </div>
          ) : (
            <div style={{ fontSize: 11, color: '#faad14' }}>⚠ 阶段定义不完整（需 {STAGE_COUNT} 项），请点击「阶段定义」补全</div>
          )}
        </div>
        );
      })}

      <Space wrap>
        <Button icon={<PlusOutlined />} onClick={() => setAddingOpen(true)}>添加自定义状态</Button>
        {characterCardContext && (
          <Tooltip title="AI 分析当前角色卡全部内容，推荐该角色应具备的数值属性（含名称+键+范围类型），与全局状态模板及本卡已有状态去重后写入本卡，并可一步 AI 生成 20 阶段">
            <Button icon={<BulbOutlined />} loading={analyzing} onClick={handleAnalyzeCharacter}>
              AI 分析角色推荐状态
            </Button>
          </Tooltip>
        )}
        {characterCardContext && (
          <Tooltip title="AI 结合角色卡内容与各数值的名称/范围/阶段含义，为该角色每个状态设定符合其设定的初始值（不同角色初始值各异，分别存储在本卡）">
            <Button icon={<AimOutlined />} loading={definingInit} onClick={handleDefineInitialValues}>
              AI 定义角色初始值
            </Button>
          </Tooltip>
        )}
      </Space>

      <Modal
        title="添加自定义状态"
        open={addingOpen}
        onCancel={() => setAddingOpen(false)}
        onOk={handleAddCustom}
        okText="添加"
        cancelText="取消"
        destroyOnClose
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <div style={{ marginBottom: 4, fontSize: 12 }}>状态名称（如：信任度 / 恐惧度 / 饥饿度）</div>
            <Input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="输入状态名称" />
          </div>
          <div>
            <div style={{ marginBottom: 4, fontSize: 12 }}>标识键（留空自动生成，AI 标签内引用此键）</div>
            <Input value={newKey} onChange={(e) => setNewKey(e.target.value)} placeholder="如 trust / fear" />
          </div>
          <div>
            <div style={{ marginBottom: 4, fontSize: 12 }}>数值范围类型</div>
            <Radio.Group
              value={newScaleType}
              onChange={(e) => {
                const type = e.target.value as 'symmetric' | 'absolute';
                const preset = SCALE_PRESETS.find(p => p.type === type) ?? SCALE_PRESETS[0];
                setNewScaleType(type);
                setNewDefault(preset.default);
              }}
              style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
            >
              {SCALE_PRESETS.map(p => (
                <Radio key={p.type} value={p.type}>
                  {p.label}
                  <span style={{ fontSize: 11, color: 'var(--text-secondary, #94a3b8)', marginLeft: 6 }}>
                    {p.type === 'symmetric' ? '好感/信任等双极态度，默认 0' : '理智/健康等单极量，默认满值 200'}
                  </span>
                </Radio>
              ))}
            </Radio.Group>
          </div>
          <div>
            {(() => {
              const preset = SCALE_PRESETS.find(p => p.type === newScaleType) ?? SCALE_PRESETS[0];
              return (
                <>
                  <div style={{ marginBottom: 4, fontSize: 12 }}>默认初始值（{preset.min}~{preset.max}）</div>
                  <InputNumber min={preset.min} max={preset.max} value={newDefault} onChange={(v) => setNewDefault(v ?? preset.default)} style={{ width: '100%' }} />
                </>
              );
            })()}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary, #94a3b8)' }}>
            添加后会自动打开 20 阶段定义编辑器，可手写或由 AI 生成（AI 生成会参考当前角色卡内容）。
          </div>
        </div>
      </Modal>

      <Modal
        title="AI 推荐的状态（已去重，勾选后写入本角色卡）"
        open={recommendOpen}
        onCancel={() => setRecommendOpen(false)}
        width={560}
        destroyOnClose
        footer={[
          <Button key="cancel" onClick={() => setRecommendOpen(false)}>取消</Button>,
          <Button key="addOnly" onClick={handleConfirmRecommend}>仅添加（阶段留空）</Button>,
          <Tooltip title="写入勾选状态，并立即按 AI 判定的范围类型 + 参考角色卡，逐个 AI 生成其 20 阶段定义">
            <Button key="generate" type="primary" icon={<RobotOutlined />} loading={generating} onClick={handleConfirmAndGenerate}>
              保存并 AI 生成阶段
            </Button>
          </Tooltip>,
        ]}
      >
        <div style={{ marginBottom: 12, fontSize: 12, color: 'var(--text-secondary, #94a3b8)' }}>
          以下状态由 AI 根据角色卡内容分析推荐，已排除内置好感度、本卡已有状态与全局状态模板。
          每一项的名称、标识键、范围类型都可先编辑调整，勾选后「仅添加」或「保存并 AI 生成阶段」再进入下一步。
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {recommendList.map(r => (
            <div key={r.id} style={{ border: '1px solid var(--config-panel-card-border, rgba(255,255,255,0.1))', borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Checkbox
                  checked={recommendChecked.includes(r.id)}
                  onChange={(e) => setRecommendChecked(prev => (e.target.checked ? [...prev, r.id] : prev.filter(x => x !== r.id)))}
                >
                  启用
                </Checkbox>
                <Input
                  size="small"
                  placeholder="状态名称"
                  value={r.label}
                  onChange={(e) => updateRecommend(r.id, { label: e.target.value })}
                  style={{ width: 130 }}
                />
                <Input
                  size="small"
                  placeholder="标识键（英文）"
                  value={r.key}
                  onChange={(e) => updateRecommend(r.id, { key: e.target.value.trim().toLowerCase() })}
                  style={{ width: 130 }}
                />
                <Segmented
                  size="small"
                  value={r.scale ?? 'symmetric'}
                  onChange={(v) => updateRecommend(r.id, { scale: v as 'symmetric' | 'absolute' })}
                  options={[
                    { label: '对称 -100~100', value: 'symmetric' },
                    { label: '绝对 0~200', value: 'absolute' },
                  ]}
                />
              </div>
              {r.reason && (
                <div style={{ fontSize: 12, color: 'var(--text-secondary, #94a3b8)' }}>AI 推荐理由：{r.reason}</div>
              )}
            </div>
          ))}
        </div>
      </Modal>

      {editingDef && (
        <StageEditorModal
          open={!!editingKey}
          label={editingDef.label}
          key={editingDef.key}
          initial={editingDef.stages.length === STAGE_COUNT ? editingDef.stages : emptyStages(getScale(editingDef))}
          scale={getScale(editingDef)}
          characterCardContext={characterCardContext}
          stageHint={editingDef.stageHint}
          onStageHintChange={(h) => updateDef(editingDef.key, { stageHint: h })}
          stageWordMin={editingDef.stageWordMin}
          stageWordMax={editingDef.stageWordMax}
          onWordRangeChange={(mn, mx) => updateDef(editingDef.key, { stageWordMin: mn, stageWordMax: mx })}
          onClose={() => setEditingKey(null)}
          onConfirm={(stages) => {
            updateDef(editingDef.key, { stages });
            setEditingKey(null);
          }}
          getActiveEngineConfig={getActiveEngineConfig}
          addLog={addLog}
        />
      )}
    </div>
  );
};

export default CharacterStateConfigPanel;
export { AFFINITY_STATE_DEF };
