import React, { useEffect, useMemo, useState } from 'react';
import { Button, Divider, Input, InputNumber, Radio, Select, Slider, Switch, Tabs, Tag, message } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../../../Common/AppModal';
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import type {
  GroupChatReadingConfig,
  GroupChatRole,
  GroupChatSession,
  GroupOutlineNode,
} from '../../../../../shared/types/groupChat.types';
import {
  findJudgeRole,
  groupChatGlobalMemoryId,
  groupChatStateId,
} from '../../../../../shared/types/groupChat.types';
import type { RuntimeState } from '../../../../../shared/characterState/types';
import { useDataStore } from '../../../../stores/dataStore';
import {
  READING_WIDTH_LABELS,
  useReadingSettingsStore,
} from '../../../../stores/readingSettingsStore';
import { buildGroupChatRole, ensureTrpgJudge } from '../services/castFactory';
import { TrpgRolePermissionPanel } from './TrpgRolePermissionPanel';
import { useGroupChatSessionStore } from '../stores/useGroupChatSessionStore';
import { useGroupChatUIStore, type GroupChatConfigTab } from '../stores/useGroupChatUIStore';

/**
 * 群聊配置面板：规则 / 席位与参数 / 角色状态 / 记忆与知识库 / 图片 / 阅读外观 / 大纲入口。
 *
 * Spec: add-group-chat-mode / Task 5
 *
 * 实时生效：所有修改都写入 store 中的会话快照，引擎在下一轮 prepareTurn 时重新读取，
 * 因此无需重启对话即可生效（大纲开关、全局规则、分角色参数均如此）。
 */

const { TextArea } = Input;

interface TemplateOption {
  id: string;
  name: string;
}

interface KnowledgeOption {
  id: string;
  title: string;
}

export interface GroupChatConfigPanelProps {
  session: GroupChatSession;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="gc-config-section">
      <div className="gc-config-section-head">
        <span className="gc-config-section-title">{title}</span>
        {hint && <span className="gc-config-section-hint">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="gc-config-field">
      <label>{label}</label>
      <div className="gc-config-field-control">{children}</div>
    </div>
  );
}

export const GroupChatConfigPanel: React.FC<GroupChatConfigPanelProps> = ({ session }) => {
  const patchSession = useGroupChatSessionStore((state) => state.patchSession);
  const configTab = useGroupChatUIStore((state) => state.configTab);
  const setConfigTab = useGroupChatUIStore((state) => state.setConfigTab);
  const selectedRoleId = useGroupChatUIStore((state) => state.selectedRoleId);
  const setSelectedRoleId = useGroupChatUIStore((state) => state.setSelectedRoleId);

  const updateConfig = (updater: (session: GroupChatSession) => GroupChatSession) => patchSession(updater);
  const patchRules = (patch: Partial<GroupChatSession['config']['rules']>) =>
    updateConfig((current) => ({
      ...current,
      config: { ...current.config, rules: { ...current.config.rules, ...patch } },
      updatedAt: Date.now(),
    }));
  const patchPolicy = (patch: Partial<GroupChatSession['config']['turnPolicy']>) =>
    updateConfig((current) => ({
      ...current,
      config: { ...current.config, turnPolicy: { ...current.config.turnPolicy, ...patch } },
      updatedAt: Date.now(),
    }));
  const patchImage = (patch: Partial<GroupChatSession['config']['image']>) =>
    updateConfig((current) => ({
      ...current,
      config: { ...current.config, image: { ...current.config.image, ...patch } },
      updatedAt: Date.now(),
    }));
  const patchReading = (patch: Partial<GroupChatReadingConfig>) =>
    updateConfig((current) => ({
      ...current,
      config: { ...current.config, reading: { ...current.config.reading, ...patch } },
      updatedAt: Date.now(),
    }));
  const patchRole = (roleId: string, updater: (role: GroupChatRole) => GroupChatRole) =>
    updateConfig((current) => ({
      ...current,
      cast: current.cast.map((role) => (role.id === roleId ? updater(role) : role)),
      updatedAt: Date.now(),
    }));
  const patchTrpg = (patch: Partial<GroupChatSession['config']['trpg']>) =>
    updateConfig((current) => ({
      ...current,
      config: { ...current.config, trpg: { ...current.config.trpg, ...patch } },
      updatedAt: Date.now(),
    }));

  const judgeSeat = findJudgeRole(session);

  const applyTrpgToggle = (checked: boolean) => {
    if (checked) {
      updateConfig((current) => {
        const withJudge = ensureTrpgJudge(current);
        const judge = findJudgeRole(withJudge);
        return {
          ...withJudge,
          config: {
            ...withJudge.config,
            trpg: {
              ...withJudge.config.trpg,
              enabled: true,
              judgeRoleId: judge?.id ?? withJudge.config.trpg.judgeRoleId,
              judgeName: judge?.displayName || withJudge.config.trpg.judgeName,
            },
          },
          updatedAt: Date.now(),
        };
      });
      return;
    }
    patchTrpg({ enabled: false });
  };

  const handleToggleTrpg = (checked: boolean) => {
    if (session.runtime.status !== 'running') {
      applyTrpgToggle(checked);
      return;
    }
    Modal.confirm({
      title: checked ? '切换到跑团模式？' : '退出跑团模式？',
      content: '当前正在进行的生成会被中止（在途请求将被作废），之后可按新模式重新开始。',
      okText: '仍要切换',
      cancelText: '取消',
      onOk: () => applyTrpgToggle(checked),
    });
  };

  const handleSelectJudge = (roleId: string) => {
    updateConfig((current) => {
      const previous = findJudgeRole(current);
      const selected = current.cast.find((role) => role.id === roleId);
      return {
        ...current,
        cast: current.cast.map((role) => {
          if (role.id === roleId) return { ...role, kind: 'judge' };
          if (previous && role.id === previous.id && role.id !== roleId) return { ...role, kind: 'player' };
          return role;
        }),
        config: {
          ...current.config,
          trpg: {
            ...current.config.trpg,
            judgeRoleId: roleId,
            judgeName: selected?.displayName || current.config.trpg.judgeName,
          },
        },
        updatedAt: Date.now(),
      };
    });
  };

  const handleJudgeNameChange = (value: string) => {
    updateConfig((current) => {
      const judge = findJudgeRole(current);
      return {
        ...current,
        cast: judge
          ? current.cast.map((role) => (role.id === judge.id ? { ...role, displayName: value } : role))
          : current.cast,
        config: { ...current.config, trpg: { ...current.config.trpg, judgeName: value } },
        updatedAt: Date.now(),
      };
    });
  };

  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [knowledgeOptions, setKnowledgeOptions] = useState<KnowledgeOption[]>([]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [templateList, knowledgeResult] = await Promise.all([
          window.electronAPI.memory.getAllTemplates(),
          window.electronAPI.knowledge.list({}, 1, 200),
        ]);
        if (cancelled) return;
        setTemplates(
          (Array.isArray(templateList) ? templateList : []).map((item: any) => ({
            id: String(item.id || item.templateId || ''),
            name: String(item.name || item.id || '未命名模板'),
          }))
        );
        setKnowledgeOptions(
          (knowledgeResult.success && Array.isArray(knowledgeResult.items) ? knowledgeResult.items : []).map(
            (item: any) => ({ id: String(item.id), title: String(item.title || item.fileName || item.id) })
          )
        );
      } catch (error) {
        console.warn('[group-chat] 加载模板/知识库列表失败:', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const activeRole = useMemo(
    () => session.cast.find((role) => role.id === selectedRoleId) || session.cast[0],
    [session.cast, selectedRoleId]
  );

  const roleOptions = session.cast.map((role) => ({
    value: role.id,
    label: role.displayName || role.characterCardName,
  }));

  const tabs = [
    { key: 'rules', label: '规则' },
    { key: 'cast', label: '席位' },
    { key: 'trpg', label: '跑团' },
    { key: 'state', label: '状态' },
    { key: 'memory', label: '记忆库' },
    { key: 'image', label: '图片' },
    { key: 'reading', label: '阅读' },
    { key: 'outline', label: '大纲' },
  ];

  return (
    <div className="gc-config-panel">
      <Tabs
        size="small"
        activeKey={configTab}
        onChange={(key) => setConfigTab(key as GroupChatConfigTab)}
        items={tabs.map((tab) => ({ key: tab.key, label: tab.label }))}
      />

      {configTab === 'rules' && (
        <>
          <Section title="用户身份">
            <Field label="你的身份名（点名与 {{user}} 替换）">
              <Input
                value={session.config.userName}
                onChange={(event) =>
                  updateConfig((current) => ({
                    ...current,
                    config: { ...current.config, userName: event.target.value },
                    updatedAt: Date.now(),
                  }))
                }
              />
            </Field>
          </Section>

          <Section title="场景与目标">
            <Field label="场景设定">
              <TextArea
                rows={3}
                value={session.config.rules.scene}
                onChange={(event) => patchRules({ scene: event.target.value })}
              />
            </Field>
            <Field label="全局任务目标">
              <TextArea
                rows={3}
                value={session.config.rules.globalGoal}
                onChange={(event) => patchRules({ globalGoal: event.target.value })}
              />
            </Field>
          </Section>

          <Section title="全局对话规则">
            <TextArea
              rows={4}
              placeholder="每行一条，例如：不得擅自离场；每轮只推进一个小事件"
              value={session.config.rules.globalRules}
              onChange={(event) => patchRules({ globalRules: event.target.value })}
            />
          </Section>

          <Section title="剧情边界" hint="优先级最高，任何角色都不得违反">
            <TextArea
              rows={3}
              placeholder="禁止出现的内容 / 不可跨越的剧情红线"
              value={session.config.rules.boundaries}
              onChange={(event) => patchRules({ boundaries: event.target.value })}
            />
          </Section>

          <Section title="输出约束">
            <Field label="单轮目标字数">
              <InputNumber
                min={80}
                max={2000}
                value={session.config.rules.responseHintChars}
                onChange={(value) => patchRules({ responseHintChars: Number(value) || 300 })}
              />
            </Field>
            <Field label="允许环境旁白">
              <Switch
                checked={session.config.rules.allowNarration}
                onChange={(checked) => patchRules({ allowNarration: checked })}
              />
            </Field>
          </Section>

          <Section title="轮次调度" hint="修改后在下一轮生效">
            <Field label="单次连续上限">
              <InputNumber
                min={1}
                max={50}
                value={session.config.turnPolicy.maxTurnsPerBurst}
                onChange={(value) => patchPolicy({ maxTurnsPerBurst: Number(value) || 6 })}
              />
            </Field>
            <Field label="连续失败阈值">
              <InputNumber
                min={1}
                max={20}
                value={session.config.turnPolicy.failureLimit}
                onChange={(value) => patchPolicy({ failureLimit: Number(value) || 3 })}
              />
            </Field>
            <Field label="发言策略">
              <Select
                value={session.config.turnPolicy.speakerStrategy}
                onChange={(value) => patchPolicy({ speakerStrategy: value })}
                options={[
                  { value: 'heuristic', label: '启发式（点名 > 大纲 > 公平轮转）' },
                  { value: 'ai-director', label: 'AI 导演（额外调用一次模型选人）' },
                ]}
              />
            </Field>
            <Field label="禁止同一角色连续发言">
              <Switch
                checked={session.config.turnPolicy.avoidSameSpeakerTwice}
                onChange={(checked) => patchPolicy({ avoidSameSpeakerTwice: checked })}
              />
            </Field>
            <Field label="用户介入后自动恢复">
              <Switch
                checked={session.config.turnPolicy.autoResumeAfterUserInterject}
                onChange={(checked) => patchPolicy({ autoResumeAfterUserInterject: checked })}
              />
            </Field>
          </Section>
        </>
      )}

      {configTab === 'cast' && (
        <>
          <Section title="参与席位" hint="至少保留 2 个启用角色">
            {session.cast.map((role, index) => (
              <div key={role.id} className="gc-cast-row">
                <div className="gc-cast-row-main">
                  <div className="gc-cast-color" style={{ background: role.color }} />
                  {role.kind === 'judge' && (
                    <Tag color="gold" className="gc-config-cast-judge-tag">
                      法官
                    </Tag>
                  )}
                  <Input
                    value={role.displayName}
                    onChange={(event) => patchRole(role.id, (current) => ({ ...current, displayName: event.target.value }))}
                  />
                  <input
                    type="color"
                    className="gc-cast-color-input"
                    value={role.color}
                    onChange={(event) => patchRole(role.id, (current) => ({ ...current, color: event.target.value }))}
                  />
                  <Switch
                    checked={role.enabled}
                    checkedChildren="启用"
                    unCheckedChildren="停用"
                    onChange={(checked) => patchRole(role.id, (current) => ({ ...current, enabled: checked }))}
                  />
                </div>
                <div className="gc-cast-row-actions">
                  <Button
                    size="small"
                    icon={<ArrowUpOutlined />}
                    disabled={index === 0}
                    onClick={() =>
                      updateConfig((current) => {
                        const cast = [...current.cast];
                        const target = cast[index];
                        const prev = cast[index - 1];
                        if (!target || !prev) return current;
                        const [a, b] = [target.order, prev.order];
                        cast[index] = { ...target, order: b };
                        cast[index - 1] = { ...prev, order: a };
                        cast.sort((x, y) => x.order - y.order);
                        return { ...current, cast, updatedAt: Date.now() };
                      })
                    }
                  />
                  <Button
                    size="small"
                    icon={<ArrowDownOutlined />}
                    disabled={index === session.cast.length - 1}
                    onClick={() =>
                      updateConfig((current) => {
                        const cast = [...current.cast];
                        const target = cast[index];
                        const next = cast[index + 1];
                        if (!target || !next) return current;
                        const [a, b] = [target.order, next.order];
                        cast[index] = { ...target, order: b };
                        cast[index + 1] = { ...next, order: a };
                        cast.sort((x, y) => x.order - y.order);
                        return { ...current, cast, updatedAt: Date.now() };
                      })
                    }
                  />
                  <Button
                    size="small"
                    danger
                    icon={<DeleteOutlined />}
                    disabled={session.cast.length <= 2}
                    onClick={() =>
                      updateConfig((current) => ({
                        ...current,
                        cast: current.cast.filter((item) => item.id !== role.id),
                        updatedAt: Date.now(),
                      }))
                    }
                  />
                </div>
              </div>
            ))}
            <AddRoleControl
              onAdd={async (characterPath) => {
                const newRole = await buildGroupChatRole(characterPath, session.cast.length);
                updateConfig((current) => ({
                  ...current,
                  cast: [...current.cast, newRole],
                  updatedAt: Date.now(),
                }));
              }}
            />
          </Section>

          {activeRole && (
            <Section title={`分角色 AI 参数 · ${activeRole.displayName}`}>
              <Field label="切换到席位">
                <Select value={activeRole.id} options={roleOptions} onChange={(value) => setSelectedRoleId(value)} />
              </Field>
              <Field label="温度">
                <Slider
                  min={0}
                  max={2}
                  step={0.05}
                  value={activeRole.params.temperature ?? 0.85}
                  onChange={(value) => patchRole(activeRole.id, (role) => ({ ...role, params: { ...role.params, temperature: value } }))}
                />
              </Field>
              <Field label="top_p">
                <Slider
                  min={0}
                  max={1}
                  step={0.01}
                  value={activeRole.params.top_p ?? 1}
                  onChange={(value) => patchRole(activeRole.id, (role) => ({ ...role, params: { ...role.params, top_p: value } }))}
                />
              </Field>
              <Field label="最大 tokens">
                <InputNumber
                  min={0}
                  max={8192}
                  value={activeRole.params.max_tokens ?? 900}
                  onChange={(value) =>
                    patchRole(activeRole.id, (role) => ({ ...role, params: { ...role.params, max_tokens: Number(value) || 900 } }))
                  }
                />
              </Field>
              <Field label="单轮目标字数">
                <InputNumber
                  min={80}
                  max={2000}
                  value={activeRole.params.responseHintChars ?? session.config.rules.responseHintChars}
                  onChange={(value) =>
                    patchRole(activeRole.id, (role) => ({
                      ...role,
                      params: { ...role.params, responseHintChars: Number(value) || 300 },
                    }))
                  }
                />
              </Field>
            </Section>
          )}
        </>
      )}

      {configTab === 'trpg' && (
        <>
          <Section title="跑团模式" hint="法官主持 申报 → 裁决 → 发布">
            <Field label="启用跑团">
              <Switch checked={session.config.trpg.enabled} onChange={handleToggleTrpg} />
            </Field>
            <p className="gc-config-tip">
              开启后：玩家申报默认仅法官可见，由法官统一裁决并发布公开信息；关闭后回到自由群聊，法官席位与数据保留。
            </p>
          </Section>

          <Section title="法官席位" hint="不参与普通轮转，拥有全局信息权限">
            <Field label="法官角色">
              <Select
                placeholder="选择担任法官的席位"
                value={session.config.trpg.judgeRoleId}
                options={session.cast.map((role) => ({
                  value: role.id,
                  label: role.displayName || role.characterCardName,
                }))}
                onChange={handleSelectJudge}
              />
            </Field>
            <Field label=" ">
              <Button
                icon={<PlusOutlined />}
                onClick={() => {
                  const created = !findJudgeRole(session);
                  updateConfig((current) => ensureTrpgJudge(current));
                  message.success(created ? '已新建法官席位' : '已复用现有法官席位');
                }}
              >
                新建法官席位
              </Button>
            </Field>
            <Field label="法官名">
              <Input
                value={judgeSeat?.displayName ?? session.config.trpg.judgeName}
                onChange={(event) => handleJudgeNameChange(event.target.value)}
              />
            </Field>
          </Section>

          {/* [2026-11-09] 跑团规则输入：本局真正的玩法来源。
              此前界面没有承接规则的入口，用户写好的 30 天期限 / 行动点 / 价格表 / 禁止绝望 /
              每轮结算表全部没有进入模型，剧情只能照角色卡两句设定自由发挥。 */}
          <Section
            title="跑团设定与规则"
            hint="逐字加入法官与每个角色的提示词；填了之后整局玩法以它为准"
          >
            <TextArea
              rows={12}
              placeholder={
                '把完整设定粘进来，例如：\n背景故事 / 游戏规则 / 属性说明 / 地点与设施 / NPC 名单 /\n禁止事项 / 每轮需要输出的结算表字段'
              }
              value={session.config.trpg.scenarioRules ?? ''}
              onChange={(event) => patchTrpg({ scenarioRules: event.target.value })}
            />
            <Field label="整局轮次上限（留空 = 不限）">
              <InputNumber
                min={1}
                max={999}
                placeholder="不限"
                value={
                  typeof session.config.trpg.totalRounds === 'number'
                    ? session.config.trpg.totalRounds
                    : undefined
                }
                onChange={(value) =>
                  patchTrpg({ totalRounds: value === null || value === undefined ? null : Number(value) })
                }
              />
            </Field>
            <Field label="允许绝望类表达（关闭则改写「绝望」等措辞）">
              <Switch
                checked={session.config.trpg.allowDespair !== false}
                onChange={(checked) => patchTrpg({ allowDespair: checked })}
              />
            </Field>
          </Section>

          <Section title="主持人规则" hint="追加到法官提示词，实时生效">
            <TextArea
              rows={4}
              placeholder="例如：保持悬疑氛围；每轮只公布可被观察到的结果"
              value={session.config.trpg.judgePrompt}
              onChange={(event) => patchTrpg({ judgePrompt: event.target.value })}
            />
          </Section>

          <Section title="可见性" hint="修改后在下一轮生效">
            <Field label="默认申报可见性">
              <Radio.Group
                value={session.config.trpg.defaultDeclarationVisibility}
                onChange={(event) =>
                  patchTrpg({ defaultDeclarationVisibility: event.target.value as 'judge' | 'public' })
                }
              >
                <Radio value="judge">仅法官</Radio>
                <Radio value="public">公开</Radio>
              </Radio.Group>
            </Field>
            <Field label="用户介入可见性">
              <Radio.Group
                value={session.config.trpg.userInterjectVisibility}
                onChange={(event) =>
                  patchTrpg({ userInterjectVisibility: event.target.value as 'public' | 'judge' })
                }
              >
                <Radio value="public">公开</Radio>
                <Radio value="judge">仅法官</Radio>
              </Radio.Group>
            </Field>
          </Section>

          <Section title="推进与私聊">
            <Field label="单次推进轮数">
              <InputNumber
                min={1}
                max={20}
                value={session.config.trpg.maxRoundsPerBurst}
                onChange={(value) => patchTrpg({ maxRoundsPerBurst: Number(value) || 1 })}
              />
            </Field>
            <Field label="允许私聊">
              <Switch
                checked={session.config.trpg.allowWhisper}
                onChange={(checked) => patchTrpg({ allowWhisper: checked })}
              />
            </Field>
            <p className="gc-config-tip">信息隔离是硬约束，不提供关闭开关。</p>
          </Section>

          <Section title="分角色权限" hint="控制各玩家可用的跑团能力">
            <TrpgRolePermissionPanel session={session} />
          </Section>
        </>
      )}

      {configTab === 'state' && activeRole && (
        <GroupRoleStateSection
          session={session}
          role={activeRole}
          roleOptions={roleOptions}
          onSelectRole={setSelectedRoleId}
        />
      )}

      {configTab === 'memory' && (
        <>
          <Section title="全局记忆表" hint="所有角色共享；关闭时不注入">
            <Field label="启用">
              <Switch
                checked={session.config.memory.enabled}
                onChange={(checked) =>
                  updateConfig((current) => ({
                    ...current,
                    config: { ...current.config, memory: { ...current.config.memory, enabled: checked } },
                    updatedAt: Date.now(),
                  }))
                }
              />
            </Field>
            <Field label="模板">
              <Select
                allowClear
                placeholder="选择记忆表格模板"
                value={session.config.memory.templateId}
                options={templates.map((template) => ({ value: template.id, label: template.name }))}
                onChange={(value) =>
                  updateConfig((current) => ({
                    ...current,
                    config: {
                      ...current.config,
                      memory: {
                        ...current.config.memory,
                        templateId: value,
                        templateName: templates.find((template) => template.id === value)?.name,
                      },
                    },
                    updatedAt: Date.now(),
                  }))
                }
              />
            </Field>
            <Field label="chatId">
              <Input value={groupChatGlobalMemoryId(session.id)} readOnly />
            </Field>
          </Section>

          <Section title="分角色记忆表" hint="按席位隔离，不与其他角色串用">
            {session.cast.map((role) => (
              <div key={role.id} className="gc-memory-role">
                <div className="gc-memory-role-head">
                  <span style={{ color: role.color }}>{role.displayName}</span>
                  <Switch
                    size="small"
                    checked={role.memory.enabled}
                    onChange={(checked) => patchRole(role.id, (current) => ({ ...current, memory: { ...current.memory, enabled: checked } }))}
                  />
                </div>
                {role.memory.enabled && (
                  <Select
                    allowClear
                    placeholder="选择该角色的记忆模板"
                    value={role.memory.templateId}
                    options={templates.map((template) => ({ value: template.id, label: template.name }))}
                    onChange={(value) =>
                      patchRole(role.id, (current) => ({
                        ...current,
                        memory: { ...current.memory, templateId: value },
                      }))
                    }
                  />
                )}
              </div>
            ))}
          </Section>

          <Section title="知识库关联" hint="全局对所有角色生效；分角色额外叠加">
            <Field label="全局知识库">
              <Select
                mode="multiple"
                allowClear
                value={session.config.globalKnowledgeBaseIds}
                options={knowledgeOptions.map((item) => ({ value: item.id, label: item.title }))}
                onChange={(value) =>
                  updateConfig((current) => ({
                    ...current,
                    config: { ...current.config, globalKnowledgeBaseIds: value },
                    updatedAt: Date.now(),
                  }))
                }
              />
            </Field>
            {session.cast.map((role) => (
              <Field key={role.id} label={`${role.displayName} 专属知识库`}>
                <Select
                  mode="multiple"
                  allowClear
                  value={role.knowledgeBaseIds}
                  options={knowledgeOptions.map((item) => ({ value: item.id, label: item.title }))}
                  onChange={(value) => patchRole(role.id, (current) => ({ ...current, knowledgeBaseIds: value }))}
                />
              </Field>
            ))}
          </Section>
        </>
      )}

      {configTab === 'image' && (
        <>
          <Section title="图片生成" hint="异步生成，不阻塞对话">
            <Field label="启用">
              <Switch checked={session.config.image.enabled} onChange={(checked) => patchImage({ enabled: checked })} />
            </Field>
            <Field label="触发策略">
              <Select
                value={session.config.image.trigger}
                onChange={(value) => patchImage({ trigger: value })}
                options={[
                  { value: 'off', label: '关闭' },
                  { value: 'manual', label: '仅手动（气泡按钮）' },
                  { value: 'every-n', label: '每 N 轮' },
                  { value: 'keyword', label: '命中关键词' },
                ]}
              />
            </Field>
            {session.config.image.trigger === 'every-n' && (
              <Field label="轮次间隔 N">
                <InputNumber
                  min={1}
                  max={100}
                  value={session.config.image.everyN}
                  onChange={(value) => patchImage({ everyN: Number(value) || 4 })}
                />
              </Field>
            )}
            {session.config.image.trigger === 'keyword' && (
              <Field label="关键词（逗号分隔）">
                <Input
                  value={session.config.image.keywords.join(',')}
                  onChange={(event) =>
                    patchImage({
                      keywords: event.target.value
                        .split(/[,，]/)
                        .map((item) => item.trim())
                        .filter(Boolean),
                    })
                  }
                />
              </Field>
            )}
            <Field label="尺寸">
              <div className="gc-image-size">
                <InputNumber
                  min={256}
                  max={2048}
                  value={session.config.image.width}
                  onChange={(value) => patchImage({ width: Number(value) || 1024 })}
                />
                <span>×</span>
                <InputNumber
                  min={256}
                  max={2048}
                  value={session.config.image.height}
                  onChange={(value) => patchImage({ height: Number(value) || 1024 })}
                />
              </div>
            </Field>
            <Field label="风格补充提示">
              <TextArea rows={2} value={session.config.image.stylePrompt} onChange={(event) => patchImage({ stylePrompt: event.target.value })} />
            </Field>
            <Field label="负面提示词">
              <TextArea
                rows={2}
                value={session.config.image.negativePrompt}
                onChange={(event) => patchImage({ negativePrompt: event.target.value })}
              />
            </Field>
          </Section>
        </>
      )}

      {configTab === 'reading' && (
        <ReadingSection reading={session.config.reading} patchReading={patchReading} />
      )}

      {configTab === 'outline' && (
        <Section title="大纲" hint="启用后可预设剧情节点；关闭则完全自由发散">
          <p className="gc-config-tip">
            大纲的启用开关、节点编辑与 AI 生成在顶部「大纲」抽屉中完成。当前状态：
            <Tag color={session.outline.enabled ? 'processing' : 'default'}>
              {session.outline.enabled ? '已启用' : '未启用（自由演进）'}
            </Tag>
          </p>
          {session.outline.nodes.length > 0 && (
            <div className="gc-config-outline-preview">
              {session.outline.nodes.map((node: GroupOutlineNode) => (
                <div key={node.id} className="gc-config-outline-node">
                  <Tag color={node.status === 'done' ? 'success' : node.status === 'active' ? 'processing' : 'default'}>
                    {node.status}
                  </Tag>
                  {node.title}
                </div>
              ))}
            </div>
          )}
          <Button onClick={() => useGroupChatUIStore.getState().closeConfig()}>关闭配置，打开大纲编辑</Button>
        </Section>
      )}
    </div>
  );
};

const AddRoleControl: React.FC<{ onAdd: (characterPath: string) => Promise<void> }> = ({ onAdd }) => {
  const characters = useDataStore((state) => state.characters);
  const fetchCharacters = useDataStore((state) => state.fetchCharacters);
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (characters.length === 0) void fetchCharacters();
  }, [characters.length, fetchCharacters]);

  return (
    <div className="gc-add-role">
      <Select
        showSearch
        optionFilterProp="label"
        value={selected}
        placeholder="添加角色卡到群聊"
        options={characters.map((character) => ({
          value: character.path,
          label: character.characterName || character.name,
        }))}
        onChange={setSelected}
      />
      <Button
        icon={<PlusOutlined />}
        disabled={!selected}
        loading={adding}
        onClick={async () => {
          if (!selected) return;
          setAdding(true);
          try {
            await onAdd(selected);
            setSelected(undefined);
          } catch (error) {
            message.error(`添加角色失败：${error instanceof Error ? error.message : String(error)}`);
          } finally {
            setAdding(false);
          }
        }}
      >
        添加
      </Button>
    </div>
  );
};

const GroupRoleStateSection: React.FC<{
  session: GroupChatSession;
  role: GroupChatRole;
  roleOptions: Array<{ value: string; label: string }>;
  onSelectRole: (roleId: string) => void;
}> = ({ session, role, roleOptions, onSelectRole }) => {
  const [runtime, setRuntime] = useState<RuntimeState | null>(null);
  const [loading, setLoading] = useState(false);
  const chatId = groupChatStateId(session.id, role.id);

  useEffect(() => {
    let cancelled = false;
    if (role.stateDefs.length === 0) {
      setRuntime(null);
      return;
    }
    setLoading(true);
    window.electronAPI.characterState
      .load(chatId, role.stateDefs)
      .then((state) => {
        if (!cancelled) setRuntime(state);
      })
      .catch(() => {
        if (!cancelled) setRuntime(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [chatId, role.stateDefs, role.id]);

  return (
    <Section title={`角色状态 · ${role.displayName}`} hint="实时编辑，AI 标签更新同样落在同一 chatId">
      <Field label="切换到席位">
        <Select value={role.id} options={roleOptions} onChange={onSelectRole} />
      </Field>
      <Field label="chatId">
        <Input value={chatId} readOnly />
      </Field>
      {loading && <p className="gc-config-tip">正在读取状态…</p>}
      {!loading && role.stateDefs.length === 0 && <p className="gc-config-tip">该角色卡未定义数值状态。</p>}
      {runtime &&
        role.stateDefs.map((def) => {
          const value = runtime.values[def.key] ?? def.defaultValue;
          const min = def.min ?? -100;
          const max = def.max ?? 100;
          return (
            <Field key={def.key} label={`${def.label}（${min} ~ ${max}）`}>
              <Slider
                min={min}
                max={max}
                value={value}
                onChange={(next) =>
                  setRuntime((current) =>
                    current ? { ...current, values: { ...current.values, [def.key]: Number(next) } } : current
                  )
                }
                onChangeComplete={() => {
                  if (!runtime) return;
                  void window.electronAPI.characterState
                    .save({ ...runtime, updatedAt: Date.now() })
                    .catch((error) => message.error(`状态保存失败：${String(error)}`));
                }}
              />
            </Field>
          );
        })}
      {runtime && (
        <Button
          onClick={async () => {
            const reset = await window.electronAPI.characterState.reset(chatId, role.stateDefs);
            setRuntime(reset);
            message.success('已重置为角色卡默认值');
          }}
        >
          重置为默认值
        </Button>
      )}
    </Section>
  );
};

const ReadingSection: React.FC<{
  reading: GroupChatReadingConfig;
  patchReading: (patch: Partial<GroupChatReadingConfig>) => void;
}> = ({ reading, patchReading }) => {
  const settings = useReadingSettingsStore();
  return (
    <>
      <Section title="群聊显示">
        <Field label="跟随全局阅读排印">
          <Switch checked={reading.useGlobalReading} onChange={(checked) => patchReading({ useGlobalReading: checked })} />
        </Field>
        <Field label="显示头像">
          <Switch checked={reading.showAvatar} onChange={(checked) => patchReading({ showAvatar: checked })} />
        </Field>
        <Field label="显示发言人">
          <Switch checked={reading.showSpeakerName} onChange={(checked) => patchReading({ showSpeakerName: checked })} />
        </Field>
        <Field label="气泡对齐">
          <Select
            value={reading.bubbleAlign}
            onChange={(value) => patchReading({ bubbleAlign: value })}
            options={[
              { value: 'left', label: '统一左对齐' },
              { value: 'alternate', label: '角色左 / 用户右' },
              { value: 'center', label: '居中' },
            ]}
          />
        </Field>
        <Field label="自动滚动">
          <Switch checked={reading.autoScroll} onChange={(checked) => patchReading({ autoScroll: checked })} />
        </Field>
      </Section>

      <Section title="全局阅读排印" hint="与聊天模式共享同一设置">
        <Divider />
        <Field label="字号">
          <Slider min={13} max={20} value={settings.fontSize} onChange={(value) => settings.set('fontSize', value)} />
        </Field>
        <Field label="行高">
          <Slider min={1.5} max={2.2} step={0.05} value={settings.lineHeight} onChange={(value) => settings.set('lineHeight', value)} />
        </Field>
        <Field label="行宽">
          <Select
            value={settings.readingWidth}
            onChange={(value) => settings.set('readingWidth', value)}
            options={(Object.keys(READING_WIDTH_LABELS) as Array<keyof typeof READING_WIDTH_LABELS>).map((key) => ({
              value: key,
              label: READING_WIDTH_LABELS[key],
            }))}
          />
        </Field>
        <Field label="阅读主题">
          <Select
            value={settings.surfaceTheme}
            onChange={(value) => settings.set('surfaceTheme', value)}
            options={[
              { value: 'follow', label: '跟随全局' },
              { value: 'paper', label: '纸感暖白' },
              { value: 'night', label: '夜间低亮' },
              { value: 'contrast', label: '高对比' },
            ]}
          />
        </Field>
        <Field label="对白高亮">
          <Switch checked={settings.dialogueHighlight} onChange={(checked) => settings.set('dialogueHighlight', checked)} />
        </Field>
        <Field label="动作高亮">
          <Switch checked={settings.actionHighlight} onChange={(checked) => settings.set('actionHighlight', checked)} />
        </Field>
        <Button onClick={() => settings.reset()}>恢复默认排印</Button>
      </Section>
    </>
  );
};
