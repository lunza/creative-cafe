import React from 'react';
import { Input, Space, Table, Tag, theme } from 'antd';
import { ThunderboltOutlined } from '@ant-design/icons';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../../../Common/AppModal';
import type {
  V2ChapterOrganizeStatus,
  V2IdConsistencyReport,
  V2IdDuplicateGroup,
  V2IdSheetStats,
} from '../../../../../shared/types/writing-v2.types';

const CHAPTER_STATUS_COLORS: Record<string, string> = {
  completed: 'green',
  organized: 'green',
  organizing: 'blue',
  processing: 'blue',
  failed: 'red',
  error: 'red',
  pending: 'default',
};

export interface ChapterStatusModalProps {
  open: boolean;
  onClose: () => void;
  status: V2ChapterOrganizeStatus[];
}

export const ChapterStatusModal: React.FC<ChapterStatusModalProps> = ({ open, onClose, status }) => {
  const { token } = theme.useToken();
  return (
    <Modal
      title="章节整理状态"
      open={open}
      onCancel={onClose}
      footer={null}
      width={480}
    >
      {status.length === 0 ? (
        <div style={{ padding: 16, textAlign: 'center', color: token.colorTextTertiary, fontSize: 12 }}>
          暂无整理记录
        </div>
      ) : (
        status.map((s) => (
          <div
            key={s.chapterIndex}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '6px 0',
              borderBottom: `1px solid ${token.colorFillQuaternary}`,
              fontSize: 12,
            }}
          >
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              第 {s.chapterIndex + 1} 章 {s.title}
            </span>
            <Tag color={CHAPTER_STATUS_COLORS[s.status] ?? 'default'} style={{ marginInlineEnd: 0 }}>
              {s.status}
            </Tag>
          </div>
        ))
      )}
    </Modal>
  );
};

export interface IdReportModalProps {
  open: boolean;
  onClose: () => void;
  report: V2IdConsistencyReport | null;
}

export const IdReportModal: React.FC<IdReportModalProps> = ({ open, onClose, report }) => {
  const { token } = theme.useToken();
  return (
    <Modal
      title="ID 一致性校验报告"
      open={open}
      onCancel={onClose}
      footer={null}
      width={720}
    >
      {report && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Tag color={report.ok ? 'green' : 'orange'} style={{ marginInlineEnd: 0 }}>
              {report.ok ? '校验通过' : '发现问题'}
            </Tag>
            <span style={{ fontSize: 12 }}>{report.summary}</span>
            {report.dedupRemoved > 0 && (
              <Tag color="red">全局去重移除 {report.dedupRemoved} 行</Tag>
            )}
          </div>

          {/* 逐表统计 */}
          <Table
            size="small"
            rowKey="sheetName"
            pagination={false}
            dataSource={report.sheets}
            columns={[
              { title: '表名', dataIndex: 'sheetName', width: 90 },
              { title: '行数', dataIndex: 'totalRows', width: 56 },
              {
                title: '缺 ID 行',
                dataIndex: 'missingIdRows',
                render: (rows: number[], r: V2IdSheetStats) =>
                  rows.length === 0 ? (
                    '—'
                  ) : (
                    <span>
                      {rows.length} 行（行 {rows.join(',')}）
                      {r.missingPreExisting > 0 && (
                        <Tag color="default" style={{ marginLeft: 4 }}>
                          存量 {r.missingPreExisting}
                        </Tag>
                      )}
                    </span>
                  ),
              },
              {
                title: '重复 ID',
                dataIndex: 'duplicateIds',
                render: (groups: V2IdDuplicateGroup[]) =>
                  groups.length === 0 ? (
                    '—'
                  ) : (
                    groups.map((g) => (
                      <div key={g.id}>
                        {g.id}（行 {g.rows.join(',')}）
                        {g.preExisting && (
                          <Tag color="default" style={{ marginLeft: 4 }}>
                            存量
                          </Tag>
                        )}
                      </div>
                    ))
                  ),
              },
            ]}
          />

          {/* 悬空引用 */}
          <div>
            <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 4 }}>
              悬空引用（{report.danglingRefs.length}）
            </div>
            {report.danglingRefs.length === 0 ? (
              <div style={{ fontSize: 12, color: token.colorTextTertiary }}>
                无——所有引用型字段均指向真实存在的唯一 ID
              </div>
            ) : (
              report.danglingRefs.map((d, i) => (
                <div key={i} style={{ fontSize: 12, padding: '2px 0' }}>
                  {d.sheetName} 行{d.row}：{d.column}={d.value} 悬空
                  {d.preExisting && (
                    <Tag color="default" style={{ marginLeft: 4 }}>
                      存量
                    </Tag>
                  )}
                </div>
              ))
            )}
          </div>

          {/* 自动修正 */}
          <div>
            <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 4 }}>
              自动修正（{report.fixes.length}）
            </div>
            {report.fixes.length === 0 ? (
              <div style={{ fontSize: 12, color: token.colorTextTertiary }}>无</div>
            ) : (
              report.fixes.map((f, i) => (
                <div key={i} style={{ fontSize: 12, padding: '2px 0' }}>
                  [{f.action}] {f.original} → {f.detail}
                </div>
              ))
            )}
          </div>

          {/* 需人工核查 */}
          <div>
            <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 4 }}>
              需人工核查（{report.manualReview.length}）
            </div>
            {report.manualReview.length === 0 ? (
              <div style={{ fontSize: 12, color: token.colorTextTertiary }}>无</div>
            ) : (
              report.manualReview.map((m, i) => (
                <div key={i} style={{ fontSize: 12, padding: '2px 0', color: token.colorWarning }}>
                  {m}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </Modal>
  );
};

export interface ReorganizeRowModalProps {
  open: boolean;
  sheetName: string;
  rowIndex: number;
  requirement: string;
  onChangeRequirement: (value: string) => void;
  onCancel: () => void;
  onOk: () => void;
  loading: boolean;
}

export const ReorganizeRowModal: React.FC<ReorganizeRowModalProps> = ({
  open,
  sheetName,
  rowIndex,
  requirement,
  onChangeRequirement,
  onCancel,
  onOk,
  loading,
}) => {
  const { token } = theme.useToken();
  return (
    <Modal
      title={
        <Space>
          <ThunderboltOutlined />
          重新整理该行（{sheetName} 第 {rowIndex + 1} 行）
        </Space>
      }
      open={open}
      onCancel={onCancel}
      onOk={onOk}
      okText="开始整理"
      okButtonProps={{ loading }}
      width={520}
    >
      <div style={{ fontSize: 12, color: token.colorTextSecondary, marginBottom: 8 }}>
        AI 将按以下要求重新提取/改写这一行的各列内容：
      </div>
      <Input.TextArea
        rows={3}
        value={requirement}
        onChange={(e) => onChangeRequirement(e.target.value)}
        placeholder="如：这一行的关系描述不准确，请根据第 3 章内容修正"
      />
    </Modal>
  );
};
