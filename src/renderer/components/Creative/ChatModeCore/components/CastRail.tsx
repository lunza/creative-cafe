import React from 'react';
import { Avatar, Progress, Tag, Tooltip } from 'antd';

/**
 * 角色栏（CastRail）：纵向席位列表 + 状态条。
 * Spec: redesign-trpg-optimal-architecture / Task 3.2，交互依据 spec 9.1 / 9.2。
 *
 * 约束：仅接收 props，不依赖 zustand store / electronAPI / domain 模块；
 * 全部样式走 inline style，不新建 CSS 文件。
 */

/** 单条角色状态值（如 HP / 好感）。 */
export interface CastStateValue {
  key: string;
  label: string;
  value: number;
  min?: number;
  max?: number;
  /**
   * [2026-11-09] 当前值所属的阶段名（角色卡 20 档阶段定义）。
   * 角色状态栏用它把「数值」翻译成人能懂的处境，与提示词注入的阶段行为同源。
   */
  stageName?: string;
}

/** 席位本轮的参与状态。 */
export type CastSeatStatus = 'idle' | 'pending' | 'declared' | 'absent' | 'disabled' | 'failed';

/**
 * [2026-11-09] 法官席位的职责状态。
 *
 * 用户明确：法官是旁白角色，**仅负责每轮播报或统计，不参与跑团剧情**。
 * 1. 它不是玩家，没有「申报」这回事，因此必须用独立的语义展示，
 *    否则工作台会把它画成和角色一样、挂着「待机/等待中」的普通成员（用户截图即此现象）；
 * 2. 每轮结束时播报局势变化与结算结果；
 * 3. 不替角色行动、不替角色说话、不推动剧情走向。
 */
export type CastJudgeStatus = 'standby' | 'reporting' | 'observed';

/** 角色栏席位条目。 */
export interface CastRoleItem {
  roleId: string;
  displayName: string;
  avatarDataUrl?: string;
  enabled: boolean;
  isJudge?: boolean;
  /** [2026-11-09] 法官专用职责状态；`isJudge` 且未传时按 `standby` 展示 */
  judgeStatus?: CastJudgeStatus;
  status: CastSeatStatus;
  /** 仅在该席位允许展示时由调用方传入；非上帝视角下调用方只会传当前角色的状态 */
  stateValues: CastStateValue[];
}

export interface CastRailProps {
  roles: CastRoleItem[];
  selectedRoleId?: string;
  onSelectRole?: (roleId: string) => void;
  /** 非上帝视角：状态条只显示 selectedRoleId 的；上帝视角显示全部 */
  godMode?: boolean;
}

/** 状态 → 中文标签 + 徽标样式。 */
const STATUS_META: Record<CastSeatStatus, { label: string; color: string; icon: string }> = {
  idle: { label: '待机', color: 'default', icon: '·' },
  pending: { label: '等待中', color: 'default', icon: '…' },
  declared: { label: '已申报', color: 'green', icon: '✓' },
  absent: { label: '本轮未响应', color: 'orange', icon: '!' },
  disabled: { label: '已禁用', color: 'default', icon: '×' },
  failed: { label: '连续失败已停用', color: 'red', icon: '×' },
};

/** 法官席位金色（与 spec 9.2「裁决（金）」同一色系）。 */
const JUDGE_GOLD = '#c9a227';

/**
 * [2026-11-09] 法官职责状态 → 中文标签 + 徽标样式。
 * 文案刻意避开「待机 / 等待中 / 已申报」这类玩家语义，明确法官只播报、不参与剧情。
 */
const JUDGE_STATUS_META: Record<CastJudgeStatus, { label: string; color: string; icon: string }> = {
  standby: { label: '旁白 · 只播报结算', color: 'default', icon: '◐' },
  reporting: { label: '结算播报中', color: 'gold', icon: '…' },
  observed: { label: '本轮已播报', color: 'gold', icon: '✓' },
};

/** 法官职责的 Tooltip 说明（与 JUDGE_STATUS_META 同源，避免两处漂移）。 */
export const JUDGE_ROLE_TOOLTIP = '法官是旁白角色：只负责每轮播报与统计结算，不参与跑团剧情。';

/** 纯函数：状态 → 中文标签。 */
export function getSeatStatusLabel(status: CastSeatStatus): string {
  return STATUS_META[status].label;
}

/** [2026-11-09] 纯函数：法官职责状态 → 中文标签（缺省按 standby）。 */
export function getJudgeStatusLabel(status?: CastJudgeStatus): string {
  return JUDGE_STATUS_META[status ?? 'standby'].label;
}

/**
 * 纯函数：状态值 → 0-100 百分比。
 * 处理 min/max 缺省（0/100）、min === max 除零、越界夹紧。
 */
export function getStatePercent(value: CastStateValue): number {
  const min = value.min ?? 0;
  const max = value.max ?? 100;
  const span = max - min;
  if (!Number.isFinite(span) || span <= 0) return 0;
  const percent = ((value.value - min) / span) * 100;
  if (!Number.isFinite(percent)) return 0;
  return Math.min(100, Math.max(0, Math.round(percent)));
}

/** 单席位渲染（内部组件，避免主组件过长）。 */
const CastSeatRow: React.FC<{
  role: CastRoleItem;
  selected: boolean;
  godMode: boolean;
  onSelectRole?: (roleId: string) => void;
}> = ({ role, selected, godMode, onSelectRole }) => {
  const meta = STATUS_META[role.status];
  // [2026-11-09] 法官走独立语义：它不是玩家，不显示申报/待机，也不展示角色状态条
  const judgeMeta = role.isJudge ? JUDGE_STATUS_META[role.judgeStatus ?? 'standby'] : undefined;
  const inactive = !role.isJudge && (role.status === 'absent' || role.status === 'disabled' || role.status === 'failed');
  // 非上帝视角只看当前角色的状态，避免向玩家泄漏他人数值
  const showStates = !role.isJudge && (godMode || selected);
  const badge = judgeMeta ?? meta;

  return (
    <div
      onClick={() => onSelectRole?.(role.roleId)}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 8,
        padding: '8px 10px',
        borderRadius: 8,
        cursor: 'pointer',
        border: `1px solid ${selected ? '#6366f1' : 'var(--border-base, rgba(0, 0, 0, 0.06))'}`,
        borderLeft: role.isJudge ? `3px solid ${JUDGE_GOLD}` : undefined,
        background: selected ? 'rgba(99, 102, 241, 0.08)' : 'var(--bg-container, #ffffff)',
        opacity: inactive ? 0.55 : 1,
        transition: 'background 0.15s',
      }}
    >
      <Avatar
        size={34}
        src={role.avatarDataUrl}
        style={{ flexShrink: 0, background: role.isJudge ? JUDGE_GOLD : '#6366f1' }}
      >
        {role.displayName.slice(0, 1).toUpperCase()}
      </Avatar>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span
            style={{
              fontWeight: 600,
              fontSize: 13,
              color: 'var(--text-heading, #262626)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {role.displayName}
          </span>
          {role.isJudge && (
            <Tag color="gold" style={{ marginInlineEnd: 0 }}>
              法官
            </Tag>
          )}
          <Tag color={badge.color} style={{ marginInlineEnd: 0 }}>
            {`${badge.icon} ${judgeMeta ? getJudgeStatusLabel(role.judgeStatus) : getSeatStatusLabel(role.status)}`}
          </Tag>
        </div>

        {showStates && role.stateValues.length > 0 && (
          <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column', gap: 2 }}>
            {role.stateValues.map((stateValue, index) => (
              <div key={`${stateValue.key}-${index}`} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span
                  style={{ fontSize: 11, color: 'var(--text-secondary, #8c8c8c)', minWidth: 56 }}
                  title={stateValue.stageName ? `当前阶段：${stateValue.stageName}` : undefined}
                >
                  {stateValue.label}
                </span>
                <Progress
                  percent={getStatePercent(stateValue)}
                  showInfo
                  format={() => String(stateValue.value)}
                  size="small"
                  style={{ flex: 1, margin: 0 }}
                />
                {/* [2026-11-09] 阶段名：把数值翻译成处境（与提示词侧 buildStateBlock 同源） */}
                {stateValue.stageName && (
                  <span
                    style={{
                      fontSize: 11,
                      color: 'var(--text-tertiary, #a6a6a6)',
                      maxWidth: 88,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={stateValue.stageName}
                  >
                    {stateValue.stageName}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}

        {/* [2026-11-09] 有状态定义但没有值：显式提示，避免「状态栏不见了」被误判为功能缺失 */}
        {showStates && !role.isJudge && role.stateValues.length === 0 && (
          <div style={{ marginTop: 4, fontSize: 11, color: 'var(--text-tertiary, #a6a6a6)' }}>
            无状态定义
          </div>
        )}
      </div>
    </div>
  );
};

/** 角色栏：纵向席位列表，法官高亮、失效席位灰显并给出原因。 */
export function CastRail({ roles, selectedRoleId, onSelectRole, godMode = false }: CastRailProps): React.ReactElement {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {roles.map((role) => {
        const inactive =
          !role.isJudge &&
          (role.status === 'absent' || role.status === 'disabled' || role.status === 'failed');
        // [2026-11-09] 法官常驻提示职责边界，避免被误读为参与剧情的角色
        const tip = role.isJudge
          ? `${JUDGE_ROLE_TOOLTIP}${getJudgeStatusLabel(role.judgeStatus)}`
          : inactive
            ? getSeatStatusLabel(role.status)
            : undefined;
        return (
          <Tooltip key={role.roleId} title={tip}>
            <div>
              <CastSeatRow
                role={role}
                selected={role.roleId === selectedRoleId}
                godMode={godMode}
                onSelectRole={onSelectRole}
              />
            </div>
          </Tooltip>
        );
      })}
    </div>
  );
}

export default CastRail;
