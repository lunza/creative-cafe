import { ipcMain } from 'electron';
import { randomUUID } from 'crypto';
import { createLogger } from '../../services/logger';
import { BoundedQueue } from './utils/boundedQueue';
import { createIdleGuard, resolveIdleArmMs } from './utils/idleGuard';
// Spec: settings-feature-optimization-report / H-5（默认值单一来源）
import { DEFAULT_ENGINE_PARAMS } from '../../../shared/settingDefaults';
// [2026-11-29] 端点 URL 单一真源（模型列表与测试连通性/聊天共用同一套地址规范化）
import { buildModelsUrl } from '../../../shared/utils/apiUrl';
// [2026-11-30] 测试连通性时探测模型元数据（上下文窗口 / 最大输出 token，供自动回填）
import { probeModelMetadata } from '../../services/ai/modelMetadataProbe';
import { aiService } from '../../services/AIService';
import { getStorageService } from '../../services/storageService';

/**
 * AI 请求处理器
 * 用于处理 AI 翻译、润色等请求，避免前端直接发送请求导致的 CORS 问题
 */

const logger = createLogger('ai-handler');

/**
 * 生成短请求 ID，用于贯穿单次 AI 调用的所有日志条目，便于关联入参与出参。
 * 格式：req-xxxxxxxxxxxx（12 位 hex）
 */
function generateRequestId(): string {
  return `req-${randomUUID().replace(/-/g, '').substring(0, 12)}`;
}

/**
 * 流式转发背压控制配置
 *
 * - QUEUE_MAX_SIZE: 队列硬上限，防御性保护，避免极端情况下内存爆炸
 * - QUEUE_HIGH_WATERMARK: 高水位，超过此值暂停 reader.read()（生产者）
 * - QUEUE_LOW_WATERMARK: 低水位，消费者 drain 后低于此值恢复生产者
 *
 * 这些值控制 main process 与 renderer 之间 IPC 消息的 in-flight 数量，
 * 避免在 renderer 处理慢时无限堆积导致内存增长。
 */
const QUEUE_MAX_SIZE = 100;
const QUEUE_HIGH_WATERMARK = 80;
const QUEUE_LOW_WATERMARK = 40;

/**
 * 默认连接超时（毫秒），当用户未在设置中配置时使用。
 * 仅用于等待响应头到达，响应头到达后立即清除。
 */
const DEFAULT_CONNECTION_TIMEOUT = DEFAULT_ENGINE_PARAMS.connectionTimeout;

/**
 * 默认请求超时（毫秒），当用户未在设置中配置且调用方未传 timeout 时使用。
 */
const DEFAULT_REQUEST_TIMEOUT = DEFAULT_ENGINE_PARAMS.requestTimeout;

/**
 * [2026-11-10] 流式**空闲**超时（毫秒）。
 *
 * 用户要求「超时不设总时长，只要流式还在响应就一直等」：
 * - 不再用「请求开始一次性 timer」限制单次请求的总时长；
 * - 每收到一段流数据就重设本计时器，**连续 IDLE_TIMEOUT_MS 没有任何新数据**才 abort；
 * - 起始即布防，顺带覆盖「服务器完全不回话」（TTFB）——与连接超时互补。
 *
 * 设为 0 可关闭（不建议：服务端半开连接会让请求永久挂住，渲染进程只看到「一直在转圈」）。
 */
export const IDLE_TIMEOUT_MS = 120000;

/**
 * 从用户设置中读取当前激活引擎的超时配置。
 *
 * 优先级：调用方传入 > 用户设置（引擎级）> 硬编码默认值
 *
 * @returns { connectionTimeout, requestTimeout } 连接超时和请求超时（毫秒）
 */
function getTimeoutSettingsFromConfig(): { connectionTimeout: number; requestTimeout: number } {
  try {
    const settings = getStorageService().getSettings();
    const engines = settings?.aiEngines;
    if (Array.isArray(engines) && engines.length > 0) {
      const activeEngine = engines.find((e: any) => e.id === settings?.activeEngineId) || engines[0];
      const connectionTimeout = typeof activeEngine?.connection_timeout === 'number'
        ? activeEngine.connection_timeout
        : DEFAULT_CONNECTION_TIMEOUT;
      const requestTimeout = typeof activeEngine?.request_timeout === 'number'
        ? activeEngine.request_timeout
        : DEFAULT_REQUEST_TIMEOUT;
      return { connectionTimeout, requestTimeout };
    }
  } catch (e) {
    // 读取设置失败时回退到默认值
  }
  return { connectionTimeout: DEFAULT_CONNECTION_TIMEOUT, requestTimeout: DEFAULT_REQUEST_TIMEOUT };
}

// 存储活跃请求的 AbortController 和 timeoutId
interface ActiveRequest {
  controller: AbortController;
  timeoutId?: NodeJS.Timeout;
  connectionTimeoutId?: NodeJS.Timeout;
  /**
   * [2026-11-10] 流式空闲看门狗的撤防函数。
   * 句柄封装在 `utils/idleGuard` 内部，取消/退出清理时用它撤防（非流式路径仍用 timeoutId）
   */
  disarmIdle?: () => void;
}
const activeRequests = new Map<number, ActiveRequest>();

// 处理取消 AI 请求
ipcMain.handle('ai:cancel', async (event) => {
  const senderId = event.sender.id;
  const activeRequest = activeRequests.get(senderId);
  if (activeRequest) {
    activeRequest.controller.abort();
    // [2026-11-10] 流式空闲计时器句柄封装在 idleGuard 里，优先用它撤防
    activeRequest.disarmIdle?.();
    if (activeRequest.timeoutId) {
      clearTimeout(activeRequest.timeoutId);
    }
    if (activeRequest.connectionTimeoutId) {
      clearTimeout(activeRequest.connectionTimeoutId);
    }
    activeRequests.delete(senderId);
    logger.info('AI 请求已被用户取消', undefined, { senderId });
    return { success: true };
  }
  logger.warn('没有找到活跃的 AI 请求可取消', undefined, { senderId });
  return { success: false };
});

// 处理 AI 请求
// 【多模态兼容性审计】ai:request 通用转发器透传 requestConfig.body，
// 不检查也不修改 messages 内容，对 content 类型（string | 多模态数组）完全透明。
// 多模态请求由调用方（如 characterTraitAIService）构建 body，转发器仅负责 HTTP 传输。
ipcMain.handle('ai:request', async (event, requestConfig: {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
  timeout?: number;
  streaming?: boolean;
  /**
   * 【流式监听器泄漏与跨请求串扰修复】渲染进程生成的请求 ID。
   * 背景：'ai:stream' / 'ai:stream:complete' 是按 webContents 广播的全局频道，
   * 同一窗口内先后/并发的流式请求无法区分事件归属。渲染进程传入 requestId 后，
   * 主进程在所有流式事件（chunk / complete / error）中原样回传，渲染进程据此过滤，
   * 防止旧请求的监听器把新请求的内容写进旧字段（角色卡编辑器字段污染根因）。
   */
  requestId?: string;
}) => {
  // 请求 ID 贯穿本次调用的所有日志条目与流式事件回传；优先使用渲染进程传入的 ID
  const requestId = requestConfig?.requestId || generateRequestId();
  // 记录开始时间
  const startTime = new Date();
  const startTimeStr = startTime.toISOString();

  // [2026-11-10] 流式空闲超时是否触发（catch 里据此给出准确文案，而不是笼统的「请求超时」）
  let streamIdleTimedOut = false;

  try {
    const { url, method, headers, body, timeout, streaming = false } = requestConfig;

    /**
     * 【全量流式化】除调用方显式流式外，对话补全（POST /chat/completions）一律以 stream=true 发出：
     * 非流式响应要等整段生成完才返回响应头，本地慢模型（如 27B）长输出会在 connection_timeout
     * （默认 120s）处被中止并报「请求超时」；流式在首字节即拿到响应头，之后只要还在出字就不再
     * 受总时长约束（符合「流未结束即不视为超时」）。调用方拿到的仍是聚合后的 chat.completion JSON。
     */
    const wantsStreaming = streaming === true;
    const isChatCompletionRequest = method.toUpperCase() === 'POST'
      && /\/chat\/completions(?:[?#]|\/?$)/i.test(url);
    const shouldStreamInternally = wantsStreaming || isChatCompletionRequest;
    const effectiveBody = shouldStreamInternally ? { ...body, stream: true } : body;

    // 脱敏处理请求体
    const sanitizedBody = { ...effectiveBody };
    if (sanitizedBody.api_key) {
      sanitizedBody.api_key = '[REDACTED]';
    }

    // ===== 入参日志：一份完整入参（美化 JSON，不截断） =====
    // 【ai-handler 日志收敛】原"收到AI请求"+"请求头"+"请求体摘要"+"请求体"4 条日志收敛为 1 条完整入参：
    // 元信息（method/url/model/streaming/timeout）写入消息，完整请求体作为 details 落盘。
    // 请求头不再单独记录（仅 Authorization 脱敏，对排查参数/管线无价值）。
    const fullBodyStr = JSON.stringify(sanitizedBody, null, 2);
    logger.info(
      `[${requestId}] ▶ 入参 | ${method} ${url} | model=${sanitizedBody.model || 'N/A'} | streaming=${wantsStreaming ? 'client' : (shouldStreamInternally ? 'forced' : 'false')} | timeout=${timeout ?? '默认'}`,
      fullBodyStr
    );

    // 【思考模式 max_tokens 预算守卫 - 16_THINKING_MODE_SAMPLING_CONFIG.md §4.2】
    // reasoning_content（思维链）消耗 max_tokens 预算：小预算下会出现 content 为空 +
    // finish_reason=length（非 bug）。服务端 preset 思考常开，仅当请求显式
    // chat_template_kwargs.enable_thinking=false 时才视为关闭；开启（或未声明）时
    // 预算低于 1024 记录警告（不改写请求体，保持调用方语义）。
    if (
      sanitizedBody.max_tokens !== undefined &&
      Number(sanitizedBody.max_tokens) < 1024 &&
      sanitizedBody.chat_template_kwargs?.enable_thinking !== false
    ) {
      logger.warn(`[${requestId}] 思考模式 max_tokens 预算偏低（< 1024）`, undefined, {
        requestId,
        max_tokens: sanitizedBody.max_tokens,
        thinkingControl: sanitizedBody.chat_template_kwargs?.enable_thinking,
        hint: 'reasoning_content 消耗 max_tokens 预算，过低会导致 content 为空 + finish_reason=length。请提升预算至 ≥1024（长思考模型建议 ≥2048），或在请求级关闭思考（chat_template_kwargs.enable_thinking=false）'
      });
    }
    
    // 输入验证
    if (!url || typeof url !== 'string') {
      const errorMsg = '无效的API URL';
      logger.error(`[${requestId}] ${errorMsg}`, undefined, {
        requestId,
        errorType: 'ValidationError',
        errorLocation: 'aiHandlers.ts:handleRequest:urlValidation',
        timestamp: startTimeStr,
        url: url,
        method: method
      });
      return {
        success: false,
        error: errorMsg,
        details: 'API URL不能为空且必须是字符串格式'
      };
    }
    
    if (!method || !['GET', 'POST', 'PUT', 'DELETE'].includes(method.toUpperCase())) {
      const errorMsg = '无效的HTTP方法';
      logger.error(`[${requestId}] ${errorMsg}`, undefined, {
        requestId,
        errorType: 'ValidationError',
        errorLocation: 'aiHandlers.ts:handleRequest:methodValidation',
        timestamp: startTimeStr,
        method: method,
        url: url
      });
      return {
        success: false,
        error: errorMsg,
        details: 'HTTP方法必须是GET、POST、PUT或DELETE'
      };
    }
    
    // 如果启用流式响应（显式流式，或对话补全的内部强制流式）
    if (shouldStreamInternally) {
      // 使用 Node.js 的 fetch (Electron 支持)
      const controller = new AbortController();
      // [2026-11-10] 流式分支不再自持空闲计时句柄（交给 utils/idleGuard）
      let connectionTimeoutId: NodeJS.Timeout | undefined;

      // 存储 AbortController 以便外部取消
      const senderId = event.sender.id;

      // 超时策略（[2026-11-10] 流式改为「空闲超时」，不再限制总时长）：
      // - 连接超时（TTFB）：服务器完全不回话时兜底，响应头到达后立即清除；
      // - 流式空闲超时：只要还在出数据就一直等，连续 IDLE_TIMEOUT_MS 无新数据才中止；
      // - 调用方显式传 timeout=0 = 「不设总时长」，连接超时也跳过，活性兜底只剩空闲超时。
      const { connectionTimeout: configuredConnectionTimeout } = getTimeoutSettingsFromConfig();
      const callerUnlimited = timeout === 0;
      const CONNECTION_TIMEOUT = callerUnlimited ? 0 : configuredConnectionTimeout;

      activeRequests.set(senderId, { controller, timeoutId: undefined, connectionTimeoutId: undefined });

      // 设置连接超时检测
      if (CONNECTION_TIMEOUT > 0) {
        connectionTimeoutId = setTimeout(() => {
          logger.warn(`[${requestId}] AI 请求连接超时 (${CONNECTION_TIMEOUT}ms)，正在中止请求`, undefined, {
            requestId,
            timestamp: new Date().toISOString(),
            url: url,
            connectionTimeout: CONNECTION_TIMEOUT
          });
          controller?.abort();
        }, CONNECTION_TIMEOUT);
      }

      // [2026-11-10] 流式空闲超时：每收到一段数据就重设计时器。
      //
      // 口径分两档（见 `resolveIdleArmMs`）：**首个数据 chunk 之前**用宽口径
      // `max(IDLE_TIMEOUT_MS, connection_timeout)`；收到首个 chunk 之后才是严格 IDLE_TIMEOUT_MS。
      // 两者不能混：
      // 本地 27B 首字节可能要一两分钟，若起始就用 120s 空闲口径，会把「正在加载模型」
      // 误判成「流已死」，等于重新引入总时长限制。
      // [2026-11-10] 计时器逻辑抽到 `utils/idleGuard`（零依赖、可单测）。
      // 此前埋在这个 1000+ 行闭包里，「119s 不 abort / 121s abort / 每段数据重置」
      // 三条 CEO 决策行为零测试覆盖，回退了也没人发现。
      const idleGuard = createIdleGuard((wait: number) => {
        streamIdleTimedOut = true;
        logger.warn(`[${requestId}] AI 流式请求空闲超时（${wait}ms 无新数据），正在中止请求`, undefined, {
          requestId,
          timestamp: new Date().toISOString(),
          url: url,
          idleTimeout: wait
        });
        controller?.abort();
      });
      const armIdleTimeout = (ms: number = IDLE_TIMEOUT_MS): void => {
        idleGuard.arm(ms);
        // 让 ai:cancel / 退出清理能撤掉当前这一枚计时器（否则 Map 里留着上一轮的旧句柄）
        activeRequests.set(senderId, {
          controller,
          timeoutId: undefined,
          connectionTimeoutId,
          disarmIdle: idleGuard.disarm,
        });
      };
      const disarmIdleTimeout = (): void => {
        idleGuard.disarm();
        activeRequests.set(senderId, { controller, timeoutId: undefined, connectionTimeoutId });
      };
      // 起始即布防：服务器完全不回话（TTFB 无限等）也由它兜底。
      // 非「完全无限制」调用方沿用连接超时口径（connection_timeout 未配置时退回 IDLE_TIMEOUT_MS）；
      // 显式 timeout=0 的调用方没有连接超时，用 IDLE_TIMEOUT_MS 兜住「首字节永远不来」。
      armIdleTimeout(resolveIdleArmMs('pre_first_byte', CONNECTION_TIMEOUT, IDLE_TIMEOUT_MS));
      
      try {
        const response = await fetch(url, {
          method,
          headers,
          body: JSON.stringify(effectiveBody),
          signal: controller?.signal
        });
        
        // 连接成功（响应头到达），只清除**连接**超时。
        // [2026-11-10] 流式空闲超时绝不能在这里清掉——它要陪跑整条流，
        // 旧实现正是在这里清掉了唯一的计时器，导致「流中途卡死」永远等不到任何兜底。
        if (connectionTimeoutId) {
          clearTimeout(connectionTimeoutId);
          connectionTimeoutId = undefined;
        }
        // [2026-11-10] 响应头到达 ≠ 首字节到达：本地大模型「正在加载模型」阶段可能持续数分钟。
        // 所以这里继续沿用宽口径（max(IDLE_TIMEOUT_MS, CONNECTION_TIMEOUT)），
        // 否则用户把 connection_timeout 调到 300s 后会被这里骤降回 120s，
        // 把「正在加载模型」误判成「流已死」——正是本函数 265-268 行注释要避免的事。
        // 收到**首个数据 chunk** 后，由下方读循环切到严格 IDLE_TIMEOUT_MS。
        armIdleTimeout(resolveIdleArmMs('pre_first_byte', CONNECTION_TIMEOUT, IDLE_TIMEOUT_MS));
        
        // 记录响应时间（首字节 TTFB）与状态码，供最终精简统计使用
        const endTime = new Date();
        const endTimeStr = endTime.toISOString();
        const responseTime = endTime.getTime() - startTime.getTime();
        const httpStatus = response.status;

        if (!response.ok) {
          try {
            const errorText = await response.text();
            logger.error(`[${requestId}] 响应失败: ${response.status} ${response.statusText}`, undefined, {
              requestId,
              errorType: 'NetworkError',
              errorLocation: 'aiHandlers.ts:handleRequest:streaming:responseNotOk',
              timestamp: endTimeStr,
              status: response.status,
              statusText: response.statusText,
              url: url,
              method: method,
              response_time_ms: responseTime,
              errorText: errorText
            });
            
            // 尝试解析错误响应
            let errorDetails = errorText;
            try {
              const errorJson = JSON.parse(errorText);
              errorDetails = JSON.stringify(errorJson, null, 2);
            } catch (e) {
              // 非JSON错误响应，使用原始文本
            }
            
            return {
              success: false,
              error: `HTTP ${response.status}: ${response.statusText}`,
              details: errorDetails,
              statusCode: response.status,
              statusText: response.statusText
            };
          } catch (textError) {
            logger.error(`[${requestId}] 读取错误响应失败: ${textError instanceof Error ? textError.message : '未知错误'}`, textError instanceof Error ? textError.stack || textError.message : undefined, {
              requestId,
              timestamp: new Date().toISOString(),
              status: response.status,
              url: url,
              response_time_ms: responseTime
            });
            return {
              success: false,
              error: `HTTP ${response.status}: ${response.statusText}`,
              details: '无法读取错误响应内容',
              statusCode: response.status,
              statusText: response.statusText
            };
          }
        }
        
        // 处理流式响应
        const reader = response.body?.getReader();
        if (!reader) {
          throw new Error('No response body');
        }
        
        let accumulatedData = '';
        let chunkCount = 0;
        let totalBytesReceived = 0;
        const streamReadStartTime = Date.now();

        // 背压控制：有界队列 + 高/低水位机制
        //
        // 背景：原实现直接在 reader.read() 循环中调用 event.sender.send()，
        // 该方法是 fire-and-forget，无法感知 renderer 的消费速度。当网络读取
        // 速度 > renderer 处理速度时，IPC 消息会在 main/renderer 之间的
        // 内部缓冲区无限堆积，导致内存增长。
        //
        // 方案：在 reader（生产者）和 event.sender.send（消费者）之间引入
        // 有界队列。生产者 push 时若超过 highWaterMark 则 await 等待；
        // 消费者通过 setImmediate 异步 drain 队列并批量发送 IPC，
        // drain 后低于 lowWaterMark 时唤醒被阻塞的生产者。
        //
        // 这样保证了 in-flight 的 IPC 消息数 <= QUEUE_MAX_SIZE，
        // 内存使用有上界。
        const backpressureQueue = new BoundedQueue<{
          chunk: string;
          chunkIndex: number;
          chunkSize: number;
          accumulatedData: string;
        }>({
          maxSize: QUEUE_MAX_SIZE,
          highWaterMark: QUEUE_HIGH_WATERMARK,
          lowWaterMark: QUEUE_LOW_WATERMARK
        });

        let drainScheduled = false;
        let backpressurePauseCount = 0;
        const sendQueuedItems = (items: Array<{
          chunk: string;
          chunkIndex: number;
          chunkSize: number;
          accumulatedData: string;
        }>, phase: string): void => {
          if (items.length === 0) return;
          // 内部强制流式的调用方没有注册 chunk 监听，不广播事件（只做本地聚合）
          if (!wantsStreaming) return;
          // renderer 已销毁时丢弃数据，避免 throw
          if (event.sender.isDestroyed()) {
            logger.warn(`[${requestId}] 渲染进程已销毁，丢弃流式数据`, undefined, {
              requestId,
              phase,
              chunk_count: items.length
            });
            return;
          }
          for (const item of items) {
            try {
              // 【流式监听器泄漏与跨请求串扰修复】chunk 事件携带 requestId，
              // 渲染进程按此过滤，只处理属于本请求的 chunk
              event.sender.send('ai:stream', { ...item, requestId });
            } catch (sendError) {
              logger.error(
                `[${requestId}] 发送流式数据到渲染进程失败 (chunk ${item.chunkIndex}, phase=${phase})`,
                sendError instanceof Error ? sendError.stack || sendError.message : undefined,
                {
                  requestId,
                  timestamp: new Date().toISOString(),
                  chunk_index: item.chunkIndex,
                  error: sendError instanceof Error ? sendError.message : String(sendError)
                }
              );
            }
          }
        };

        const scheduleDrain = (): void => {
          if (drainScheduled) return;
          drainScheduled = true;
          setImmediate(() => {
            drainScheduled = false;
            const items = backpressureQueue.drain();
            sendQueuedItems(items, 'drain');
          });
        };

        while (true) {
          const { done, value } = await reader.read();

          if (done) {
            // 【ai-handler 日志收敛】"流式数据读取完成"统计并入循环结束后的精简统计日志，此处仅 break
            break;
          }

          // [2026-11-10] 收到新数据 → 重置空闲计时（只要还在出字就一直等）。
          // 此时已过首字节，切到严格空闲口径（不受 connection_timeout 拉长）。
          armIdleTimeout(resolveIdleArmMs('streaming', CONNECTION_TIMEOUT, IDLE_TIMEOUT_MS));
          chunkCount++;
          const chunkSize = value.length;
          totalBytesReceived += chunkSize;

          // 解码响应数据
          const chunk = new TextDecoder().decode(value);
          accumulatedData += chunk;

          // 入队（带背压）：高水位时 await，暂停 reader.read() 生产者
          // 直到消费者 drain 后低于低水位才唤醒
          // 内部强制流式时没有 IPC 消费者，跳过入队，避免有界队列写满后永久阻塞读取
          if (wantsStreaming) {
            if (backpressureQueue.isPaused) {
              backpressurePauseCount++;
              logger.debug(`[${requestId}] 流式队列触发背压，暂停读取`, undefined, {
                requestId,
                chunk_index: chunkCount,
                queue_size: backpressureQueue.size,
                high_watermark: QUEUE_HIGH_WATERMARK
              });
            }
            await backpressureQueue.push({
              chunk,
              chunkIndex: chunkCount,
              chunkSize,
              accumulatedData
            });

            // 调度异步消费者：drain 队列并发送 IPC
            scheduleDrain();
          }
        }

        // 流已读完：解除空闲计时（后续处理不再受「无数据」约束）
        disarmIdleTimeout();

        // 循环结束后，确保所有积压消息已发送至 renderer
        // 再发送 ai:stream:complete，避免 complete 先于部分 chunk 到达
        scheduleDrain();
        // 让出一次 macrotask，等待可能仍在排队的 setImmediate drain 执行
        await new Promise<void>(resolve => setImmediate(resolve));
        // 最终兜底 drain：捕获"最后一次 push 在 drain 之后"的边界情况
        const finalItems = backpressureQueue.drain();
        sendQueuedItems(finalItems, 'final');

        // ===== 精简统计日志：一份，含状态码 / 首字节耗时 / 流读取耗时 / 总耗时 / 分片数 / 字节数 =====
        // 【ai-handler 日志收敛】原"流式响应完成"+"流式响应原始数据"两条收敛为 1 条精简统计。
        // 原始 SSE 流数据（data: {...} 分片）不再落盘——它是传输层噪音，非设计初衷的"完整输出"；
        // 仅在解析失败错误路径保留（截断）用于诊断。MAX_RAW_LOG_SIZE 仅服务于该错误路径。
        const completeTime = new Date();
        const completeTimeStr = completeTime.toISOString();
        const totalTime = completeTime.getTime() - startTime.getTime();
        const streamReadTime = Date.now() - streamReadStartTime;
        const MAX_RAW_LOG_SIZE = 50 * 1024; // 50KB（仅解析失败错误路径诊断截断用）
        logger.info(
          `[${requestId}] 统计 | status=${httpStatus} | ttfb=${responseTime}ms | stream_read=${streamReadTime}ms | total=${totalTime}ms | chunks=${chunkCount} | bytes=${totalBytesReceived} | backpressure_pauses=${backpressurePauseCount}`,
          undefined,
          { requestId, timestamp: completeTimeStr }
        );
        
        // 解析最终数据 - 修复：改进 SSE 解析逻辑
        let data;
        // 聚合后的完整正文与元信息（非流式调用方内部走流式时用于合成 chat.completion）
        let fullContent = '';
        let lastFinishReason = '';
        let lastUsage: any;
        let lastResponseId = '';
        let lastResponseModel = '';
        try {
          // 处理 SSE 格式
          // 【Bug 修复 - GLM SSE 注释行导致解析失败】
          // SSE 协议允许服务器发送注释行（以 ':' 开头），常用于 keep-alive 心跳：
          //   : keep-alive\n\ndata: {"choices":[...]}\n\ndata: [DONE]
          // GLM API 会发送 ': keep-alive' 注释行，导致 accumulatedData 不以 'data: ' 开头，
          // 原 startsWith('data: ') 检测条件为 false，走了"普通 JSON 解析"分支，
          // JSON.parse 遇到 ': keep-alive' 报错 Unexpected token ':'。
          // 修复：检测条件改为包含 '\ndata: ' 或以 'data: '/':' 开头（SSE 注释行）。
          const isSSEFormat = accumulatedData.startsWith('data: ')
            || accumulatedData.startsWith(':')
            || accumulatedData.includes('\ndata: ');
          if (isSSEFormat) {
            const lines = accumulatedData.split('\n');
            // 收集所有非 [DONE] 的 data: 行
            const jsonLines = lines
              .filter(line => line.trim().startsWith('data: '))
              .map(line => line.trim().substring(6))
              .filter(line => line && line !== '[DONE]');
            
            if (jsonLines.length > 0) {
              // 先合并所有 data: 行获取完整内容（用于日志 / 强制流式聚合）
              for (const line of jsonLines) {
                try {
                  const parsed = JSON.parse(line);
                  if (parsed.choices?.[0]?.delta?.content) {
                    fullContent += parsed.choices[0].delta.content;
                  } else if (parsed.choices?.[0]?.message?.content) {
                    fullContent = parsed.choices[0].message.content;
                  }
                  if (parsed.choices?.[0]?.finish_reason) {
                    lastFinishReason = parsed.choices[0].finish_reason;
                  }
                  if (parsed.usage) lastUsage = parsed.usage;
                  if (parsed.id) lastResponseId = parsed.id;
                  if (parsed.model) lastResponseModel = parsed.model;
                } catch (e) { /* ignore */ }
              }

              // 尝试解析最后一个有效行
              const lastLine = jsonLines[jsonLines.length - 1];
              try {
                data = JSON.parse(lastLine);
                // ===== 出参日志：一份完整出参（不截断）=====
                // 【ai-handler 日志收敛】移除无意义的 parsedData（最后一个分片行），取消 20KB 截断，
                // 完整记录累加后的 AI 回复内容。
                logger.info(
                  `[${requestId}] ◀ 出参 | AI完整回复（${fullContent.length} 字符）`,
                  fullContent
                );
              } catch (parseError) {
                logger.warn(`[${requestId}] SSE 最后一个 data: 行解析失败，尝试合并所有 data: 行`, undefined, {
                  requestId,
                  error: parseError instanceof Error ? parseError.message : String(parseError)
                });
                
                // 降级方案：尝试合并所有 data: 行的内容
                // 这在某些 AI 服务返回分块内容时很有用
                try {
                  let combinedContent = '';
                  for (const line of jsonLines) {
                    try {
                      const parsed = JSON.parse(line);
                      if (parsed.choices?.[0]?.delta?.content) {
                        combinedContent += parsed.choices[0].delta.content;
                      } else if (parsed.choices?.[0]?.message?.content) {
                        combinedContent = parsed.choices[0].message.content;
                      }
                    } catch (e) {
                      // 忽略单个解析错误
                    }
                  }
                  
                  if (combinedContent) {
                    data = {
                      choices: [{
                        message: { content: combinedContent },
                        finish_reason: 'stop'
                      }]
                    };
                    // ===== 出参日志：一份完整出参（合并所有 data: 行，不截断）=====
                    logger.info(
                      `[${requestId}] ◀ 出参 | AI完整回复（${combinedContent.length} 字符，合并所有 data: 行）`,
                      combinedContent
                    );
                  } else {
                    logger.warn(`[${requestId}] SSE 合并所有 data: 行后仍无有效内容`, undefined, { requestId });
                    data = null;
                  }
                } catch (mergeError) {
                  logger.error(`[${requestId}] SSE 合并 data: 行失败`, mergeError instanceof Error ? mergeError.stack || mergeError.message : undefined, { requestId });
                  data = null;
                }
              }
            } else {
              logger.warn(`[${requestId}] SSE 解析：未找到有效的 data: 行`, undefined, { requestId });
              data = null;
            }
          } else {
            // 处理普通 JSON 格式
            try {
              data = JSON.parse(accumulatedData);
              // ===== 出参日志：一份完整出参（普通 JSON，不截断）=====
              logger.info(
                `[${requestId}] ◀ 出参 | AI完整回复（普通 JSON）`,
                JSON.stringify(data, null, 2)
              );
            } catch (parseError) {
              logger.warn(`[${requestId}] 普通 JSON 解析失败`, undefined, {
                requestId,
                error: parseError instanceof Error ? parseError.message : String(parseError),
                rawDataLength: accumulatedData.length
              });
              data = null;
            }
          }

          // 【强制流式聚合】调用方未要求流式（如角色卡生成、世界书翻译等发送 streaming=false）：
          // 主进程已改用 stream=true 请求，这里把 SSE 增量还原成调用方期望的 chat.completion 结构，
          // 避免调用方读到「最后一个分片」导致内容只剩一两个字。
          if (!wantsStreaming && fullContent) {
            data = {
              id: lastResponseId || requestId,
              object: 'chat.completion',
              created: Math.floor(Date.now() / 1000),
              model: lastResponseModel || sanitizedBody?.model,
              choices: [{
                index: 0,
                message: { role: 'assistant', content: fullContent },
                finish_reason: lastFinishReason || 'stop'
              }],
              ...(lastUsage ? { usage: lastUsage } : {})
            };
          }
        } catch (e) {
          // ===== 出参日志：解析失败时记录原始数据（截断防膨胀） =====
          logger.error(`[${requestId}] 解析响应数据失败: ${e instanceof Error ? e.message : '未知错误'}`, e instanceof Error ? e.stack || e.message : undefined, {
            requestId,
            timestamp: completeTimeStr,
            rawDataLength: accumulatedData.length,
            rawData: accumulatedData.length > MAX_RAW_LOG_SIZE
              ? accumulatedData.substring(0, MAX_RAW_LOG_SIZE) + `... [截断，总长度: ${accumulatedData.length}]`
              : accumulatedData
          });
          data = null;
        }
        
        // 修复：如果解析失败但有累积的原始数据，尝试从原始数据中提取内容
        if (!data && accumulatedData.length > 0) {
          logger.debug(`[${requestId}] 数据解析失败，尝试从原始累积数据中恢复`, undefined, { requestId });
          try {
            // 【Bug 修复 - 恢复逻辑取最后一个 content 导致截断】
            // SSE 流式数据中每个 chunk 的 delta.content 是增量内容（如 "芙"/"琳"/"！"），
            // 原恢复逻辑取最后一个 contentMatch，只拿到最后一个增量片段（如 "这"），
            // 导致 28624 字节原始数据只恢复出 4 个字符。
            // 修复：先尝试提取所有 SSE data: 行中的 delta.content 并累加（正确处理流式增量）；
            // 如果没有 delta.content，再回退到取最后一个 message.content（非流式格式）。
            let recoveredContent = '';

            // 策略 1：累加所有 delta.content（流式 SSE 格式）
            const sseDataLines = accumulatedData
              .split('\n')
              .filter(line => line.trim().startsWith('data: '))
              .map(line => line.trim().substring(6))
              .filter(line => line && line !== '[DONE]');
            for (const line of sseDataLines) {
              try {
                const parsed = JSON.parse(line);
                if (parsed.choices?.[0]?.delta?.content) {
                  recoveredContent += parsed.choices[0].delta.content;
                }
              } catch (e) { /* ignore individual line parse errors */ }
            }

            // 策略 2：如果策略 1 无结果，回退到正则匹配最后一个 content（非流式格式）
            if (!recoveredContent) {
              const contentMatch = accumulatedData.match(/"content"\s*:\s*"((?:[^"\\]|\\.)*)"/g);
              if (contentMatch && contentMatch.length > 0) {
                const lastContentMatch = contentMatch[contentMatch.length - 1];
                const contentValue = lastContentMatch.match(/"content"\s*:\s*"((?:[^"\\]|\\.)*)"/)?.[1];
                if (contentValue) {
                  recoveredContent = contentValue;
                }
              }
            }

            if (recoveredContent) {
              const unescapedContent = recoveredContent.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
              data = {
                choices: [{
                  message: { content: unescapedContent },
                  finish_reason: 'stop'
                }]
              };
              // ===== 出参日志：一份完整出参（从原始数据恢复，不截断）=====
              logger.info(
                `[${requestId}] ◀ 出参 | AI完整回复（${unescapedContent.length} 字符，从原始数据恢复）`,
                unescapedContent
              );
            }
          } catch (recoveryError) {
            logger.warn(`[${requestId}] 从原始数据恢复内容失败`, undefined, {
              requestId,
              error: recoveryError instanceof Error ? recoveryError.message : String(recoveryError)
            });
          }
        }
        
        // 发送流式响应完成信号（仅显式流式调用方；内部强制流式不广播事件）
        // 【重点标记】修复：此前检查 data?.content?.length，但 SSE 解析后内容在
        // data?.choices?.[0]?.message?.content，导致日志永远显示 0 chars，误导诊断。
        if (wantsStreaming) {
          const completeContentLength = data?.choices?.[0]?.message?.content?.length
            || data?.choices?.[0]?.text?.length
            || data?.content?.length
            || 0;
          console.log(`[ai-handler] [${requestId}] Sending ai:stream:complete event to renderer (content length: ${completeContentLength} chars, data is null: ${data === null})`);
          // 【流式监听器泄漏与跨请求串扰修复】complete 事件携带 requestId，渲染进程据此过滤
          event.sender.send('ai:stream:complete', { data, requestId });
          console.log(`[ai-handler] [${requestId}] ai:stream:complete event sent`);
        }
        
        // 清理 AbortController
        activeRequests.delete(senderId);
        
        return {
          success: true,
          data
        };
      } catch (fetchError) {
        // 清理 AbortController 和超时定时器
        activeRequests.delete(senderId);
        
        // [2026-11-10] 空闲计时器改用 idleGuard 撤防：流式分支已不再自持 timeoutId，
        // 若还按旧写法清理，异常退出后残留的计时器会晚 120s 打一条假的「空闲超时」日志。
        disarmIdleTimeout();
        if (connectionTimeoutId) {
          clearTimeout(connectionTimeoutId);
        }
        throw fetchError;
      }
    } else {
      // 普通响应
      // 使用 Node.js 的 fetch (Electron 支持)
      const controller = new AbortController();
      let timeoutId: NodeJS.Timeout | undefined;
      
      // 超时策略：连接超时（用户设置或默认 120s 兜底）+ 请求超时（用户设置或默认 300s，调用方可覆盖）
      // 调用方显式传 timeout=0 表示"完全无限制"：同时跳过连接超时与请求超时。
      // 非流式 LLM 生成完成前不返回响应头，只跳过请求超时而保留连接超时的话，
      // 长生成仍会在 connection_timeout（默认 120s）处被中止并报"请求超时"。
      const { connectionTimeout: configuredConnectionTimeout, requestTimeout: configuredRequestTimeout } = getTimeoutSettingsFromConfig();
      const callerUnlimited = timeout === 0;
      const CONNECTION_TIMEOUT = callerUnlimited ? 0 : configuredConnectionTimeout;
      const effectiveTimeout = callerUnlimited ? 0 : (timeout || configuredRequestTimeout);

      // 设置连接超时检测
      let connectionTimeoutId: NodeJS.Timeout | undefined;
      if (CONNECTION_TIMEOUT > 0) {
        connectionTimeoutId = setTimeout(() => {
          logger.warn(`[${requestId}] AI 请求连接超时 (${CONNECTION_TIMEOUT}ms)，正在中止请求`, undefined, {
            requestId,
            timestamp: new Date().toISOString(),
            url: url,
            connectionTimeout: CONNECTION_TIMEOUT
          });
          controller.abort();
        }, CONNECTION_TIMEOUT);
      }
      
      // 设置请求超时（无超时限制）
      if (effectiveTimeout > 0) {
        timeoutId = setTimeout(() => {
          logger.warn(`[${requestId}] AI 请求响应超时 (${effectiveTimeout}ms)，正在中止请求`, undefined, {
            requestId,
            timestamp: new Date().toISOString(),
            url: url,
            requestTimeout: effectiveTimeout
          });
          controller.abort();
        }, effectiveTimeout);
      }
      
      // 注册 AbortController 到 activeRequests，使 ai:cancel 能中止非流式请求
      const senderId = event.sender.id;
      activeRequests.set(senderId, { controller, timeoutId, connectionTimeoutId });

      try {
        const response = await fetch(url, {
          method,
          headers,
          body: JSON.stringify(effectiveBody),
          signal: controller.signal
        });

        // 连接成功，清除连接超时
        clearTimeout(connectionTimeoutId);

        if (timeoutId) {
          clearTimeout(timeoutId);
        }

        // 记录响应时间（非流式下即总耗时）与状态码，供最终精简统计使用
        const endTime = new Date();
        const endTimeStr = endTime.toISOString();
        const responseTime = endTime.getTime() - startTime.getTime();

        if (!response.ok) {
          try {
            const errorText = await response.text();
            logger.error(`[${requestId}] 响应失败: ${response.status} ${response.statusText}`, undefined, {
              requestId,
              errorType: 'NetworkError',
              errorLocation: 'aiHandlers.ts:handleRequest:nonStreaming:responseNotOk',
              timestamp: endTimeStr,
              status: response.status,
              statusText: response.statusText,
              url: url,
              method: method,
              response_time_ms: responseTime,
              errorText: errorText
            });
            
            // 尝试解析错误响应
            let errorDetails = errorText;
            try {
              const errorJson = JSON.parse(errorText);
              errorDetails = JSON.stringify(errorJson, null, 2);
            } catch (e) {
              // 非JSON错误响应，使用原始文本
            }
            
            return {
              success: false,
              error: `HTTP ${response.status}: ${response.statusText}`,
              details: errorDetails,
              statusCode: response.status,
              statusText: response.statusText
            };
          } catch (textError) {
            logger.error(`[${requestId}] 读取错误响应失败: ${textError instanceof Error ? textError.message : '未知错误'}`, textError instanceof Error ? textError.stack || textError.message : undefined, {
              requestId,
              timestamp: new Date().toISOString(),
              status: response.status,
              url: url,
              response_time_ms: responseTime
            });
            return {
              success: false,
              error: `HTTP ${response.status}: ${response.statusText}`,
              details: '无法读取错误响应内容',
              statusCode: response.status,
              statusText: response.statusText
            };
          }
        }
        
        try {
          const data = await response.json();
          // ===== 出参日志：一份完整出参（非流式，不截断）=====
          logger.info(
            `[${requestId}] ◀ 出参 | AI完整回复（非流式）`,
            JSON.stringify(data, null, 2)
          );
          // ===== 精简统计日志 =====
          logger.info(
            `[${requestId}] 统计 | status=${response.status} | total=${responseTime}ms | bytes=${JSON.stringify(data).length}`,
            undefined,
            { requestId, timestamp: new Date().toISOString() }
          );
          // 清理 activeRequests 中的 AbortController
          activeRequests.delete(senderId);
          return {
            success: true,
            data
          };
        } catch (jsonError) {
          logger.error(`[${requestId}] 解析JSON响应失败: ${jsonError instanceof Error ? jsonError.message : '未知错误'}`, jsonError instanceof Error ? jsonError.stack || jsonError.message : undefined, {
            requestId,
            errorType: 'SyntaxError',
            errorLocation: 'aiHandlers.ts:handleRequest:nonStreaming:jsonParse',
            timestamp: new Date().toISOString(),
            url: url,
            method: method,
            response_time_ms: responseTime
          });
          return {
            success: false,
            error: '解析响应失败',
            details: `无法解析API响应为JSON: ${jsonError instanceof Error ? jsonError.message : '未知错误'}`
          };
        }
      } catch (fetchError) {
        if (timeoutId) {
          clearTimeout(timeoutId);
        }
        // 清理 activeRequests 中的 AbortController
        activeRequests.delete(senderId);
        throw fetchError;
      }
    }
  } catch (error) {
    // 记录异常时间
    const endTime = new Date();
    const endTimeStr = endTime.toISOString();
    const responseTime = endTime.getTime() - startTime.getTime();

    logger.error(`[${requestId}] 请求异常: ${error instanceof Error ? error.message : '未知错误'}`, error instanceof Error ? error.stack || error.message : undefined, {
      requestId,
      errorType: error instanceof Error ? error.name : 'UnknownError',
      errorLocation: 'aiHandlers.ts:handleRequest:catch',
      timestamp: endTimeStr,
      response_time_ms: responseTime,
      requestConfig: {
        url: requestConfig.url,
        method: requestConfig.method,
        timeout: requestConfig.timeout,
        streaming: requestConfig.streaming
      }
    });

    // 【流式监听器泄漏与跨请求串扰修复】流式请求失败/中断时补发终止事件。
    // 此前主进程从不发送 'ai:stream:error'（渲染进程的 error 监听是死代码），
    // 中断/超时/网络异常路径只依赖 invoke 返回值触发清理；一旦渲染进程依赖
    // 事件驱动清理（或事件时序异常），失败请求的 chunk 监听器将永久滞留，
    // 把后续请求的流式内容累加进旧字段。此事件与 complete 一样携带 requestId。
    if (requestConfig?.streaming && !event.sender.isDestroyed()) {
      try {
        event.sender.send('ai:stream:error', {
          requestId,
          message: error instanceof Error ? error.message : String(error),
          errorType: error instanceof Error ? error.name : 'UnknownError'
        });
      } catch (sendError) {
        logger.warn(`[${requestId}] 发送 ai:stream:error 事件失败`, sendError instanceof Error ? sendError.stack || sendError.message : undefined);
      }
    }

    // 检查是否为网络错误
    if (error instanceof Error) {
      if (error.message.includes('fetch failed')) {
        logger.error(`[${requestId}] 网络错误: 无法连接到API服务器`, error.stack || error.message, {
          requestId,
          errorType: 'NetworkError',
          errorLocation: 'aiHandlers.ts:handleRequest:catch:networkError',
          timestamp: endTimeStr,
          url: requestConfig.url,
          method: requestConfig.method,
          response_time_ms: responseTime
        });
        return {
          success: false,
          error: '网络错误: 无法连接到API服务器',
          details: '请检查服务器是否运行或网络连接是否正常。如果使用本地服务器，请确保服务器已启动并监听在指定端口。',
          errorType: 'network'
        };
      } else if (streamIdleTimedOut) {
        logger.error(`[${requestId}] 流式空闲超时: ${IDLE_TIMEOUT_MS}ms 没有收到任何新数据`, error.stack || error.message, {
          requestId,
          errorType: 'TimeoutError',
          errorLocation: 'aiHandlers.ts:handleRequest:catch:idleTimeout',
          timestamp: endTimeStr,
          url: requestConfig.url,
          method: requestConfig.method,
          idleTimeout: IDLE_TIMEOUT_MS,
          response_time_ms: responseTime
        });
        return {
          success: false,
          error: '流式响应中断（长时间无新数据）',
          details: `连续 ${IDLE_TIMEOUT_MS}ms 没有收到任何新数据，已中止；这不是总时长限制（流只要还在出字就一直等），服务端恢复后可继续使用。`,
          errorType: 'timeout'
        };
      } else if (error.message.includes('abort')) {
        logger.error(`[${requestId}] 请求超时: API请求超过了设定的超时时间`, error.stack || error.message, {
          requestId,
          errorType: 'TimeoutError',
          errorLocation: 'aiHandlers.ts:handleRequest:catch:timeoutError',
          timestamp: endTimeStr,
          url: requestConfig.url,
          method: requestConfig.method,
          timeout: requestConfig.timeout,
          response_time_ms: responseTime
        });
        return {
          success: false,
          error: '请求超时',
          details: 'API请求超过了设定的超时时间，请检查服务器响应速度或增加超时设置。',
          errorType: 'timeout'
        };
      } else if (error.message.includes('No response body')) {
        logger.error(`[${requestId}] 响应错误: API服务器没有返回响应体`, error.stack || error.message, {
          requestId,
          errorType: 'ResponseError',
          errorLocation: 'aiHandlers.ts:handleRequest:catch:responseError',
          timestamp: endTimeStr,
          url: requestConfig.url,
          method: requestConfig.method,
          response_time_ms: responseTime
        });
        return {
          success: false,
          error: '响应错误',
          details: 'API服务器没有返回响应体，请检查服务器配置。',
          errorType: 'response'
        };
      }
    }
    
    return {
      success: false,
      error: error instanceof Error ? error.message : '未知错误',
      details: String(error),
      errorType: 'unknown'
    };
  }
});

// 获取 AI 引擎可用模型列表（OpenAI 兼容 /v1/models 端点）
ipcMain.handle('ai:listModels', async (_event, params: { apiUrl?: string; apiKey?: string; apiKeyTransmission?: string }) => {
  try {
    const { apiUrl, apiKey } = params;
    if (!apiUrl) {
      return { success: false, models: [], error: '未配置 API 地址' };
    }

    // [2026-11-29] 与「测试连通性 / 聊天」共用同一套地址规范化口径（src/shared/utils/apiUrl.ts），
    // 避免出现「模型列表能通、聊天 404」的割裂。
    const modelsUrl = buildModelsUrl(apiUrl);
    if (!modelsUrl) {
      return { success: false, models: [], error: '未配置 API 地址' };
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey.trim()}`;
    }

    logger.info(`Fetching AI models from: ${modelsUrl}`);
    const response = await fetch(modelsUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(15000)
    });

    if (!response.ok) {
      const errorText = await response.text();
      return { success: false, models: [], error: `获取模型列表失败 (${response.status}): ${errorText}` };
    }

    const data = await response.json();
    if (data.data && Array.isArray(data.data)) {
      const modelIds = data.data
        .map((item: any) => item.id || item.model || item.name)
        .filter(Boolean);
      logger.info(`Found ${modelIds.length} AI models`);
      return { success: true, models: modelIds };
    }

    return { success: false, models: [], error: 'API 响应格式不正确' };
  } catch (error) {
    return { success: false, models: [], error: error instanceof Error ? error.message : '未知错误' };
  }
});

// 探测 AI 模型能力（Spec: add-model-capability-detection-and-image-recognition / Task 3）
// 并行探测 vision / thinking / tool-calling 等能力，供前端在连通性测试后展示徽章
// [2026-11-30] 同时探测模型元数据（上下文窗口 / 最大输出 token），供测试连通性后自动回填引擎配置。
// 元数据探测失败不影能力探测结果（metadata 为空 + notes 说明原因）。
ipcMain.handle('ai:probeCapabilities', async (_event, args: {
  apiUrl: string;
  apiKey: string;
  apiKeyTransmission: string;
  modelName: string;
}) => {
  try {
    const [capabilities, metadata] = await Promise.all([
      aiService.probeAllCapabilities({
        baseUrl: args.apiUrl,
        apiKey: args.apiKey,
        apiKeyTransmission: args.apiKeyTransmission,
        modelName: args.modelName,
      }),
      probeModelMetadata({
        apiUrl: args.apiUrl,
        apiKey: args.apiKey,
        modelName: args.modelName,
      }).catch((error) => ({
        modelId: args.modelName,
        notes: [`元数据探测异常：${error instanceof Error ? error.message : String(error)}`],
      })),
    ]);
    return { success: true, capabilities, metadata };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
});

/**
 * 中止所有活跃的 AI 请求（用于应用退出时的全局清理）。
 *
 * 遍历 activeRequests Map，逐个调用 controller.abort() 并清理 timeout，
 * 返回被中止的请求数量。与 writingHandlers 的 abortAllActiveRequests（写作智能体）
 * 是不同的清理目标，故命名为 abortAllAIRequests 以示区分。
 */
export function abortAllAIRequests(): number {
  let count = 0;
  for (const [senderId, activeRequest] of activeRequests) {
    try {
      activeRequest.controller.abort();
      // [2026-11-10] 同上：流式看门狗用自己的撤防函数
      activeRequest.disarmIdle?.();
      if (activeRequest.timeoutId) {
        clearTimeout(activeRequest.timeoutId);
      }
      if (activeRequest.connectionTimeoutId) {
        clearTimeout(activeRequest.connectionTimeoutId);
      }
      count++;
    } catch (e) {
      // 单个请求中止失败不影响其他请求的清理
      logger.warn(`中止请求失败 (senderId=${senderId}): ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  activeRequests.clear();
  if (count > 0) {
    logger.info(`应用退出清理：已中止 ${count} 个活跃 AI 请求`);
  }
  return count;
}

export default {};
