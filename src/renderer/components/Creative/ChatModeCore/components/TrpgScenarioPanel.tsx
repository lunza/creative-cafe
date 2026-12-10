/**
 * [2026-11-09] v3 会话的「跑团设定」面板（只依赖 v3 配置模型）。
 *
 * 背景：v3 工作台（跑团 / 剧本）此前**没有任何配置入口**，用户无法填写跑团规则；
 * 而直接复用 v2 的 `GroupChatConfigPanel` 会在 v3 会话上抛
 * `Cannot read properties of undefined (reading 'scene')`（它读 v2 专有的 `config.rules`），
 * 实测会导致整棵 React 树卸载。
 *
 * 边界：本面板只读写 `session.config.trpg` 的 v3 字段，不碰 v2 结构；
 * 改动直接写进 `useGroupChatSessionStore` 并落盘（与其他配置面板一致）。
 */
import React from 'react';
import { Divider, Input, InputNumber, Switch, Typography } from 'antd';
import type { ChatSessionV3 } from '../../../../../shared/types/chatMode.types';
import { useGroupChatSessionStore } from '../../GroupChatMode/stores/useGroupChatSessionStore';

const { Text } = Typography;
const { TextArea } = Input;

export interface TrpgScenarioPanelProps {
  session: ChatSessionV3;
}

/** 小节标题。 */
function Section({ title, hint }: { title: string; hint?: string }): React.ReactElement {
  return (
    <div style={{ marginBottom: 8 }}>
      <Text strong>{title}</Text>
      {hint ? (
        <div>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {hint}
          </Text>
        </div>
      ) : null}
    </div>
  );
}

export function TrpgScenarioPanel({ session }: TrpgScenarioPanelProps): React.ReactElement {
  const trpg = session.config.trpg;

  /** 写入 v3 trpg 配置并落盘。 */
  const patch = (changes: Partial<NonNullable<ChatSessionV3['config']['trpg']>>): void => {
    const store = useGroupChatSessionStore.getState();
    store.patchSession((raw) => ({
      ...raw,
      config: {
        ...raw.config,
        trpg: {
          ...(raw.config.trpg ?? {}),
          ...changes,
        },
      },
      updatedAt: Date.now(),
    }));
    void store.saveNow();
  };

  if (session.mode !== 'trpg') {
    return (
      <Text type="secondary">
        当前不是跑团模式。切换到跑团模式后可在这里填写设定与规则。
      </Text>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Section
        title="跑团设定与规则"
        hint="逐字加入法官与每个角色的提示词；填了之后整局玩法以它为准（背景、规则、属性、地点、NPC、禁止事项、结算表字段都可写）"
      />
      <TextArea
        rows={16}
        placeholder={'把完整设定粘进来，例如：\n背景故事 / 游戏规则 / 属性说明 / 地点与设施 / NPC 名单 / 禁止事项 / 每轮需要输出的结算表字段'}
        value={trpg?.scenarioRules ?? ''}
        onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => patch({ scenarioRules: event.target.value })}
      />

      <Divider style={{ margin: '8px 0' }} />

      <Section title="整局轮次上限" hint="留空 = 不限（由规则自行约定结束条件）" />
      <InputNumber
        min={1}
        max={9999}
        placeholder="不限"
        style={{ width: 160 }}
        value={typeof trpg?.totalRounds === 'number' ? trpg.totalRounds : undefined}
        onChange={(value) => patch({ totalRounds: value === null || value === undefined ? null : Number(value) })}
      />

      <Section
        title="允许绝望类表达"
        hint="关闭后，法官与角色公开文本里的「绝望 / 走投无路」等措辞会被代码层改写"
      />
      <Switch
        checked={trpg?.allowDespair !== false}
        onChange={(checked) => patch({ allowDespair: checked })}
      />

      <Divider style={{ margin: '8px 0' }} />

      <Section
        title="默认申报可见性"
        hint="公开：其他角色也能看到本轮申报（剧情更容易互相咬合）；私密：仅申报者本人与法官可见，其他角色看不到（各自的行动互相保密）"
      />
      <Switch
        checked={trpg?.defaultDeclarationVisibility === 'public'}
        checkedChildren="公开"
        unCheckedChildren="私密（作者+法官）"
        onChange={(checked) => patch({ defaultDeclarationVisibility: checked ? 'public' : 'judge' })}
      />
      <Text type="secondary" style={{ fontSize: 12 }}>
        私密模式下，角色自己的申报与对应裁决仍然对自己可见（否则无法连贯行动），但不会出现在其他角色的上下文里。
      </Text>
    </div>
  );
}

export default TrpgScenarioPanel;
