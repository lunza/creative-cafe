import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { Drawer, Timeline, Button, Tag, DatePicker, Select, Spin, Typography, Empty, Space, Popconfirm, Alert, Pagination, Checkbox, message } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../Common/AppModal';
import { DeleteOutlined } from '@ant-design/icons';
import type {
  PromptHistoryRecord,
  PromptTemplate,
} from '../../../shared/types/promptTemplate.types';

const { Text } = Typography;

// 【P3 修复 UI-04/O-15】修改者中文展示映射（统一枚举 user/system）
const MODIFIED_BY_LABELS: Record<string, string> = { user: '用户', system: '系统' };
// 【P2 修复 R-04/O-9】Timeline 每页条数
const PAGE_SIZE = 20;

// 【FP-05】计算历史版本（oldTpl，操作前快照）与当前版本（newTpl）的差异：
// 分区按 id 比对（新增/删除/内容修改），变量按 name 比对（新增/删除）
function computeVersionDiff(
  oldTpl: PromptTemplate | undefined,
  newTpl: PromptTemplate | undefined
): {
  modified: string[];
  added: string[];
  removed: string[];
  addedVars: string[];
  removedVars: string[];
} | null {
  if (!oldTpl || !newTpl) return null;
  const labelOf = (id: string, tpl: PromptTemplate) =>
    tpl.parts.find((p) => p.id === id)?.label || id;
  const oldParts = new Map(oldTpl.parts.map((p) => [p.id, p.content]));
  const newParts = new Map(newTpl.parts.map((p) => [p.id, p.content]));
  const modified: string[] = [];
  const added: string[] = [];
  const removed: string[] = [];
  newParts.forEach((content, id) => {
    if (!oldParts.has(id)) added.push(labelOf(id, newTpl));
    else if (oldParts.get(id) !== content) modified.push(labelOf(id, newTpl));
  });
  oldParts.forEach((_c, id) => {
    if (!newParts.has(id)) removed.push(labelOf(id, oldTpl));
  });
  const oldVars = new Set(oldTpl.variables.map((v) => v.name));
  const newVars = new Set(newTpl.variables.map((v) => v.name));
  const addedVars: string[] = [];
  const removedVars: string[] = [];
  newVars.forEach((n) => {
    if (!oldVars.has(n)) addedVars.push(n);
  });
  oldVars.forEach((n) => {
    if (!newVars.has(n)) removedVars.push(n);
  });
  return { modified, added, removed, addedVars, removedVars };
}

interface PromptHistoryProps {
  moduleId: string;
  visible: boolean;
  onClose: () => void;
  onRollback: () => void;
  // 【P1 修复 UI-03】当前生效版本号（来自 live 模板 metadata.version）。
  // 历史里只有"操作前快照"，当前版本从不在历史中，故单独展示。
  currentVersion: number;
  // 【FP-05】当前模板：用于计算各历史版本与当前的差异
  currentTemplate?: PromptTemplate;
}

const PromptHistory: React.FC<PromptHistoryProps> = ({
  moduleId,
  visible,
  onClose,
  onRollback,
  currentVersion,
  currentTemplate,
}) => {
  const [history, setHistory] = useState<PromptHistoryRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const [dateRange, setDateRange] = useState<[number, number] | null>(null);
  const [userFilter, setUserFilter] = useState<string | undefined>(undefined);
  // 【P2 修复 R-04/O-9】Timeline 分页当前页
  const [page, setPage] = useState(1);
  // 【FP-07 版本对比】对比模式 + 已选两条记录（最多 2 条）
  const [compareMode, setCompareMode] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);

  const toggleCompareId = (recordId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(recordId)) return prev.filter((id) => id !== recordId);
      if (prev.length >= 2) return [prev[1], recordId]; // 保留最新两条
      return [...prev, recordId];
    });
  };

  const loadHistory = useCallback(async () => {
    if (!moduleId) return;
    setLoading(true);
    try {
      const result = await window.electronAPI.prompt.getHistory(moduleId);
      if (result.success && result.data) {
        // 【P3 修复 UI-04/O-15】归一化历史修改者：旧数据"用户手动回溯"统一为 user，
        // 避免筛选下拉出现中英混杂的无效分类（展示层再做中文映射）
        setHistory(
          (result.data as PromptHistoryRecord[]).map((r) => ({
            ...r,
            modifiedBy: r.modifiedBy === '用户手动回溯' ? 'user' : r.modifiedBy,
          }))
        );
      } else {
        message.error(result.error || '加载历史记录失败');
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : '加载历史记录时发生错误';
      message.error(msg);
    } finally {
      setLoading(false);
    }
  }, [moduleId]);

  useEffect(() => {
    if (visible && moduleId) {
      loadHistory();
    }
  }, [visible, moduleId, loadHistory]);

  // Sort by timestamp descending (newest first)
  const sortedHistory = useMemo(() => {
    return [...history].sort((a, b) => b.timestamp - a.timestamp);
  }, [history]);

  // Unique modifiedBy values for filter（【P3 修复 UI-04】label 做中文映射）
  const userOptions = useMemo(() => {
    const users = Array.from(new Set(sortedHistory.map((r) => r.modifiedBy)));
    return users.map((u) => ({ label: MODIFIED_BY_LABELS[u] || u, value: u }));
  }, [sortedHistory]);

  // 【P2 修复 R-04/O-9】切换模块或修改筛选条件时回到第一页
  useEffect(() => {
    setPage(1);
  }, [moduleId, dateRange, userFilter]);

  // Apply filters
  const filteredHistory = useMemo(() => {
    return sortedHistory.filter((record) => {
      if (dateRange) {
        const [startTime, endTime] = dateRange;
        if (record.timestamp < startTime || record.timestamp > endTime) {
          return false;
        }
      }
      if (userFilter && record.modifiedBy !== userFilter) {
        return false;
      }
      return true;
    });
  }, [sortedHistory, dateRange, userFilter]);

  const handleRollback = (recordId: string) => {
    Modal.confirm({
      title: '确认回溯',
      content: '回溯将覆盖当前版本，是否继续？',
      okText: '确认回溯',
      cancelText: '取消',
      onOk: async () => {
        setRollingBack(true);
        try {
          // 【P3 修复 UI-04/O-15】统一 modifiedBy 为 user 枚举（不再直连写中文值）
          const result = await window.electronAPI.prompt.rollback(
            moduleId,
            recordId,
            'user'
          );
          if (result.success && result.data) {
            message.success('回溯成功');
            onRollback();
            await loadHistory();
          } else {
            message.error(result.error || '回溯失败：未找到指定版本的历史记录');
          }
        } catch (error) {
          const msg = error instanceof Error ? error.message : '回溯时发生错误';
          message.error(msg);
        } finally {
          setRollingBack(false);
        }
      },
    });
  };

  const handleClearHistory = async () => {
    try {
      const result = await window.electronAPI.prompt.clearHistory(moduleId);
      if (result.success) {
        message.success('历史记录已清空');
        setHistory([]);
        onClose();
      } else {
        message.error(result.error || '清空失败');
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : '清空历史记录时发生错误';
      message.error(msg);
    }
  };

  const timelineItems = useMemo(() => {
    return filteredHistory.map((record) => {
      // 【P1 修复 UI-03】历史里只有"操作前快照"，当前生效版本从不在历史中，
      // 故不再把最新一条误标为"当前版本"；回滚前快照单独标记。所有快照均可回溯。
      const isRollbackSnapshot = record.changeSummary === '回滚前快照';
      return {
        color: 'blue' as const,
        children: (
          <div style={{ paddingBottom: 8 }}>
            <Space align="center" style={{ marginBottom: 4 }} wrap>
              {/* 【FP-07】对比模式下勾选记录 */}
              {compareMode && (
                <Checkbox
                  checked={compareIds.includes(record.recordId)}
                  onChange={() => toggleCompareId(record.recordId)}
                />
              )}
              <Tag color="blue">v{record.version}</Tag>
              {isRollbackSnapshot && <Tag color="default">回滚前备份</Tag>}
              <Button
                type="link"
                size="small"
                onClick={() => handleRollback(record.recordId)}
                loading={rollingBack}
              >
                回溯到此版本
              </Button>
            </Space>
            <div style={{ marginBottom: 2 }}>
              <Text type="secondary">
                {new Date(record.timestamp).toLocaleString('zh-CN')}
              </Text>
            </div>
            <div style={{ marginBottom: 2 }}>
              <Text type="secondary">
                修改者：{MODIFIED_BY_LABELS[record.modifiedBy] || record.modifiedBy}
              </Text>
            </div>
            {/* 【FP-05】该历史版本与当前版本的差异摘要（回退前看清改了什么） */}
            {(() => {
              const diff = computeVersionDiff(record.template, currentTemplate);
              const empty =
                !diff ||
                (diff.modified.length === 0 &&
                  diff.added.length === 0 &&
                  diff.removed.length === 0 &&
                  diff.addedVars.length === 0 &&
                  diff.removedVars.length === 0);
              if (empty) {
                return (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    与当前版本无差异
                  </Text>
                );
              }
              const segs: string[] = [];
              if (diff.modified.length) segs.push(`修改 ${diff.modified.join('、')}`);
              if (diff.added.length) segs.push(`新增 ${diff.added.join('、')}`);
              if (diff.removed.length) segs.push(`删除 ${diff.removed.join('、')}`);
              if (diff.addedVars.length) segs.push(`变量 +${diff.addedVars.join(', ')}`);
              if (diff.removedVars.length) segs.push(`变量 -${diff.removedVars.join(', ')}`);
              return (
                <Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
                  ↔ 与当前差异：{segs.join('；')}
                </Text>
              );
            })()}
            {record.changeSummary && (
              <div style={{ marginBottom: 2 }}>
                <Text style={{ fontSize: 12 }}>{record.changeSummary}</Text>
              </div>
            )}
          </div>
        ),
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredHistory, rollingBack]);

  // 【P2 修复 R-04/O-9】按页切片，避免记录过多时一次性渲染撑爆 DOM
  const pagedItems = useMemo(
    () => timelineItems.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [timelineItems, page]
  );

  return (
    <Drawer
      title="历史记录"
      open={visible}
      onClose={onClose}
      width={560}
      destroyOnClose
      extra={
        <Space>
          {/* 【FP-07 版本对比】进入对比模式，勾选两条记录查看差异 */}
          <Button
            size="small"
            type={compareMode ? 'primary' : 'default'}
            onClick={() => {
              setCompareMode((v) => !v);
              setCompareIds([]);
            }}
          >
            对比版本
          </Button>
          <Popconfirm
            title="清空历史记录"
            description={`确定要清空「${moduleId}」的所有历史记录吗？此操作不可恢复。`}
            onConfirm={handleClearHistory}
            okText="确定清空"
            okButtonProps={{ danger: true }}
            cancelText="取消"
            placement="topRight"
            disabled={history.length === 0}
          >
            <Button
              danger
              icon={<DeleteOutlined />}
              size="small"
              disabled={history.length === 0}
            >
              清空历史记录
            </Button>
          </Popconfirm>
        </Space>
      }
    >
      <Spin spinning={loading}>
        {/* 【P1 修复 UI-03】当前生效版本单独展示：它来自 live 模板，从不出现在历史快照里 */}
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message={`当前生效版本：v${currentVersion}`}
          description="下方均为历史快照（每次保存/重置/回滚前的备份），可任选一条回溯。"
        />
        <Space style={{ marginBottom: 16, width: '100%' }} direction="vertical">
          <Space wrap>
            <DatePicker.RangePicker
              allowClear
              placeholder={['开始日期', '结束日期']}
              onChange={(dates) => {
                if (dates && dates[0] && dates[1]) {
                  setDateRange([
                    dates[0].startOf('day').valueOf(),
                    dates[1].endOf('day').valueOf(),
                  ]);
                } else {
                  setDateRange(null);
                }
              }}
            />
            <Select
              allowClear
              placeholder="筛选修改者"
              value={userFilter}
              onChange={(value: string | undefined) => setUserFilter(value)}
              options={userOptions}
              style={{ width: 160 }}
            />
          </Space>
        </Space>

        {/* 【FP-07】对比两个历史版本的差异（按版本号取较早→较晚） */}
        {compareMode && compareIds.length === 2 && (() => {
          const selected = compareIds
            .map((id) => history.find((r) => r.recordId === id))
            .filter((r): r is PromptHistoryRecord => Boolean(r));
          if (selected.length !== 2) return null;
          const [older, newer] =
            selected[0].version <= selected[1].version ? [selected[0], selected[1]] : [selected[1], selected[0]];
          const diff = computeVersionDiff(older.template, newer.template);
          if (!diff) return null;
          const empty =
            diff.modified.length === 0 &&
            diff.added.length === 0 &&
            diff.removed.length === 0 &&
            diff.addedVars.length === 0 &&
            diff.removedVars.length === 0;
          return (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 16 }}
              message={`对比 v${older.version} → v${newer.version}`}
              description={
                empty
                  ? '两个版本无差异。'
                  : [
                      diff.modified.length && `修改 ${diff.modified.join('、')}`,
                      diff.added.length && `新增 ${diff.added.join('、')}`,
                      diff.removed.length && `删除 ${diff.removed.join('、')}`,
                      diff.addedVars.length && `变量 +${diff.addedVars.join(', ')}`,
                      diff.removedVars.length && `变量 -${diff.removedVars.join(', ')}`,
                    ]
                      .filter(Boolean)
                      .join('；')
              }
            />
          );
        })()}

        {filteredHistory.length === 0 ? (
          <Empty description={loading ? '加载中...' : '暂无历史记录'} />
        ) : (
          <>
            <Timeline items={pagedItems} />
            {filteredHistory.length > PAGE_SIZE && (
              <div style={{ textAlign: 'center', marginTop: 8 }}>
                <Pagination
                  current={page}
                  pageSize={PAGE_SIZE}
                  total={filteredHistory.length}
                  onChange={setPage}
                  size="small"
                  showSizeChanger={false}
                />
              </div>
            )}
          </>
        )}
      </Spin>
    </Drawer>
  );
};

export default PromptHistory;
