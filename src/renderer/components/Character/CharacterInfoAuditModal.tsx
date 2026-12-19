/**
 * [2026-10-24] 角色信息审计弹窗
 *
 * Spec: audit-character-info-from-images / Task 4.3
 *
 * 展示内容：
 *  - 进度区：阶段 + 第 N / 共 M 张 + 当前图片名 + 取消
 *  - 建议列表：原有内容 / 建议内容 / 差异说明 / 支持证据，逐条「采用 / 编辑 / 驳回」
 *  - 筛选（全部 / 冲突 / 缺失）、全选采用、应用到角色信息
 *
 * 【用户约束】只修冲突 + 只补缺失，**不删除**原描述里图片未体现的内容。
 */
import React, { useMemo, useState } from 'react';
import { Alert, Button, Empty, Input, Progress, Radio, Space, Tag } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../Common/AppModal';
import {
  AUDIT_FEATURE_LABELS,
  type FieldSuggestion,
} from '@shared/utils/characterInfoAudit';
import {
  type CharacterInfoAuditController,
} from './hooks/useCharacterInfoAudit';

interface CharacterInfoAuditModalProps {
  controller: CharacterInfoAuditController;
  /** 内联模式：不渲染 Modal 外壳，直接把内容随父容器渲染（供「质检中心」页嵌入） */
  inline?: boolean;
}

const FIELD_LABEL: Record<'description' | 'tags', string> = {
  description: '描述',
  tags: '标签',
};

const STAGE_TEXT: Record<string, string> = {
  idle: '准备中',
  collecting: '正在收集图片素材…',
  analyzing: '正在逐张分析图片…',
  aggregating: '正在由 AI 聚合比对…',
  reviewing: '请审核建议',
  merging: '正在由 AI 融合到角色信息…',
  applying: '正在写入角色信息…',
  done: '已应用',
  error: '分析失败',
};

const CharacterInfoAuditModal: React.FC<CharacterInfoAuditModalProps> = ({ controller, inline = false }) => {
  const {
    isOpen, stage, progress, suggestions, decisions, images, skipped, error, logWarning,
    applyWarning, acceptedCount, start, cancel, close, accept, reject, setEditedValue, acceptAll, apply,
  } = controller;

  const [filter, setFilter] = useState<'all' | 'conflict' | 'missing'>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');

  const busy = stage === 'collecting' || stage === 'analyzing' || stage === 'aggregating';
  const merging = stage === 'merging';
  const reviewVisible = stage === 'reviewing' || merging || stage === 'applying' || stage === 'done';

  const conflictCount = suggestions.filter((s) => s.kind === 'conflict').length;
  const missingCount = suggestions.filter((s) => s.kind === 'missing').length;
  const validImageCount = images.length - skipped.length;

  const visibleSuggestions = useMemo(
    () => (filter === 'all' ? suggestions : suggestions.filter((s) => s.kind === filter)),
    [suggestions, filter],
  );

  const labelOf = (imageId: string, fallback: string) =>
    images.find((i) => i.id === imageId)?.label || fallback;

  const startEdit = (s: FieldSuggestion) => {
    setEditingId(s.id);
    setEditingValue(decisions[s.id]?.value || s.suggested);
  };

  const saveEdit = (id: string) => {
    const value = editingValue.trim();
    if (!value) return;
    setEditedValue(id, value);
    setEditingId(null);
  };

  const percent = progress && progress.total > 0
    ? Math.round((progress.current / progress.total) * 100)
    : 0;

  const footer = (() => {
    if (busy) {
      return [
        <Button key="cancel" danger onClick={cancel}>
          取消分析
        </Button>,
      ];
    }
    if (merging || stage === 'applying') {
      return [
        <Button key="busy" type="primary" loading disabled>
          {merging ? '正在由 AI 融合…' : '正在写入角色信息…'}
        </Button>,
      ];
    }
    if (stage === 'error') {
      return [
        <Button key="retry" type="primary" onClick={start}>
          重新分析
        </Button>,
        <Button key="close" onClick={close}>
          关闭
        </Button>,
      ];
    }
    if (stage === 'reviewing') {
      return [
        <Button key="close" onClick={close}>
          关闭
        </Button>,
        <Button key="apply" type="primary" disabled={acceptedCount === 0} onClick={apply}>
          应用 {acceptedCount} 条到角色信息
        </Button>,
      ];
    }
    return [
      <Button key="close" type="primary" onClick={close}>
        关闭
      </Button>,
    ];
  })();

  const content = (
    <>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="比对范围：描述 / 标签"
        description="名称、昵称、来源、创建者、版本、个性、场景、消息类字段无法从图片推断，不参与比对。建议只做两件事：修正与图片矛盾的冲突项、补充图片里有但文字缺失的特征；描述里有、图片里没有的内容不会被删除。"
      />

      {logWarning && (
        <Alert type="warning" showIcon style={{ marginBottom: 12 }} message={logWarning} />
      )}

      {applyWarning && (
        <Alert type="warning" showIcon style={{ marginBottom: 12 }} message="AI 融合未成功，已降级应用" description={applyWarning} />
      )}

      {/* 进度区 */}
      {(busy || merging || stage === 'applying') && (
        <div style={{ marginBottom: 12 }}>
          <div style={{ marginBottom: 6, color: 'rgba(255,255,255,0.85)' }}>
            {STAGE_TEXT[stage]}
            {progress?.total && !merging ? `（第 ${progress.current} / 共 ${progress.total} 张）` : ''}
          </div>
          <Progress
            percent={merging || stage === 'applying' ? 100 : percent}
            status="active"
            showInfo={!merging && stage !== 'applying'}
          />
          {progress?.imageLabel && (
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)' }}>
              当前图片：{progress.imageLabel}
            </div>
          )}
          {progress?.message && (
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.45)', marginTop: 2 }}>
              {progress.message}
            </div>
          )}
        </div>
      )}

      {stage === 'error' && error && (
        <Alert type="error" showIcon style={{ marginBottom: 12 }} message={error} />
      )}

      {reviewVisible && (
        <>
          <Space size={8} wrap style={{ marginBottom: 8 }}>
            <Tag color="blue">有效图片 {Math.max(validImageCount, 0)} 张</Tag>
            <Tag color="orange">冲突 {conflictCount} 条</Tag>
            <Tag color="geekblue">缺失 {missingCount} 条</Tag>
            {skipped.length > 0 && <Tag color="default">跳过 {skipped.length} 张</Tag>}
          </Space>

          {skipped.length > 0 && (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message={`${skipped.length} 张图片未能分析（已跳过，未参与共性统计）`}
              description={
                <div style={{ fontSize: 12 }}>
                  {skipped.slice(0, 6).map((s) => (
                    <div key={`${s.imageId}-${s.reason}`}>{s.label}：{s.reason}</div>
                  ))}
                  {skipped.length > 6 && <div>…等 {skipped.length} 张</div>}
                </div>
              }
            />
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <Radio.Group
              size="small"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              options={[
                { label: `全部（${suggestions.length}）`, value: 'all' },
                { label: `冲突（${conflictCount}）`, value: 'conflict' },
                { label: `缺失（${missingCount}）`, value: 'missing' },
              ]}
            />
            <Button size="small" onClick={acceptAll} disabled={suggestions.length === 0}>
              全选采用
            </Button>
          </div>

          {suggestions.length === 0 ? (
            <Empty description="未发现需要修正的内容" />
          ) : (
            <div style={{ maxHeight: 420, overflowY: 'auto', paddingRight: 4 }}>
              {visibleSuggestions.map((s) => {
                const decision = decisions[s.id];
                const isEditing = editingId === s.id;
                const labels = s.evidence
                  .map((e) => labelOf(e.imageId, e.label))
                  .filter((v, i, arr) => arr.indexOf(v) === i)
                  .join('、');
                const pct = s.evidence[0] ? Math.round(s.evidence[0].ratio * 100) : 0;
                return (
                  <div
                    key={s.id}
                    style={{
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: 6,
                      padding: '10px 12px',
                      marginBottom: 10,
                      background: decision?.status === 'accepted'
                        ? 'rgba(82,196,26,0.06)'
                        : decision?.status === 'rejected'
                          ? 'rgba(255,255,255,0.02)'
                          : 'transparent',
                    }}
                  >
                    <Space size={6} wrap style={{ marginBottom: 6 }}>
                      <Tag color={s.kind === 'conflict' ? 'red' : 'geekblue'}>
                        {s.kind === 'conflict' ? '冲突' : '缺失'}
                      </Tag>
                      <Tag>{FIELD_LABEL[s.field]}</Tag>
                      <Tag color="purple">{s.featureLabel || AUDIT_FEATURE_LABELS[s.featureKey] || s.featureKey}</Tag>
                      {decision?.status === 'accepted' && <Tag color="green">{decision.edited ? '已编辑采用' : '已采用'}</Tag>}
                      {decision?.status === 'rejected' && <Tag>已驳回</Tag>}
                    </Space>

                    <div style={{ fontSize: 13, lineHeight: 1.7 }}>
                      <div>
                        <span style={{ color: 'rgba(255,255,255,0.55)' }}>原有内容：</span>
                        <span style={{ color: s.original ? '#ff7875' : 'rgba(255,255,255,0.45)' }}>
                          {s.original || '（无）'}
                        </span>
                      </div>
                      <div>
                        <span style={{ color: 'rgba(255,255,255,0.55)' }}>建议内容：</span>
                        {isEditing ? (
                          <Input.TextArea
                            autoSize={{ minRows: 1, maxRows: 4 }}
                            value={editingValue}
                            onChange={(e) => setEditingValue(e.target.value)}
                            style={{ marginTop: 4 }}
                          />
                        ) : (
                          <span style={{ color: '#95de64' }}>{decision?.value || s.suggested}</span>
                        )}
                      </div>
                      <div style={{ color: 'rgba(255,255,255,0.55)' }}>差异说明：{s.reason}</div>
                      <div style={{ color: 'rgba(255,255,255,0.45)', fontSize: 12 }}>
                        证据：{s.evidence.length} 张图命中（{pct}%）{labels ? ` · ${labels}` : ''}
                      </div>
                    </div>

                    <Space size={6} style={{ marginTop: 8 }}>
                      {isEditing ? (
                        <>
                          <Button size="small" type="primary" onClick={() => saveEdit(s.id)}>
                            保存并采用
                          </Button>
                          <Button size="small" onClick={() => setEditingId(null)}>
                            取消编辑
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            size="small"
                            type={decision?.status === 'accepted' ? 'primary' : 'default'}
                            onClick={() => accept(s.id)}
                          >
                            采用
                          </Button>
                          <Button size="small" onClick={() => startEdit(s)}>
                            编辑
                          </Button>
                          <Button
                            size="small"
                            danger={decision?.status !== 'rejected'}
                            onClick={() => reject(s.id)}
                          >
                            驳回
                          </Button>
                        </>
                      )}
                    </Space>
                  </div>
                );
              })}
            </div>
          )}

          {stage === 'done' && (
            <Alert
              type="success"
              showIcon
              style={{ marginTop: 12 }}
              message={inline ? '已应用到角色信息' : '已写入表单字段'}
              description={
                applyWarning
                  ? inline
                    ? '本次降级为逐条替换，建议应用后到「角色卡」页手工润色措辞。改动已应用到角色信息并写回角色卡文件；本次操作已记录到审计日志。'
                    : '本次降级为逐条替换，建议应用后到「角色信息」页签手工润色措辞。改动仅在编辑表单中生效，仍需点击「保存」才会写入角色卡文件；本次操作已记录到审计日志。'
                  : inline
                    ? '已由 AI 把确认项自然融合进原文，并已写回角色卡文件；本次操作已记录到审计日志。'
                    : '已由 AI 把确认项自然融合进原文。改动仅在编辑表单中生效，仍需点击「保存」才会写入角色卡文件；本次操作已记录到审计日志。'
              }
            />
          )}
        </>
      )}
    </>
  );

  // [2026-12-16] 内联模式：供「质检中心」页嵌入，不渲染 Modal 外壳；
  // 未开始分析时（isOpen=false）不占位，由宿主页提供「开始分析」按钮。
  if (inline) {
    if (!isOpen) return null;
    return (
      <div>
        {content}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>{footer}</div>
      </div>
    );
  }

  return (
    <Modal
      open={isOpen}
      title="通过图片素材反查角色信息"
      width={880}
      onCancel={close}
      closable={!busy && !merging && stage !== 'applying'}
      maskClosable={!busy && !merging && stage !== 'applying'}
      footer={footer}
    >
      {content}
    </Modal>
  );
};

export default CharacterInfoAuditModal;
