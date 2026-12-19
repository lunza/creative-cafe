/**
 * [2026-10-24] 角色信息审计 Hook
 *
 * Spec: audit-character-info-from-images / Task 4.2
 *
 * 职责：
 *  - 状态机 idle → collecting → analyzing → aggregating → reviewing → merging → applying → done / error
 *  - 订阅 `character-info-audit:progress` 展示第 N / 共 M 张与当前图片名
 *  - 取消运行、逐条采用 / 编辑 / 驳回 / 全选、批量应用到表单
 *  - 应用后调用 `:logApply` 记录决策（审计回溯）
 *
 * 边界：
 *  - 只写回 `description` / `tags`，不触发保存、不写角色卡文件；
 *  - 应用优先走主进程 AI 自然融合（`:merge`），失败才回退 shared `applyAcceptedSuggestions`
 *    的本地逐条替换，并在弹窗中提示降级原因（[2026-10-24] 用户要求：不要简单替换）。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { message } from 'antd';
import {
  applyAcceptedSuggestions,
  type AcceptedSuggestion,
  type AuditFields,
  type FieldSuggestion,
} from '@shared/utils/characterInfoAudit';

export type AuditStage =
  | 'idle'
  | 'collecting'
  | 'analyzing'
  | 'aggregating'
  | 'reviewing'
  | 'merging'
  | 'applying'
  | 'done'
  | 'error';

export interface AuditProgress {
  phase: 'collecting' | 'analyzing' | 'aggregating' | 'done' | 'cancelled';
  current: number;
  total: number;
  imageLabel?: string;
  message?: string;
}

export interface AuditImageMeta {
  id: string;
  type: 'card' | 'illustration' | 'general' | 'three-view' | 'expression';
  path: string;
  label: string;
}

export interface AuditSkippedImage {
  imageId: string;
  label: string;
  reason: string;
}

export type DecisionStatus = 'pending' | 'accepted' | 'rejected';

export interface AuditDecision {
  status: DecisionStatus;
  /** 用户是否手动编辑过建议值 */
  edited: boolean;
  /** 实际采用的值（默认等于建议值） */
  value: string;
}

export interface UseCharacterInfoAuditOptions {
  /** 角色卡文件路径（为空表示未保存的新卡，不可用） */
  characterCardId?: string;
  characterName?: string;
  /** 当前「角色信息」字段（每次渲染同步到 ref，供 start/apply 读取最新值） */
  fields: AuditFields;
  /** 应用建议：写回表单字段（或由宿主页持久化；可返回 Promise 让状态等到写入完成） */
  onApply: (next: AuditFields) => void | Promise<void>;
  /**
   * [2026-12-16] 应用成功提示的后缀。默认提示编辑弹窗「记得点击保存」；
   * 质检中心直接写回角色卡时传空串，避免误导。
   */
  applySuccessSuffix?: string;
  addLog?: (msg: string, level?: 'info' | 'error' | 'warn' | 'debug') => void;
}

export interface CharacterInfoAuditController {
  isOpen: boolean;
  stage: AuditStage;
  progress: AuditProgress | null;
  suggestions: FieldSuggestion[];
  decisions: Record<string, AuditDecision>;
  images: AuditImageMeta[];
  skipped: AuditSkippedImage[];
  error: string | null;
  logWarning: string | null;
  /** [2026-10-24] 应用阶段的降级提示（AI 融合失败时回退本地替换） */
  applyWarning: string | null;
  runId: string | null;
  acceptedCount: number;
  /** 打开弹窗并立即开始分析 */
  start: () => Promise<void>;
  cancel: () => Promise<void>;
  close: () => void;
  accept: (id: string) => void;
  reject: (id: string) => void;
  setEditedValue: (id: string, value: string) => void;
  acceptAll: () => void;
  apply: () => Promise<void>;
}

const PHASE_LABEL: Record<AuditProgress['phase'], string> = {
  collecting: '收集图片',
  analyzing: '逐图分析',
  aggregating: '聚合共性',
  done: '完成',
  cancelled: '已取消',
};
export function useCharacterInfoAudit(options: UseCharacterInfoAuditOptions): CharacterInfoAuditController {
  const { characterCardId, characterName, fields, onApply, addLog, applySuccessSuffix = '（记得点击保存）' } = options;

  const [isOpen, setIsOpen] = useState(false);
  const [stage, setStage] = useState<AuditStage>('idle');
  const [progress, setProgress] = useState<AuditProgress | null>(null);
  const [suggestions, setSuggestions] = useState<FieldSuggestion[]>([]);
  const [decisions, setDecisions] = useState<Record<string, AuditDecision>>({});
  const [images, setImages] = useState<AuditImageMeta[]>([]);
  const [skipped, setSkipped] = useState<AuditSkippedImage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [logWarning, setLogWarning] = useState<string | null>(null);
  const [applyWarning, setApplyWarning] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);

  const runIdRef = useRef<string | null>(null);
  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;

  // 订阅进度事件（只接收当前 run，避免上一次任务的残留事件污染 UI）
  useEffect(() => {
    const unsubscribe = window.electronAPI.characterInfoAudit.onProgress((data) => {
      if (!runIdRef.current || data.runId !== runIdRef.current) return;
      setProgress({
        phase: data.phase,
        current: data.current,
        total: data.total,
        imageLabel: data.imageLabel,
        message: data.message,
      });
      if (data.phase === 'collecting') setStage('collecting');
      else if (data.phase === 'analyzing') setStage('analyzing');
      else if (data.phase === 'aggregating') setStage('aggregating');
    });
    return unsubscribe;
  }, []);

  const resetState = useCallback(() => {
    setStage('idle');
    setProgress(null);
    setSuggestions([]);
    setDecisions({});
    setImages([]);
    setSkipped([]);
    setError(null);
    setLogWarning(null);
    setApplyWarning(null);
  }, []);

  const start = useCallback(async () => {
    if (!characterCardId) {
      message.warning('请先保存角色卡后再使用');
      return;
    }
    // [2026-10-24] 不依据 capabilities.supportsVision 做前置拦截：
    // 该标记是默认模板值且设置页无编辑入口，会误杀真实支持视觉的模型；
    // 是否支持由主进程真实调用结果判定（服务端明确拒绝时才提示切换模型）。

    const id = `run-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    runIdRef.current = id;
    setRunId(id);
    setIsOpen(true);
    resetState();
    setStage('collecting');
    setProgress({ phase: 'collecting', current: 0, total: 0, message: '正在收集图片素材…' });
    addLog?.(`[CharacterInfoAudit] 开始分析 runId=${id}`, 'info');

    try {
      const result = await window.electronAPI.characterInfoAudit.run({
        characterCardId,
        characterName,
        fields: {
          description: fieldsRef.current.description || '',
          tags: fieldsRef.current.tags || '',
        },
        runId: id,
      });

      if (result.cancelled) {
        setStage('idle');
        setProgress(null);
        addLog?.(`[CharacterInfoAudit] 分析已取消 runId=${id}`, 'warn');
        return;
      }
      if (!result.success) {
        setStage('error');
        setError(result.error || '分析失败');
        if (result.logWarning) setLogWarning(result.logWarning);
        addLog?.(`[CharacterInfoAudit] 分析失败：${result.error || '未知错误'}`, 'error');
        return;
      }

      const list = result.suggestions || [];
      setSuggestions(list);
      setDecisions(
        Object.fromEntries(
          list.map((s) => [s.id, { status: 'pending' as DecisionStatus, edited: false, value: s.suggested }]),
        ),
      );
      setImages(result.images || []);
      setSkipped(result.skipped || []);
      if (result.logWarning) setLogWarning(result.logWarning);
      setStage('reviewing');
      addLog?.(
        `[CharacterInfoAudit] 分析完成：${result.images?.length || 0} 张图片，${list.length} 条建议`,
        'info',
      );
      if (list.length === 0) message.info('未发现需要修正的内容');
    } catch (err) {
      console.error('[CharacterInfoAudit] run failed:', err);
      setStage('error');
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [characterCardId, characterName, addLog, resetState]);

  const cancel = useCallback(async () => {
    const id = runIdRef.current;
    if (!id) return;
    try {
      await window.electronAPI.characterInfoAudit.cancel(id);
    } catch (err) {
      console.warn('[CharacterInfoAudit] cancel failed:', err);
    }
  }, []);

  const close = useCallback(() => {
    // [2026-12-16] 清空当前 runId，避免关闭/切换角色后旧任务的进度事件继续污染状态
    runIdRef.current = null;
    setRunId(null);
    setIsOpen(false);
    resetState();
  }, [resetState]);

  const accept = useCallback((id: string) => {
    setDecisions((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || { edited: false, value: '' }), status: 'accepted' },
    }));
  }, []);

  const reject = useCallback((id: string) => {
    setDecisions((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || { edited: false, value: '' }), status: 'rejected' },
    }));
  }, []);

  const setEditedValue = useCallback((id: string, value: string) => {
    setDecisions((prev) => ({
      ...prev,
      [id]: { status: 'accepted', edited: true, value },
    }));
  }, []);

  const acceptAll = useCallback(() => {
    setDecisions((prev) => {
      const next: Record<string, AuditDecision> = { ...prev };
      for (const s of suggestions) {
        next[s.id] = { ...(prev[s.id] || { edited: false, value: s.suggested }), status: 'accepted' };
      }
      return next;
    });
  }, [suggestions]);

  const acceptedCount = useMemo(
    () => suggestions.filter((s) => decisions[s.id]?.status === 'accepted').length,
    [suggestions, decisions],
  );

  const apply = useCallback(async () => {
    if (acceptedCount === 0) {
      message.warning('请先采用至少一条建议');
      return;
    }
    const accepted: AcceptedSuggestion[] = suggestions
      .filter((s) => decisions[s.id]?.status === 'accepted')
      .map((s) => ({
        id: s.id,
        field: s.field,
        kind: s.kind,
        original: s.original,
        suggested: (decisions[s.id]?.value || s.suggested).trim(),
      }));

    const before: AuditFields = {
      description: fieldsRef.current.description || '',
      tags: fieldsRef.current.tags || '',
    };
    // [2026-10-24] 应用改为「AI 自然融合」：由模型把已确认条目写进语义相关位置并调整措辞，
    // 不再逐条机械替换；AI 失败（未配置参数 / 超时 / 输出不可解析）才回退本地替换，
    // 并在弹窗顶部提示降级原因，保证用户仍能完成应用。
    setApplyWarning(null);
    setStage('merging');
    addLog?.(`[CharacterInfoAudit] 正在由 AI 融合 ${accepted.length} 条确认项…`, 'info');

    let after: AuditFields;
    let strategy: 'ai-merge' | 'local-apply' = 'ai-merge';
    try {
      const merged = await window.electronAPI.characterInfoAudit.merge({
        characterCardId,
        characterName,
        fields: before,
        accepted,
      });
      if (merged.success && merged.fields) {
        after = merged.fields;
      } else {
        strategy = 'local-apply';
        after = applyAcceptedSuggestions(before, accepted);
        setApplyWarning(
          `AI 融合未成功（${merged.error || '未知原因'}），已改用逐条替换方式应用，建议应用后手工润色。`,
        );
        addLog?.(`[CharacterInfoAudit] AI 融合失败，回退本地替换：${merged.error || '未知原因'}`, 'warn');
      }
    } catch (err) {
      console.error('[CharacterInfoAudit] merge failed:', err);
      strategy = 'local-apply';
      after = applyAcceptedSuggestions(before, accepted);
      const reason = err instanceof Error ? err.message : String(err);
      setApplyWarning(`AI 融合调用失败（${reason}），已改用逐条替换方式应用，建议应用后手工润色。`);
      addLog?.(`[CharacterInfoAudit] AI 融合调用失败，回退本地替换：${reason}`, 'warn');
    }

    setStage('applying');
    await onApply(after);

    const decisionPayload = suggestions
      .filter((s) => decisions[s.id] && decisions[s.id].status !== 'pending')
      .map((s) => {
        const d = decisions[s.id];
        const action: 'accept' | 'edit' | 'reject' =
          d.status === 'rejected' ? 'reject' : d.edited ? 'edit' : 'accept';
        return {
          id: s.id,
          field: s.field,
          kind: s.kind,
          action,
          original: s.original,
          suggested: (d.value || s.suggested).trim(),
        };
      });

    try {
      const id = runIdRef.current;
      if (id) {
        const res = await window.electronAPI.characterInfoAudit.logApply({
          characterCardId: characterCardId || '',
          runId: id,
          decisions: decisionPayload,
          before,
          after,
          strategy,
        });
        if (res.warning) setLogWarning(res.warning);
        if (!res.success && res.error) setLogWarning(res.error);
      }
      setStage('done');
      addLog?.(
        `[CharacterInfoAudit] 已应用 ${accepted.length} 条建议到角色信息（方式：${strategy === 'ai-merge' ? 'AI 自然融合' : '本地逐条替换'}）`,
        'info',
      );
      message.success(
        strategy === 'ai-merge'
          ? `已由 AI 融合 ${accepted.length} 条建议到角色信息${applySuccessSuffix}`
          : `已应用 ${accepted.length} 条建议到角色信息${applySuccessSuffix}`,
      );
    } catch (err) {
      console.error('[CharacterInfoAudit] logApply failed:', err);
      // 日志失败不影响已应用的表单变更
      setLogWarning('审计日志写入失败，本次操作不可回溯');
      setStage('done');
    }
  }, [acceptedCount, suggestions, decisions, onApply, addLog, characterCardId, characterName, applySuccessSuffix]);

  return {
    isOpen,
    stage,
    progress,
    suggestions,
    decisions,
    images,
    skipped,
    error,
    logWarning,
    applyWarning,
    runId,
    acceptedCount,
    start,
    cancel,
    close,
    accept,
    reject,
    setEditedValue,
    acceptAll,
    apply,
  };
}
