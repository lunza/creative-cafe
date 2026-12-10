/**
 * 「存为角色卡」弹窗：把 AI 生成的会话内席位一键沉淀到角色卡库。
 *
 * 约束：只展示调用方传入的席位（宿主已过滤掉法官与已有角色卡的席位），
 * 不依赖 store；保存结果通过 `onSaved` 回传，由宿主更新会话。
 */
import React, { useEffect, useState } from 'react';
import { Avatar, Button, Empty, List, Tag, Typography, message } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../../../Common/AppModal';
import type { GroupChatRole } from '../../../../../shared/types/groupChat.types';
import { saveRoleToCard } from '../services/saveRoleToCard';

export interface SaveRoleToCardModalProps {
  open: boolean;
  roles: GroupChatRole[];
  onClose: () => void;
  /** 保存成功：回传席位 id、新角色卡路径与头像 data URL */
  onSaved: (roleId: string, path: string, avatarDataUrl?: string) => void;
}

const HINT_STYLE: React.CSSProperties = {
  marginTop: 8,
  fontSize: 12,
  color: '#8c8c8c',
};

export function SaveRoleToCardModal(props: SaveRoleToCardModalProps): React.ReactElement {
  const { open, roles, onClose, onSaved } = props;
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<string[]>([]);

  // 每次打开重置「已保存」标记，避免上一轮的灰态残留
  useEffect(() => {
    if (open) setSavedIds([]);
  }, [open]);

  const handleSave = async (role: GroupChatRole): Promise<void> => {
    const name = role.displayName || role.characterCardName || '该席位';
    setSavingId(role.id);
    try {
      const result = await saveRoleToCard(role);
      if (!result.success || !result.path) {
        message.error(`保存「${name}」失败：${result.error || '未知错误'}`);
        return;
      }
      setSavedIds((previous) => (previous.includes(role.id) ? previous : [...previous, role.id]));
      onSaved(role.id, result.path, result.avatarDataUrl);
      message.success(`已保存为角色卡「${name}」`);
    } finally {
      setSavingId(null);
    }
  };

  return (
    <Modal
      title="存为角色卡"
      open={open}
      onCancel={onClose}
      footer={[
        <Button key="close" onClick={onClose}>
          关闭
        </Button>,
      ]}
      width={560}
      destroyOnHidden
    >
      {roles.length === 0 ? (
        <Empty description="当前没有可保存的会话内席位" />
      ) : (
        <>
          <List
            dataSource={roles}
            renderItem={(role) => {
              const saved = savedIds.includes(role.id);
              const name = role.displayName || role.characterCardName || '未命名席位';
              return (
                <List.Item
                  actions={[
                    saved ? (
                      <Tag key="saved" color="green" style={{ marginInlineEnd: 0 }}>
                        已保存
                      </Tag>
                    ) : (
                      <Button
                        key="save"
                        size="small"
                        type="primary"
                        loading={savingId === role.id}
                        disabled={savingId !== null && savingId !== role.id}
                        onClick={() => void handleSave(role)}
                      >
                        保存
                      </Button>
                    ),
                  ]}
                >
                  <List.Item.Meta
                    avatar={
                      <Avatar src={role.avatarDataUrl} style={{ background: role.color }}>
                        {name.slice(0, 1).toUpperCase()}
                      </Avatar>
                    }
                    title={
                      <span>
                        {name}
                        {(role.tags || []).slice(0, 3).map((tag) => (
                          <Tag key={tag} style={{ marginInlineStart: 6 }}>
                            {tag}
                          </Tag>
                        ))}
                      </span>
                    }
                    description={
                      <Typography.Text type="secondary" ellipsis>
                        {role.personality || role.characterCardContent || '暂无角色描述'}
                      </Typography.Text>
                    }
                  />
                </List.Item>
              );
            }}
          />
          <div style={HINT_STYLE}>
            保存后可在「角色管理」中补充头像与更多设定；角色卡图片暂以角色色占位图代替。
          </div>
        </>
      )}
    </Modal>
  );
}

export default SaveRoleToCardModal;
