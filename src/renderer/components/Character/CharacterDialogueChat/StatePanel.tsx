/**
 * 数值驱动角色状态——右侧面板（Task 8.1）。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 8
 *
 * 展示角色当前各项数值状态：滑杆 + 数字 + 阶段名 + 阶段行为摘要 + 近 20 轮趋势迷你折线。
 * 支持手动编辑（滑杆 / 数字输入），编辑经主进程度量衡无关的「直接设定」持久化
 * （手动编辑是用户的权威意图，不走 AI 标签的 delta 钳制路径，直接落库新值）。
 *
 * 数据来源：
 * - 状态定义（CharacterStateDef[]）：character.getCharacterState(characterCardId)，旧卡回退内置好感度态
 * - 运行时状态（RuntimeState）：characterState.load(chatId, defs)，chatId = deriveChatId(characterCardId, characterCardName)
 */
import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { Slider, InputNumber, Button, Tooltip, Spin, message } from 'antd';
import { UndoOutlined, QuestionCircleOutlined, LineChartOutlined } from '@ant-design/icons';
import { stageIndex, stageOf, getScale } from '@shared/characterState/stageCalc';
import type { CharacterStateDef, RuntimeState, StateHistoryEntry } from '@shared/characterState/types';
// [2026-10-20] 状态变更事件：hooks 中任何状态落库路径（初始化/AI 更新/重置/回退）派发，本面板监听刷新
import { CHARACTER_STATE_UPDATED_EVENT } from './CharacterDialogueChat.hooks';
// [2026-12-18] B-01：会话标识与对话链路同源（角色卡 ID 哈希）
import { deriveSessionChatId, getActiveDialogueSessionId } from '@shared/utils/chatIdentity';
// [2026-12-18] O-10：状态读写收敛到服务封装，不再裸调 window.electronAPI
import { character as characterService, characterState as characterStateService } from '../../../services/characterChatService';
// [2026-12-27] 多会话：订阅当前活动会话，切换后状态面板自动按新 chatId 重载
import { useDialogueSessionStore } from '../../../stores/dialogueSessionStore';
import './StatePanel.css';

interface StatePanelProps {
  /** 角色卡文件路径（characterCardId，可直接用于 character.getCharacterState） */
  characterCardId: string;
  /** 角色卡名称（仅在缺少 characterCardId 时作为 chatId 兜底） */
  characterCardName: string;
}

/** 单键趋势迷你折线（内联 SVG，无外部图表库依赖） */
const TrendSparkline: React.FC<{ history: StateHistoryEntry[]; key: string; min: number; max: number }> = ({ history, key, min, max }) => {
  const points = history.map(h => h.values[key] ?? 0);
  const W = 120;
  const H = 32;
  const PAD = 2;
  if (points.length < 2) {
    return <div className="state-trend-empty">暂无趋势</div>;
  }
  // 数值域按该状态的 [min, max] 映射到画布（对称型 -100~100 / 绝对型 0~200）
  const span = max - min || 1;
  const toX = (i: number) => PAD + (i / (points.length - 1)) * (W - PAD * 2);
  const toY = (v: number) => {
    const clamped = Math.max(min, Math.min(max, v));
    return H - PAD - ((clamped - min) / span) * (H - PAD * 2);
  }
  const path = points.map((v, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(' ');
  // 零基准线仅在对称型（0 落在值域内部）时绘制
  const showZero = min < 0 && max > 0;
  const zeroY = toY(0);
  return (
    <svg className="state-trend-svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
      {showZero && <line x1={PAD} y1={zeroY} x2={W - PAD} y2={zeroY} className="state-trend-zero" />}
      <path d={path} className="state-trend-path" fill="none" />
      {points.map((v, i) => (
        <circle key={i} cx={toX(i)} cy={toY(v)} r={i === points.length - 1 ? 2.2 : 1.2} className="state-trend-dot" />
      ))}
    </svg>
  );
};

const StatePanel: React.FC<StatePanelProps> = ({ characterCardId, characterCardName }) => {
  // [2026-12-27] 多会话：状态按「当前活动会话」隔离读取（会话切换时随 store 变化自动重载）
  const activeSessionId = useDialogueSessionStore(s => s.byCard[characterCardId]?.activeSessionId)
    ?? getActiveDialogueSessionId(characterCardId);
  const chatId = useMemo(
    () => deriveSessionChatId(characterCardId, characterCardName, activeSessionId),
    [characterCardId, characterCardName, activeSessionId]
  );
  const [defs, setDefs] = useState<CharacterStateDef[]>([]);
  const [runtime, setRuntime] = useState<RuntimeState | null>(null);
  const [loading, setLoading] = useState(true);
  // [2026-12-18] O-09：滑块拖动期间的本地预览值（拖动结束 onAfterChange 才真正写 IPC）
  const [dragValues, setDragValues] = useState<Record<string, number>>({});

  const loadAll = useCallback(async () => {
    if (!characterCardId) return;
    setLoading(true);
    try {
      // 1. 读取角色卡状态定义（旧卡回退内置好感度态，数组始终非空）
      const stateDefs = await characterService.getCharacterState(characterCardId);
      const safeDefs = Array.isArray(stateDefs) && stateDefs.length > 0 ? stateDefs : [];
      setDefs(safeDefs);
      // 2. 读取 per-chatId 运行时状态（不存在回退默认值）
      const state = await characterStateService.load(chatId, safeDefs);
      setRuntime(state);
      setDragValues({});
    } catch (err) {
      console.error('[StatePanel] 加载角色状态失败:', err);
      message.error('加载角色状态失败');
    } finally {
      setLoading(false);
    }
  }, [characterCardId, chatId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // [2026-10-20] 状态落库后同步刷新（AI 每轮更新 / 首轮初始化 / 清空重置 / 版本回退）：
  // 面板此前仅在挂载时读取一次，AI 更新数值后页签一直显示旧值。
  // 此处仅静默重拉运行时快照，不切换 loading，避免每轮出现加载闪烁。
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ chatId?: string }>).detail;
      if (detail?.chatId && detail.chatId !== chatId) return;
      characterStateService
        .load(chatId, defs)
        .then((next) => { setRuntime(next); setDragValues({}); })
        .catch((err) => console.warn('[StatePanel] 状态同步刷新失败:', err));
    };
    window.addEventListener(CHARACTER_STATE_UPDATED_EVENT, handler);
    return () => window.removeEventListener(CHARACTER_STATE_UPDATED_EVENT, handler);
  }, [chatId, defs]);

  // 手动编辑：更新本地显示 + 直接落库（用户权威意图，不走 delta 钳制）
  const handleManualSet = useCallback(async (def: CharacterStateDef, value: number) => {
    if (!runtime) return;
    const scale = getScale(def);
    const clamped = Math.max(scale.min, Math.min(scale.max, Math.round(value)));
    const nextValues = { ...runtime.values, [def.key]: clamped };
    const next: RuntimeState = { ...runtime, values: nextValues };
    setRuntime(next); // 乐观更新
    try {
      const saved = await characterStateService.save(next);
      setRuntime(saved);
    } catch (err) {
      console.error('[StatePanel] 保存状态失败:', err);
      message.error('保存状态失败');
      loadAll(); // 回滚重载
    }
  }, [runtime, loadAll]);

  // [2026-12-18] O-09：拖动中只更新本地预览，不调用 IPC；松手后提交一次
  const handleSliderDrag = useCallback((def: CharacterStateDef, raw: number) => {
    const scale = getScale(def);
    const clamped = Math.max(scale.min, Math.min(scale.max, Math.round(raw)));
    setDragValues((prev) => ({ ...prev, [def.key]: clamped }));
  }, []);

  const handleSliderCommit = useCallback((def: CharacterStateDef, raw: number) => {
    setDragValues((prev) => {
      if (!(def.key in prev)) return prev;
      const next = { ...prev };
      delete next[def.key];
      return next;
    });
    void handleManualSet(def, raw);
  }, [handleManualSet]);

  const handleReset = useCallback(async () => {
    if (!characterCardId) return;
    try {
      const reset = await characterStateService.reset(chatId, defs);
      setRuntime(reset);
      setDragValues({});
      message.success('已重置为角色卡默认值');
    } catch (err) {
      console.error('[StatePanel] 重置状态失败:', err);
      message.error('重置状态失败');
    }
  }, [characterCardId, chatId, defs]);

  const history = useMemo(() => runtime?.history ?? [], [runtime]);

  if (loading) {
    return (
      <div className="state-panel">
        <div className="state-panel-title"><LineChartOutlined /> 角色状态</div>
        <div className="state-loading"><Spin size="small" /> 加载中...</div>
      </div>
    );
  }

  if (!runtime || defs.length === 0) {
    return (
      <div className="state-panel">
        <div className="state-panel-title"><LineChartOutlined /> 角色状态</div>
        <div className="state-empty">暂无状态数据</div>
      </div>
    );
  }

  return (
    <div className="state-panel">
      <div className="state-panel-title">
        <LineChartOutlined /> 角色状态
        <Tooltip title="重置为角色卡默认初始值（清空当前对话的运行时状态）">
          <Button
            size="small"
            type="text"
            icon={<UndoOutlined />}
            onClick={handleReset}
            className="state-reset-btn"
          />
        </Tooltip>
      </div>
      <div className="state-panel-hint">
        各状态数值范围不同（对称型 -100~100 / 绝对型如理智 0~200），每状态均分 20 阶段。可手动调整，AI 每轮也会按剧情自动更新。
        <Tooltip title="手动编辑为直接设定（不走单轮 delta 上限）；AI 自动更新受度量衡钳制约束。">
          <QuestionCircleOutlined className="state-help-icon" />
        </Tooltip>
      </div>
      <div className="state-list">
        {defs.map(def => {
          // 拖动期间优先显示本地预览值（committed 值在松手提交后回写）
          const value = dragValues[def.key] ?? runtime.values[def.key] ?? def.defaultValue;
          const scale = getScale(def);
          const stage = stageOf(value, def.stages, scale);
          const stageNo = stageIndex(value, scale);
          return (
            <div key={def.key} className="state-item">
              <div className="state-item-head">
                <span className="state-item-label">
                  {def.label}
                  {def.isBuiltin && <span className="state-builtin-badge">内置</span>}
                </span>
                <span className="state-item-value">{value}</span>
              </div>
              {stage && (
                <div className="state-item-stage">
                  <span className="state-stage-no">阶段 {stageNo}</span>
                  <span className="state-stage-name">{stage.name}</span>
                </div>
              )}
              {stage && (
                <div className="state-item-behavior">{stage.behavior}</div>
              )}
              <div className="state-item-control">
                <Slider
                  min={scale.min}
                  max={scale.max}
                  step={1}
                  value={value}
                  onChange={(v) => handleSliderDrag(def, v)}
                  onChangeComplete={(v) => handleSliderCommit(def, v)}
                  tooltip={{ formatter: (v) => String(v ?? 0) }}
                />
                <InputNumber
                  size="small"
                  min={scale.min}
                  max={scale.max}
                  value={value}
                  onChange={(v) => { if (v !== null && v !== undefined) handleManualSet(def, v); }}
                  className="state-item-input"
                />
              </div>
              <TrendSparkline history={history} key={def.key} min={scale.min} max={scale.max} />
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default StatePanel;
