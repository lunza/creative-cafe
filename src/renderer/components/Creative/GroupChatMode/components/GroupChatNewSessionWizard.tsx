import React, { useEffect, useMemo, useState } from 'react';
import { Button, Card, Checkbox, Collapse, Form, Input, InputNumber, Segmented, Select, Space, Tag, Typography, message } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../../../Common/AppModal';
import type {
  GroupChatGeneratedMode,
  GroupChatGeneratedSetup,
  GroupChatGeneratedStateDef,
} from '../../../../../shared/types/groupChat.types';
import { useDataStore } from '../../../../stores/dataStore';
import { useWorldBookStore } from '../../../../stores/worldBookStore';
import {
  createGeneratedGroupChatSession,
  createGroupChatSession,
} from '../services/castFactory';
import { useGroupChatSessionStore } from '../stores/useGroupChatSessionStore';

/**
 * 新建群聊向导：两条创建路径。
 * - 选择角色卡：既有行为（≥2 张角色卡 + 场景 / 目标 / 规则）；
 * - AI 生成设定：输入一段描述，由 AI 判定模式并生成规则、法官、角色与大纲。
 * Spec: add-group-chat-mode / Task 4.2；描述驱动生成见 redesign-trpg-optimal-architecture。
 */

interface GroupChatNewSessionWizardProps {
  open: boolean;
  onClose: () => void;
}

/** 创建方式。 */
type WizardSource = 'cards' | 'ai';

interface FormValues {
  title: string;
  userName: string;
  characterPaths: string[];
  scene: string;
  globalGoal: string;
  globalRules: string;
  boundaries: string;
  aiDescription: string;
  aiRoleCount: number;
  /** AI 生成设定：参考角色卡（PNG 路径） */
  referenceCharacterPaths?: string[];
  /** AI 生成设定：参考世界书（JSON 路径） */
  referenceWorldBookPaths?: string[];
  /** AI 生成设定：目标模式偏好 */
  modePreference?: 'auto' | 'trpg' | 'script' | 'free';
}

const { TextArea } = Input;

const MODE_LABELS: Record<GroupChatGeneratedMode, string> = {
  free: '自由群聊',
  script: '剧本',
  trpg: '跑团',
};

const MODE_COLORS: Record<GroupChatGeneratedMode, string> = {
  free: 'default',
  script: 'blue',
  trpg: 'gold',
};

const MODE_OPTIONS = [
  { label: '选择角色卡', value: 'cards' },
  { label: 'AI 生成设定', value: 'ai' },
];

const ROLE_COUNT_OPTIONS = [2, 3, 4, 5, 6].map((value) => ({
  value,
  label: `${value} 名`,
}));

/** AI 生成设定的目标模式偏好（用户选择卡/世界书但没写描述时，用它兜住模式） */
const MODE_PREFERENCE_OPTIONS = [
  { value: 'auto', label: '自动判定' },
  { value: 'trpg', label: '跑团' },
  { value: 'script', label: '剧本' },
  { value: 'free', label: '自由群聊' },
];

const SECTION_LABEL_STYLE: React.CSSProperties = {
  fontSize: 12,
  color: '#8c8c8c',
  marginBottom: 4,
};

export const GroupChatNewSessionWizard: React.FC<GroupChatNewSessionWizardProps> = ({
  open,
  onClose,
}) => {
  const [form] = Form.useForm<FormValues>();
  const [source, setSource] = useState<WizardSource>('cards');
  const [generated, setGenerated] = useState<GroupChatGeneratedSetup | null>(null);
  const [generating, setGenerating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const characters = useDataStore((state) => state.characters);
  const charactersLoading = useDataStore((state) => state.loading);
  const fetchCharacters = useDataStore((state) => state.fetchCharacters);
  // [2026-12-04] AI 生成设定时可选择世界书作为世界观依据
  const worldBooks = useWorldBookStore((state) => state.worldBooks);
  const worldBooksLoading = useWorldBookStore((state) => state.loading);
  const fetchWorldBooks = useWorldBookStore((state) => state.fetchWorldBooks);
  const addSession = useGroupChatSessionStore((state) => state.addSession);
  const hasFetchedRef = React.useRef(false);
  const hasFetchedWorldBooksRef = React.useRef(false);
  const watchedDescription = Form.useWatch('aiDescription', form);
  const watchedRefCards = Form.useWatch('referenceCharacterPaths', form);
  const watchedRefBooks = Form.useWatch('referenceWorldBookPaths', form);

  useEffect(() => {
    if (open && !hasFetchedRef.current && !charactersLoading && characters.length === 0) {
      hasFetchedRef.current = true;
      void fetchCharacters();
    }
    if (open && !hasFetchedWorldBooksRef.current && !worldBooksLoading) {
      hasFetchedWorldBooksRef.current = true;
      void fetchWorldBooks();
    }
  }, [open, characters.length, charactersLoading, fetchCharacters, worldBooksLoading, fetchWorldBooks]);

  // 关闭后清空上一轮的生成结果与路径，避免下次打开看到旧内容
  useEffect(() => {
    if (!open) {
      setGenerated(null);
      setSource('cards');
      form.resetFields();
    }
  }, [open, form]);

  const options = useMemo(
    () =>
      characters.map((character) => ({
        value: character.path,
        label: character.characterName || character.name,
      })),
    [characters]
  );

  const worldBookOptions = useMemo(
    () => worldBooks.map((book) => ({ value: book.path, label: book.name })),
    [worldBooks]
  );

  // 描述可留空：只要选了角色卡或世界书就允许生成
  const canGenerate =
    Boolean((watchedDescription || '').trim()) ||
    (watchedRefCards?.length ?? 0) > 0 ||
    (watchedRefBooks?.length ?? 0) > 0;

  /** 人工审核：更新生成结果里某个角色的状态定义 */
  const updateRoleStateDef = (
    roleIndex: number,
    defIndex: number,
    patch: Partial<GroupChatGeneratedStateDef>
  ): void => {
    setGenerated((previous) => {
      if (!previous) return previous;
      return {
        ...previous,
        roles: previous.roles.map((role, ri) =>
          ri !== roleIndex
            ? role
            : {
                ...role,
                stateDefs: role.stateDefs.map((def, di) =>
                  di !== defIndex ? def : { ...def, ...patch }
                ),
              }
        ),
      };
    });
  };

  const resetAndClose = (): void => {
    form.resetFields();
    setGenerated(null);
    setSource('cards');
    onClose();
  };

  const handleGenerate = async (): Promise<void> => {
    let values: Partial<FormValues>;
    try {
      values = await form.validateFields(['aiRoleCount']);
    } catch {
      return; // 表单校验失败已由 antd 展示
    }

    const description = (form.getFieldValue('aiDescription') as string | undefined)?.trim() || '';
    const referenceCharacterPaths = (form.getFieldValue('referenceCharacterPaths') as string[] | undefined) ?? [];
    const referenceWorldBookPaths = (form.getFieldValue('referenceWorldBookPaths') as string[] | undefined) ?? [];
    if (!description && referenceCharacterPaths.length === 0 && referenceWorldBookPaths.length === 0) {
      message.warning('请输入描述，或至少选择一个角色卡 / 世界书');
      return;
    }

    setGenerating(true);
    try {
      const result = await window.electronAPI.groupChat.generateSetup({
        description,
        userName:
          (form.getFieldValue('userName') as string | undefined)?.trim() || 'User',
        roleCount: values.aiRoleCount || 4,
        referenceCharacterPaths,
        referenceWorldBookPaths,
        modePreference: (form.getFieldValue('modePreference') as FormValues['modePreference']) || 'auto',
      });

      if (!result.success || !result.setup) {
        message.error(result.error || '生成设定失败，请稍后重试');
        return;
      }
      setGenerated(result.setup);
      message.success(`已生成${MODE_LABELS[result.setup.mode]}设定，可在下方预览后创建`);
    } catch (error) {
      message.error(`生成设定失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setGenerating(false);
    }
  };

  const handleSubmit = async (): Promise<void> => {
    let values: FormValues;
    try {
      values = await form.validateFields();
    } catch (error) {
      if (error && typeof error === 'object' && 'errorFields' in error) return; // 表单校验失败
      throw error;
    }

    setSubmitting(true);
    try {
      if (source === 'cards') {
        const session = await createGroupChatSession({
          title: values.title,
          scene: values.scene || '',
          globalGoal: values.globalGoal || '',
          userName: values.userName || 'User',
          characterPaths: values.characterPaths,
        });
        session.config.rules.globalRules = values.globalRules || '';
        session.config.rules.boundaries = values.boundaries || '';
        await addSession(session);
        message.success('群聊已创建');
      } else {
        if (!generated) {
          message.warning('请先生成设定');
          return;
        }
        const session = await createGeneratedGroupChatSession({
          setup: { ...generated, title: generated.title.trim() || '新的群聊' },
          userName: values.userName || 'User',
        });
        await addSession(session);
        message.success(`已创建${MODE_LABELS[generated.mode]}会话`);
      }
      resetAndClose();
    } catch (error) {
      message.error(`创建群聊失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title="新建群聊"
      open={open}
      onCancel={onClose}
      okText="创建"
      cancelText="取消"
      confirmLoading={submitting}
      okButtonProps={{ disabled: source === 'ai' && !generated }}
      onOk={() => void handleSubmit()}
      width={680}
      destroyOnHidden
    >
      <Segmented
        block
        style={{ marginBottom: 12 }}
        value={source}
        options={MODE_OPTIONS}
        onChange={(value) => setSource(value as WizardSource)}
      />

      <Form form={form} layout="vertical" initialValues={{ userName: 'User', aiRoleCount: 4, modePreference: 'auto' }}>
        {source === 'cards' ? (
          <>
            <Form.Item
              name="title"
              label="会话标题"
              rules={[{ required: true, message: '请输入会话标题' }]}
            >
              <Input placeholder="例如：雨夜咖啡馆的三人局" maxLength={40} />
            </Form.Item>

            <Form.Item
              name="characterPaths"
              label="参与角色卡（至少 2 个）"
              rules={[
                { required: true, message: '请选择至少 2 个角色' },
                {
                  validator: (_, value: string[]) =>
                    Array.isArray(value) && value.length >= 2
                      ? Promise.resolve()
                      : Promise.reject(new Error('群聊至少需要 2 个角色')),
                },
              ]}
            >
              <Select
                mode="multiple"
                showSearch
                optionFilterProp="label"
                placeholder="选择角色卡"
                loading={charactersLoading}
                options={options}
                maxTagCount={6}
              />
            </Form.Item>

            <Form.Item name="userName" label="你的身份名（用于点名与 {{user}} 替换）">
              <Input placeholder="User" maxLength={20} />
            </Form.Item>

            <Form.Item name="scene" label="场景设定">
              <TextArea rows={2} placeholder="时间、地点、氛围、开场情境" maxLength={600} />
            </Form.Item>

            <Form.Item name="globalGoal" label="全局任务目标">
              <TextArea
                rows={2}
                placeholder="所有角色共同推进的目标（可留空，由角色关系自然驱动）"
                maxLength={600}
              />
            </Form.Item>

            <Form.Item name="globalRules" label="全局对话规则（每行一条）">
              <TextArea rows={3} placeholder="例如：不得擅自离场；每轮只推进一个小事件" />
            </Form.Item>

            <Form.Item name="boundaries" label="剧情边界（最高优先级）">
              <TextArea rows={2} placeholder="禁止出现的内容 / 不可跨越的剧情红线" />
            </Form.Item>
          </>
        ) : (
          <>
            <Form.Item
              name="aiDescription"
              label="描述你想要的跑团 / 剧本（可留空）"
              extra="描述可留空：只选角色卡 / 世界书也能生成。AI 会自动判断跑团、剧本还是自由群聊，并生成规则、法官、参与角色与大纲。"
            >
              <TextArea
                rows={4}
                maxLength={1600}
                showCount
                placeholder="例如：三个调查员在 1920 年代的阿卡姆调查一起失踪案，风格偏克苏鲁，重视理智与线索，希望有守秘人主持，每轮需要掷骰判定。"
              />
            </Form.Item>

            <Form.Item
              name="referenceCharacterPaths"
              label="参考角色卡（可选，最多 6 个）"
              extra="选中后这些角色会作为固定成员进入设定，姓名与核心设定不会被改写。"
            >
              <Select
                mode="multiple"
                showSearch
                allowClear
                optionFilterProp="label"
                placeholder="选择角色卡作为参团角色"
                loading={charactersLoading}
                options={options}
                maxTagCount={6}
              />
            </Form.Item>

            <Form.Item
              name="referenceWorldBookPaths"
              label="参考世界书（可选，最多 3 本）"
              extra="世界书提供世界观、地点、组织、NPC 与规则，AI 会以此为准生成剧本或跑团。"
            >
              <Select
                mode="multiple"
                showSearch
                allowClear
                optionFilterProp="label"
                placeholder="选择世界书作为设定依据"
                loading={worldBooksLoading}
                options={worldBookOptions}
                maxTagCount={3}
              />
            </Form.Item>

            <Form.Item name="modePreference" label="目标模式">
              <Select options={MODE_PREFERENCE_OPTIONS} />
            </Form.Item>

            <Form.Item name="aiRoleCount" label="期望参与角色数">
              <Select options={ROLE_COUNT_OPTIONS} />
            </Form.Item>

            <Form.Item name="userName" label="你的身份名（用于点名与 {{user}} 替换）">
              <Input placeholder="User" maxLength={20} />
            </Form.Item>

            <Space style={{ marginBottom: 12 }}>
              <Button type="primary" loading={generating} disabled={!canGenerate} onClick={() => void handleGenerate()}>
                {generated ? '重新生成设定' : '生成设定'}
              </Button>
              {generated ? (
                <Typography.Text type="secondary">
                  {`已生成：${MODE_LABELS[generated.mode]}`}
                </Typography.Text>
              ) : null}
            </Space>

            {generated ? (
              <Card size="small" style={{ marginBottom: 12 }}>
                <Space wrap size={6} style={{ marginBottom: 8 }}>
                  <Tag color={MODE_COLORS[generated.mode]}>{MODE_LABELS[generated.mode]}</Tag>
                  {generated.mode === 'trpg' ? (
                    <Tag color="gold">
                      {`法官 · ${generated.judge.displayName || generated.judge.name}`}
                    </Tag>
                  ) : null}
                  <Tag>{`角色 ${generated.roles.length} 名`}</Tag>
                  {generated.mode === 'script' ? (
                    <Tag>{`大纲 ${generated.outline.length} 节`}</Tag>
                  ) : null}
                </Space>

                <div style={{ marginBottom: 8 }}>
                  <div style={SECTION_LABEL_STYLE}>会话标题</div>
                  <Input
                    value={generated.title}
                    maxLength={40}
                    onChange={(event) =>
                      setGenerated((previous) =>
                        previous ? { ...previous, title: event.target.value } : previous
                      )
                    }
                  />
                </div>

                {generated.scene ? (
                  <div style={{ marginBottom: 6 }}>
                    <Typography.Text type="secondary">场景：</Typography.Text>
                    <Typography.Text>{generated.scene}</Typography.Text>
                  </div>
                ) : null}
                {generated.globalGoal ? (
                  <div style={{ marginBottom: 6 }}>
                    <Typography.Text type="secondary">目标：</Typography.Text>
                    <Typography.Text>{generated.globalGoal}</Typography.Text>
                  </div>
                ) : null}
                {generated.globalRules ? (
                  <div style={{ marginBottom: 6 }}>
                    <Typography.Text type="secondary">规则：</Typography.Text>
                    <Typography.Text>{generated.globalRules}</Typography.Text>
                  </div>
                ) : null}
                {generated.boundaries ? (
                  <div style={{ marginBottom: 6 }}>
                    <Typography.Text type="secondary">边界：</Typography.Text>
                    <Typography.Text>{generated.boundaries}</Typography.Text>
                  </div>
                ) : null}

                <div style={{ ...SECTION_LABEL_STYLE, marginTop: 8 }}>参与角色</div>
                <Space direction="vertical" size={4} style={{ width: '100%' }}>
                  {generated.roles.map((role, index) => (
                    <div key={`${role.name}-${index}`} style={{ fontSize: 13 }}>
                      <Typography.Text strong>
                        {role.displayName || role.name}
                      </Typography.Text>
                      {role.tags.length > 0 ? (
                        <span style={{ marginLeft: 6 }}>
                          {role.tags.slice(0, 3).map((tag) => (
                            <Tag key={tag} style={{ marginInlineEnd: 4 }}>
                              {tag}
                            </Tag>
                          ))}
                        </span>
                      ) : null}
                      {role.personality ? (
                        <Typography.Text type="secondary" ellipsis style={{ marginLeft: 6 }}>
                          {role.personality.slice(0, 40)}
                        </Typography.Text>
                      ) : null}
                    </div>
                  ))}
                </Space>

                {generated.mode === 'trpg' ? (
                  <div style={{ marginTop: 10 }}>
                    <div style={SECTION_LABEL_STYLE}>状态属性审核（角色卡状态已自动继承）</div>
                    <Collapse
                      size="small"
                      items={generated.roles.map((role, roleIndex) => ({
                        key: `${role.name}-${roleIndex}`,
                        label: `${role.displayName || role.name}（${role.stateDefs.length} 项）`,
                        children:
                          role.stateDefs.length === 0 ? (
                            <Typography.Text type="secondary">无状态定义</Typography.Text>
                          ) : (
                            <Space direction="vertical" size={6} style={{ width: '100%' }}>
                              {role.stateDefs.map((def, defIndex) => (
                                <div
                                  key={`${def.key}-${defIndex}`}
                                  style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}
                                >
                                  <Checkbox
                                    checked={def.enabled !== false}
                                    onChange={(event) =>
                                      updateRoleStateDef(roleIndex, defIndex, { enabled: event.target.checked })
                                    }
                                  />
                                  <Tag color={def.source === 'card' ? 'blue' : 'gold'}>
                                    {def.source === 'card' ? '角色卡' : 'AI 扩展'}
                                  </Tag>
                                  <span style={{ minWidth: 64 }}>{def.label}</span>
                                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                    {def.key}
                                  </Typography.Text>
                                  <span style={{ fontSize: 12, color: '#8c8c8c' }}>初始</span>
                                  <InputNumber
                                    size="small"
                                    style={{ width: 72 }}
                                    value={def.initial ?? 50}
                                    onChange={(value) =>
                                      updateRoleStateDef(roleIndex, defIndex, { initial: Number(value ?? 0) })
                                    }
                                  />
                                  <span style={{ fontSize: 12, color: '#8c8c8c' }}>范围</span>
                                  <InputNumber
                                    size="small"
                                    style={{ width: 72 }}
                                    value={def.min ?? -100}
                                    onChange={(value) =>
                                      updateRoleStateDef(roleIndex, defIndex, { min: Number(value ?? -100) })
                                    }
                                  />
                                  <span style={{ fontSize: 12, color: '#8c8c8c' }}>~</span>
                                  <InputNumber
                                    size="small"
                                    style={{ width: 72 }}
                                    value={def.max ?? 100}
                                    onChange={(value) =>
                                      updateRoleStateDef(roleIndex, defIndex, { max: Number(value ?? 100) })
                                    }
                                  />
                                </div>
                              ))}
                            </Space>
                          ),
                      }))}
                    />
                    <div style={{ fontSize: 12, color: '#8c8c8c', marginTop: 4 }}>
                      角色卡自带的 20 阶段会原样继承；AI 扩展状态使用通用阶段，可在创建后的会话配置里细化。
                    </div>
                  </div>
                ) : null}

                {/* [2026-11-10] 跑团但没有任何数值状态时给出可见提示：
                    这种会话进到执行器后 effects 会被逐条丢弃，结算表照写但状态永不落地。
                    TODO(产品)[2026-11-10] 正式文案待产品/提示词 Owner 给定，当前为直白说明。 */}
                {generated.mode === 'trpg' &&
                generated.roles.every((role) => (role.stateDefs ?? []).length === 0) ? (
                  <Typography.Text type="warning" style={{ display: 'block', marginTop: 8, fontSize: 12 }}>
                    本次生成没有包含任何数值状态：跑团状态下法官的状态结算会被全部丢弃（只保留文字结算表）。
                    可重新生成，或在会话配置中补充状态定义。
                  </Typography.Text>
                ) : null}

                <div style={{ marginTop: 8, fontSize: 12, color: '#8c8c8c' }}>
                  角色头像暂为空，可稍后在工作区「存为角色卡」或角色管理中补充图片。
                </div>
              </Card>
            ) : null}
          </>
        )}

        <div className="gc-wizard-hint">
          创建后可在工作区右侧配置面板中调整角色参数、状态、记忆知识库、图片与阅读外观；大纲默认关闭，可随时启用。
        </div>
        {source === 'cards' ? (
          <Button type="link" onClick={() => form.setFieldsValue({ scene: '', globalGoal: '' })}>
            清空场景与目标
          </Button>
        ) : null}
      </Form>
    </Modal>
  );
};
