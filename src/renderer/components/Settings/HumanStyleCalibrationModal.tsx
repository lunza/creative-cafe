/**
 * HumanStyleCalibrationModal — 人类表达基线校准弹窗（提示词预览 / AI 总结 / 试说验收 / 样本预览）
 *
 * [2026-10-29] Spec: build-human-style-sample-calibration / Task 8
 *
 * 本期边界（勿扩展）：只做样本收集、AI 总结、试说验收与持久化；
 * approved 基线 SHALL NOT 注入任何对话请求，也不改变对话回复。
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Empty, Input, List, Pagination, Space, Spin, Tabs, Typography, message } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../Common/AppModal';
import type {
  HumanStyleAnalyzeResult,
  HumanStylePromptView,
  HumanStyleSamplePage,
  HumanStyleStatus,
} from '@shared/types/humanStyle';
import { HUMAN_STYLE_MIN_TOTAL_CHARS } from '@shared/types/humanStyle';

const { Text, Paragraph } = Typography;

/** 样本预览每页条数 */
const SAMPLE_PAGE_SIZE = 20;
/** 样本内容预览最大展示字数 */
const SAMPLE_PREVIEW_CHARS = 200;

interface HumanStyleCalibrationModalProps {
  open: boolean;
  initialTab?: 'analysis' | 'samples';
  onClose: () => void;
  /** 关闭后刷新设置页状态 */
  onChanged?: () => void;
  /** 内联模式：不渲染 Modal 外壳，直接把 Tabs 内容随父容器渲染（供「风格中心」页嵌入） */
  inline?: boolean;
}

type CalibrationTab = 'analysis' | 'samples';

/** 「不通过」后记录的样本门槛信息 */
interface RejectedInfo {
  target: number;
  current: number;
}

/** 样本内容超过预览上限时截断（按字符数计，中文按字数） */
function truncateContent(content: string): string {
  const chars = Array.from(content);
  return chars.length > SAMPLE_PREVIEW_CHARS
    ? `${chars.slice(0, SAMPLE_PREVIEW_CHARS).join('')}…`
    : content;
}

/** 统一错误文案（不把异常抛到渲染层） */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 人类表达基线校准弹窗。
 * 所有 IPC 调用均 try/catch，失败只用 message.error 提示，绝不抛入 React 渲染。
 */
export default function HumanStyleCalibrationModal({
  open,
  initialTab,
  onClose,
  onChanged,
  inline = false,
}: HumanStyleCalibrationModalProps) {
  // 内联模式视为始终打开（供嵌入页面直接展示内容）
  const isOpen = inline || open;
  const [activeTab, setActiveTab] = useState<CalibrationTab>('analysis');
  // 提示词预览（含门槛信息）
  const [promptView, setPromptView] = useState<HumanStylePromptView | null>(null);
  const [loadingPrompt, setLoadingPrompt] = useState(false);
  // 基线状态（用于 approved / reviewing 展示）
  const [status, setStatus] = useState<HumanStyleStatus | null>(null);
  // 本次分析结果
  const [analyzeResult, setAnalyzeResult] = useState<HumanStyleAnalyzeResult | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  // 可编辑的分析产出
  const [summary, setSummary] = useState('');
  const [trial, setTrial] = useState('');
  // 验收交互
  const [rejectNote, setRejectNote] = useState('');
  const [approving, setApproving] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [approveDone, setApproveDone] = useState(false);
  const [rejectedInfo, setRejectedInfo] = useState<RejectedInfo | null>(null);
  // 样本预览
  const [samples, setSamples] = useState<HumanStyleSamplePage | null>(null);
  const [samplesPage, setSamplesPage] = useState(1);
  const [samplesLoading, setSamplesLoading] = useState(false);

  /** 拉取提示词预览与基线状态（状态仅用于展示，失败不影响提示词区） */
  const refreshPrompt = useCallback(async () => {
    setLoadingPrompt(true);
    try {
      const view = await window.electronAPI.humanStyle.buildPrompt();
      setPromptView(view);
    } catch (error) {
      message.error(`读取提示词失败：${errorText(error)}`);
    } finally {
      setLoadingPrompt(false);
    }
    try {
      const latest = await window.electronAPI.humanStyle.getStatus();
      setStatus(latest);
    } catch {
      // 状态读取失败不影响校准操作本身
    }
  }, []);

  /** 样本分页加载 */
  const loadSamples = useCallback(async (page: number) => {
    setSamplesLoading(true);
    try {
      const data = await window.electronAPI.humanStyle.listSamples(page, SAMPLE_PAGE_SIZE);
      setSamples(data);
      setSamplesPage(page);
    } catch (error) {
      message.error(`读取样本失败：${errorText(error)}`);
    } finally {
      setSamplesLoading(false);
    }
  }, []);

  // 打开时复位弹窗内状态并拉取提示词
  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab ?? 'analysis');
    setAnalyzeResult(null);
    setSummary('');
    setTrial('');
    setRejectNote('');
    setRejectedInfo(null);
    setApproveDone(false);
    setSamples(null);
    setSamplesPage(1);
    void refreshPrompt();
  }, [isOpen, initialTab, refreshPrompt]);

  // 切到样本页且尚无缓存时加载第一页
  useEffect(() => {
    if (isOpen && activeTab === 'samples' && !samples && !samplesLoading) {
      void loadSamples(1);
    }
  }, [isOpen, activeTab, samples, samplesLoading, loadSamples]);

  /** 复制「system + user」完整提示词（剪贴板失败回退 execCommand） */
  const handleCopy = useCallback(async () => {
    if (!promptView) return;
    const text = `${promptView.prompt.system}\n\n${promptView.prompt.user}`;
    try {
      await navigator.clipboard.writeText(text);
      message.success('已复制');
    } catch {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(textarea);
        if (ok) message.success('已复制');
        else message.error('复制失败');
      } catch {
        message.error('复制失败');
      }
    }
  }, [promptView]);

  /** 触发 AI 总结（样本不足时后端返回 insufficient，界面直接展示该结果） */
  const handleAnalyze = useCallback(async () => {
    setAnalyzing(true);
    setApproveDone(false);
    setRejectedInfo(null);
    try {
      const result = await window.electronAPI.humanStyle.analyze();
      setAnalyzeResult(result);
      if (result.status === 'success' && result.analysis) {
        setSummary(result.analysis.summary);
        setTrial(result.analysis.trial);
        onChanged?.();
      }
    } catch (error) {
      message.error(`总结失败：${errorText(error)}`);
    } finally {
      setAnalyzing(false);
    }
  }, [onChanged]);

  /** 验收通过（基线进入 approved，本期不接入对话） */
  const handleApprove = useCallback(async () => {
    if (!summary.trim()) {
      message.warning('风格总结不能为空');
      return;
    }
    setApproving(true);
    try {
      const profile = await window.electronAPI.humanStyle.approve(summary, trial);
      setStatus(prev => (prev ? { ...prev, profile } : prev));
      setApproveDone(true);
      message.success('已通过（本期尚未接入对话）');
      onChanged?.();
    } catch (error) {
      message.error(`验收失败：${errorText(error)}`);
    } finally {
      setApproving(false);
    }
  }, [summary, trial, onChanged]);

  /** 验收不通过：记录原因并提升下次分析的样本门槛 */
  const handleReject = useCallback(async () => {
    setRejecting(true);
    try {
      const profile = await window.electronAPI.humanStyle.reject(rejectNote.trim() || undefined);
      let latestStatus = status;
      try {
        latestStatus = await window.electronAPI.humanStyle.getStatus();
        setStatus(latestStatus);
      } catch {
        // 取最新状态失败时回退到当前已知状态
      }
      const target = profile.targetSampleCount ?? latestStatus?.profile.targetSampleCount ?? 0;
      const current = latestStatus?.sampleCount ?? status?.sampleCount ?? 0;
      setRejectedInfo({ target, current });
      setAnalyzeResult(null);
      setSummary('');
      setTrial('');
      setRejectNote('');
      message.success('已记录不通过，请继续补充对话样本');
      onChanged?.();
    } catch (error) {
      message.error(`记录不通过失败：${errorText(error)}`);
    } finally {
      setRejecting(false);
    }
  }, [rejectNote, status, onChanged]);

  // 门槛缺口（提示词预览）
  const needSamples = promptView ? Math.max(0, promptView.targetSampleCount - promptView.sampleCount) : 0;
  const needChars = promptView ? Math.max(0, HUMAN_STYLE_MIN_TOTAL_CHARS - promptView.totalChars) : 0;
  // 分析结果中的门槛缺口
  const resultNeedSamples = analyzeResult
    ? Math.max(0, (analyzeResult.target ?? 0) - (analyzeResult.current ?? 0))
    : 0;

  const renderAnalysisTab = () => (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Spin spinning={loadingPrompt}>
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {promptView ? (
            <>
              <Text type="secondary" style={{ fontSize: 12 }}>
                样本条数 {promptView.sampleCount} / 总字符 {promptView.totalChars} / 目标 {promptView.targetSampleCount}
              </Text>
              {!promptView.ready && (
                <Alert
                  type="warning"
                  showIcon
                  message={`样本不足，还需 ${needSamples} 条（当前 ${promptView.sampleCount} / 目标 ${promptView.targetSampleCount}）`}
                  description={
                    needChars > 0
                      ? `样本总字符还需 ${needChars} 字（当前 ${promptView.totalChars} / 门槛 ${HUMAN_STYLE_MIN_TOTAL_CHARS}）`
                      : undefined
                  }
                />
              )}
              <div>
                <Text strong>System 提示词</Text>
                <Input.TextArea
                  readOnly
                  rows={8}
                  autoSize={false}
                  value={promptView.prompt.system}
                  style={{ marginTop: 4, fontFamily: 'monospace', fontSize: 12 }}
                />
              </div>
              <div>
                <Text strong>User 提示词</Text>
                <Input.TextArea
                  readOnly
                  rows={14}
                  autoSize={false}
                  value={promptView.prompt.user}
                  style={{ marginTop: 4, fontFamily: 'monospace', fontSize: 12 }}
                />
              </div>
              {promptView.prompt.truncated && (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  本次已按预算截断
                </Text>
              )}
              <Space wrap>
                <Button type="primary" onClick={handleAnalyze} loading={analyzing}>
                  开始总结
                </Button>
                <Button onClick={handleCopy}>复制提示词</Button>
              </Space>
            </>
          ) : loadingPrompt ? (
            <div style={{ height: 120 }} />
          ) : (
            <Empty description="提示词尚未就绪" />
          )}
        </Space>
      </Spin>

      {/* 样本不足（后端返回 insufficient） */}
      {analyzeResult?.status === 'insufficient' && (
        <Alert
          type="warning"
          showIcon
          message={`样本不足，还需 ${resultNeedSamples} 条（当前 ${analyzeResult.current ?? 0} / 目标 ${analyzeResult.target ?? 0}）`}
        />
      )}

      {/* 分析出错（多为 AI 引擎未配置） */}
      {analyzeResult?.status === 'error' && (
        <Alert
          type="error"
          showIcon
          message="总结失败"
          description={`${analyzeResult.error ?? '未知错误'}（请检查 AI 引擎设置后重试）`}
        />
      )}

      {/* 不通过后的门槛提示 */}
      {rejectedInfo && (
        <Alert
          type="warning"
          showIcon
          message={`样本不足，还需 ${Math.max(0, rejectedInfo.target - rejectedInfo.current)} 条（当前 ${rejectedInfo.current} / 目标 ${rejectedInfo.target}）`}
        />
      )}

      {/* 通过结果 */}
      {approveDone && <Alert type="success" showIcon message="已通过（本期尚未接入对话）" />}

      {/* 分析结果 + 验收区 */}
      {analyzeResult?.status === 'success' && !approveDone && (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {analyzeResult.analysis?.fallback && (
            <Alert
              type="warning"
              showIcon
              message="模型未按标签输出，已降级为整段总结，建议重新总结或手动编辑"
            />
          )}
          <div>
            <Text strong>风格总结（可编辑）</Text>
            <Input.TextArea
              rows={8}
              value={summary}
              onChange={e => setSummary(e.target.value)}
              style={{ marginTop: 4 }}
            />
          </div>
          <div>
            <Text strong>试说示例（可编辑）</Text>
            <Input.TextArea
              rows={6}
              value={trial}
              onChange={e => setTrial(e.target.value)}
              style={{ marginTop: 4 }}
            />
          </div>
          <div>
            <Text strong>这条总结像你吗？</Text>
            <Paragraph style={{ margin: '2px 0 8px', fontSize: 12, color: '#9ca3af' }}>
              通过后基线标记为已通过（本期尚未接入对话）；不通过会提高下次分析的样本门槛
            </Paragraph>
            <Space direction="vertical" size={8} style={{ width: '100%' }}>
              <Space wrap>
                <Button type="primary" onClick={handleApprove} loading={approving}>
                  通过
                </Button>
                <Button onClick={handleAnalyze} loading={analyzing}>
                  重新总结
                </Button>
              </Space>
              <Input
                placeholder="哪里不像你？例如：太书面、句子太长"
                value={rejectNote}
                onChange={e => setRejectNote(e.target.value)}
              />
              <Button danger onClick={handleReject} loading={rejecting}>
                不通过
              </Button>
            </Space>
          </div>
        </Space>
      )}

      {/* 已通过且未进行新分析：展示通过时间 + 重新总结入口 */}
      {!analyzeResult && !approveDone && status?.profile.status === 'approved' && (
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <Alert
            type="success"
            showIcon
            message={`已通过${
              status.profile.approvedAt ? ` · ${new Date(status.profile.approvedAt).toLocaleString()}` : ''
            }（本期尚未接入对话）`}
          />
          <Button onClick={handleAnalyze} loading={analyzing} style={{ alignSelf: 'flex-start' }}>
            重新总结
          </Button>
        </Space>
      )}
    </Space>
  );

  const renderSamplesTab = () => (
    <Spin spinning={samplesLoading}>
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        {samples && samples.items.length > 0 ? (
          <>
            <List
              dataSource={samples.items}
              renderItem={item => (
                <List.Item>
                  <Space direction="vertical" size={4} style={{ width: '100%' }}>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {item.charName || '未知角色'} · {new Date(item.createdAt).toLocaleString()}
                    </Text>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{truncateContent(item.content)}</div>
                  </Space>
                </List.Item>
              )}
            />
            <Pagination
              current={samplesPage}
              pageSize={SAMPLE_PAGE_SIZE}
              total={samples.total}
              showSizeChanger={false}
              onChange={loadSamples}
              style={{ textAlign: 'right' }}
            />
          </>
        ) : (
          <Empty description={samplesLoading ? '加载中…' : '暂无样本，先在对话模式中多聊几句'} />
        )}
      </Space>
    </Spin>
  );

  const tabsElement = (
    <Tabs
      activeKey={activeTab}
      onChange={key => setActiveTab(key as CalibrationTab)}
      items={[
        { key: 'analysis', label: '提示词与分析', children: renderAnalysisTab() },
        { key: 'samples', label: '样本预览', children: renderSamplesTab() },
      ]}
    />
  );

  if (inline) {
    return <div className="human-style-calibration-inline">{tabsElement}</div>;
  }

  return (
    <Modal
      title="人类表达基线校准"
      open={open}
      onCancel={onClose}
      width={880}
      destroyOnClose
      footer={
        <Button onClick={onClose}>关闭</Button>
      }
    >
      {tabsElement}
    </Modal>
  );
}
