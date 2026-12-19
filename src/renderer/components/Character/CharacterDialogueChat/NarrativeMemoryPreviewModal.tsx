/**
 * 叙事记忆预览弹窗（[2026-12-04] Spec: refactor-memory-table-to-narrative-timeline）
 *
 * 用途：让用户在不开启对话的情况下，直接看到当前会话已经记住了什么（只读）：
 *  - 事实档案 / 剧情时间线 / 分层摘要 / 当前注入 token 估算
 *
 * [2026-12-16] 内容视图已抽到 `MemoryChat/NarrativeMemoryView`，与「记忆中心 · 叙事记忆」页共用；
 * 本文件仅保留弹窗外壳与刷新/关闭操作（只读，管理操作在记忆中心提供）。
 */
import React, { useState } from 'react';
import { Button } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
// [2026-11-21] 统一弹窗基座：只有按钮能关闭（遮罩/Esc 不关闭）
import { AppModal as Modal } from '../../Common/AppModal';
import NarrativeMemoryView from '../../MemoryChat/NarrativeMemoryView';

export interface NarrativeMemoryPreviewModalProps {
  open: boolean;
  onClose: () => void;
  /** 与对话链路一致的 chatId（deriveChatId(characterCardId)） */
  chatId: string;
  /** 「自动记录记忆（每轮）」是否开启；关闭时给出明确提示，避免误以为功能坏了 */
  autoOrganize?: boolean;
}

const NarrativeMemoryPreviewModal: React.FC<NarrativeMemoryPreviewModalProps> = ({
  open,
  onClose,
  chatId,
  autoOrganize,
}) => {
  const [refreshToken, setRefreshToken] = useState(0);

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title="叙事记忆预览"
      width={720}
      footer={[
        <Button
          key="reload"
          size="small"
          icon={<ReloadOutlined />}
          onClick={() => setRefreshToken((n) => n + 1)}
        >
          刷新
        </Button>,
        <Button key="close" type="primary" size="small" onClick={onClose}>
          关闭
        </Button>,
      ]}
    >
      {open && (
        <NarrativeMemoryView
          chatId={chatId}
          autoOrganize={autoOrganize}
          refreshToken={refreshToken}
        />
      )}
    </Modal>
  );
};

export default NarrativeMemoryPreviewModal;
