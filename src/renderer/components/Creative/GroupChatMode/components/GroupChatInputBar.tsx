import React, { useState } from 'react';
import { Button, Input } from 'antd';
import { SendOutlined } from '@ant-design/icons';

/**
 * 用户介入输入条。
 * Spec: add-group-chat-mode / Task 4.4
 */

export interface GroupChatInputBarProps {
  userName: string;
  disabled?: boolean;
  onSend: (content: string) => void;
}

const { TextArea } = Input;

export const GroupChatInputBar: React.FC<GroupChatInputBarProps> = ({ userName, disabled, onSend }) => {
  const [value, setValue] = useState('');

  const submit = () => {
    const text = value.trim();
    if (!text || disabled) return;
    onSend(text);
    setValue('');
  };

  return (
    <div className="gc-input-bar">
      <TextArea
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder={`以「${userName}」的身份介入对话（Enter 发送，Shift+Enter 换行）`}
        autoSize={{ minRows: 1, maxRows: 5 }}
        disabled={disabled}
        onPressEnter={(event) => {
          if (!event.shiftKey) {
            event.preventDefault();
            submit();
          }
        }}
      />
      <Button type="primary" icon={<SendOutlined />} onClick={submit} disabled={disabled || !value.trim()}>
        发送
      </Button>
    </div>
  );
};
