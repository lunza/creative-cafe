import React from 'react';
import { Checkbox } from 'antd';
import type {
  GroupChatSession,
  GroupChatTrpgRolePermission,
} from '../../../../../shared/types/groupChat.types';
import { getTrpgRolePermission } from '../../../../../shared/types/groupChat.types';
import { useGroupChatSessionStore } from '../stores/useGroupChatSessionStore';

/**
 * 跑团分角色权限：可私聊 / 可隐藏行动 / 可接收定向信息。
 * Spec: refactor-group-chat-to-trpg-mode / Task 5.2
 */

const PERMISSION_FIELDS: Array<{ key: keyof GroupChatTrpgRolePermission; label: string }> = [
  { key: 'canWhisper', label: '可私聊' },
  { key: 'canHideAction', label: '可隐藏行动' },
  { key: 'canReceiveDirected', label: '可接收定向信息' },
];

export interface TrpgRolePermissionPanelProps {
  session: GroupChatSession;
}

export const TrpgRolePermissionPanel: React.FC<TrpgRolePermissionPanelProps> = ({ session }) => {
  const patchConfig = useGroupChatSessionStore((state) => state.patchConfig);
  const players = session.cast.filter((role) => role.kind !== 'judge');

  const togglePermission = (
    roleId: string,
    key: keyof GroupChatTrpgRolePermission,
    checked: boolean
  ) => {
    patchConfig({
      trpg: {
        ...session.config.trpg,
        rolePermissions: {
          ...session.config.trpg.rolePermissions,
          [roleId]: { ...getTrpgRolePermission(session, roleId), [key]: checked },
        },
      },
    });
  };

  return (
    <div className="gc-trpg-perm">
      {players.length === 0 && <p className="gc-config-tip">当前没有玩家席位。</p>}
      {players.map((role) => {
        const permission = getTrpgRolePermission(session, role.id);
        return (
          <div key={role.id} className="gc-trpg-perm-row">
            <span className="gc-trpg-perm-name" style={{ color: role.color }}>
              {role.displayName}
              {!role.enabled && <span className="gc-config-section-hint">停用</span>}
            </span>
            <div className="gc-trpg-perm-checks">
              {PERMISSION_FIELDS.map((field) => (
                <Checkbox
                  key={field.key}
                  checked={permission[field.key]}
                  onChange={(event) => togglePermission(role.id, field.key, event.target.checked)}
                >
                  {field.label}
                </Checkbox>
              ))}
            </div>
          </div>
        );
      })}
      <p className="gc-trpg-perm-note">
        信息隔离是硬性约束：只能调整各席位的跑团权限，无法关闭隔离本身。
      </p>
    </div>
  );
};
