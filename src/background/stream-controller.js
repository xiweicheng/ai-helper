import logger from '../shared/logger.js';
import { DEFAULT_STREAM_IDLE_TIMEOUT_MS } from '../shared/chat-client.js';
import { getSessionPorts } from './state.js';

// background/stream-controller.js - 流式输出控制器
// 负责 SSE 解析、chunk 节流发送、usage 提取、tool_calls 检测

/**
 * 流式消息出口：有面板端口就只走端口，没有才回退广播。
 *
 * 为什么不是「端口 + 广播」双发：双通道会带来重复消费与跨通道乱序，必须再引入
 * 序号去重和 ACK 收敛，而上一版正是栽在这套机制里（去重写重了一次，chunk 被整批丢弃，
 * 表现为工具跑完才一次性渲染）。单通道没有这些问题：端口本身 FIFO，START → CHUNK →
 * TOOL_CALL → DONE 的顺序天然成立。
 *
 * 同一轮的生命周期消息（START/CHUNK/TOOL_CALL/TOOL_RESULT/DONE/API_COMPLETE/API_ERROR）
 * 必须走同一个出口，否则又会退化成双通道，重新引入乱序风险。
 *
 * @param {string|null} sessionId
 * @param {Object} message
 */
export function sendStreamMessage(sessionId, message) {
  const ports = getSessionPorts(sessionId);
  if (ports.length > 0) {
    let delivered = 0;
    for (const port of ports) {
      try {
        port.postMessage(message);
        delivered++;
      } catch {
        // 端口刚好断开（面板关闭/刷新竞态）：其余端口仍在就继续，全失败则回退广播
      }
    }
    if (delivered > 0) return;
  }
  // 无端口（面板全关/端口刚断开）或端口全部投递失败：回退广播，行为与改造前一致。
  // 扩展重载瞬间 sendMessage 可能同步抛错，这里一并兜住，避免影响 ReAct 主循环。
  try {
    chrome.runtime.sendMessage(message).catch(() => {});
  } catch { /* 扩展上下文失效：丢弃这条 UI 消息，不影响任务本身 */ }
}

// 流式读取空闲超时：收到响应头后 apiTimeout 即失效（fetchWithTimeout 会 clearTimeout 并移除监听），
// outerWatchdog 也在 readSSEStream 之前被清除，故空闲超时是"流式数据卡住"的唯一自动保护。
// 每次收到数据块重置计时，仅当持续该时长无任何 SSE 事件才判定卡住并中断。
// 单一来源：与辅助调用 readChatSSE 共用 shared/chat-client 的同一预算，避免两处硬编码漂移。
export const STREAM_IDLE_TIMEOUT_MS = DEFAULT_STREAM_IDLE_TIMEOUT_MS;

/**
 * 归一化 tool_calls 数组：过滤稀疏数组空洞与无效元素，并补齐缺失的 id。
 * 服务商 SSE 的 tool_calls index 可能跳号（如直接从 1 开始），controller.toolCalls 会形成
 * 稀疏数组；稀疏数组经 chrome.runtime.sendMessage 的 JSON 序列化后空洞会变成 null，
 * 导致侧边栏渲染工具卡片时读取 tc.function 抛 TypeError。
 * @param {Array} toolCalls
 * @returns {Array} 稠密数组（新数组，元素为新对象）
 */
export function normalizeToolCalls(toolCalls) {
  if (!Array.isArray(toolCalls)) return [];
  return toolCalls
    .filter(tc => tc && typeof tc === 'object')
    .map(tc => ({
      ...tc,
      id: tc.id || `tc_fb_${crypto.randomUUID().slice(0, 8)}`
    }));
}

/**
 * SSE 数据块解析器
 * 支持 OpenAI 兼容格式的 SSE 流
 *
 * @param {string} sessionId - 会话 ID
 * @param {Object} streamConfig - 流式配置 { streamEnabled, streamChunkDelay }
 */
export class StreamController {
  constructor(sessionId, streamConfig, options = {}) {
    this.sessionId = sessionId;
    this.callId = options.callId || null;
    this.config = streamConfig;
    this.fullContent = '';
    this.reasoningContent = '';  // DeepSeek thinking mode 的推理内容
    this.usage = null;
    this.toolCalls = [];
    this.isStreaming = false;
    this.lastSendTime = 0;
    this._pendingChunk = '';
    this._streamStarted = !!options.preStarted;
    this._streamDone = false;
    // 支持自定义消息发送函数和消息类型前缀（用于向 content script 发送流式消息）
    // 默认出口按会话定向：有面板端口就只投端口，没有才回退广播（见 sendStreamMessage）。
    // 带 typePrefix 的是 content script / 页面浮层通道，接收方不是侧边栏面板，保持广播。
    const typePrefix = options.typePrefix || '';
    this._sendFn = options.sendFn || ((msg) => {
      if (typePrefix) {
        // 页面浮层/划词通道：接收方是 content script，保持广播
        try { chrome.runtime.sendMessage(msg).catch(() => {}); } catch { /* 上下文失效：忽略 */ }
        return;
      }
      sendStreamMessage(this.sessionId, msg);
    });
    this._typePrefix = typePrefix;
  }

  /**
   * 处理单行 SSE 数据
   * 返回 { type: 'content' | 'tool_call' | 'done' | 'ignore' }
   */
  feedLine(line) {
    if (!line || line.startsWith(':')) {
      return { type: 'ignore' };
    }

    let jsonStr = null;
    if (line.startsWith('data:')) {
      jsonStr = line.substring(5).replace(/^\s+/, '');
    }
    if (jsonStr === null) {
      return { type: 'ignore' };
    }

    if (jsonStr === '[DONE]') {
      return { type: 'done' };
    }

    let chunk;
    try {
      chunk = JSON.parse(jsonStr);
    } catch {
      return { type: 'ignore' };
    }

    // 提前提取 usage：OpenAI 兼容 API 在 stream_options.include_usage 时，
    // usage 在独立的最终 chunk 中返回，该 chunk 的 choices 为空 []，
    // 必须在 !choice 检查之前提取，否则会被下方的 ignore 跳过
    if (chunk.usage) {
      this.usage = chunk.usage;
    }

    const choice = chunk.choices?.[0];
    if (!choice) {
      return { type: 'ignore' };
    }

    const delta = choice.delta || {};
    
    const finishReason = choice.finish_reason;

    // 推理内容（DeepSeek thinking mode 的 reasoning_content，需原样回传给 API）
    if (delta.reasoning_content) {
      this.reasoningContent += delta.reasoning_content;
    }

    // 内容增量
    if (delta.content) {
      this.fullContent += delta.content;
    }

    // 工具调用增量（必须在 finish_reason 之前处理，因为最后一个 chunk 可能同时包含 tool_calls 和 finish_reason）
    if (delta.tool_calls) {
      for (const tc of delta.tool_calls) {
        const idx = tc.index || 0;
        if (!this.toolCalls[idx]) {
          this.toolCalls[idx] = {
            id: tc.id || '',
            type: 'function',
            function: { name: '', arguments: '' }
          };
        }
        if (tc.id) this.toolCalls[idx].id = tc.id;
        if (tc.function?.name) this.toolCalls[idx].function.name += tc.function.name;
        if (tc.function?.arguments) {
          // 防御：某些代理 API 可能返回已解析的 arguments 对象
          const argVal = typeof tc.function.arguments === 'string'
            ? tc.function.arguments
            : JSON.stringify(tc.function.arguments);
          this.toolCalls[idx].function.arguments += argVal;
        }
      }
    }

    // 最终状态（必须在 delta 处理之后，确保最后一个 chunk 的数据不丢失）
    if (finishReason === 'stop') {
      // 如果最后一个 chunk 同时包含 content 和 finish_reason，
      // 先发送 content chunk，下一次循环遇到 [DONE] 或 reader 结束时再触发 finish
      if (delta.content) {
        return { type: 'content', content: delta.content };
      }
      return { type: 'done' };
    }

    if (finishReason === 'length') {
      // token 限制导致截断，按 done 处理但标记截断
      if (delta.content) {
        return { type: 'content', content: delta.content };
      }
      return { type: 'done', truncated: true };
    }

    if (finishReason === 'tool_calls') {
      // 打印完整的 tool_calls 摘要（而非每个 chunk 都打印）
      logger.debug(`[StreamController] tool_calls complete: ${this.toolCalls.length} call with `, 
        this.toolCalls.map(tc => ({ name: tc.function?.name, argsLen: tc.function?.arguments?.length })));
      return { type: 'tool_calls' };
    }

    // 有内容增量但没有 finish_reason，发送给 side panel
    if (delta.content) {
      return { type: 'content', content: delta.content };
    }

    // delta.tool_calls 中间 chunk：仅累积参数，不退出循环，等待 finish_reason
    if (delta.tool_calls) {
      return { type: 'accumulating' };
    }

    return { type: 'ignore' };
  }

  /**
   * 发送 STREAM_START 消息
   */
  sendStart() {
    if (this._streamStarted) return;
    this._streamStarted = true;
    this.isStreaming = true;
    this._sendFn({
      type: this._typePrefix + 'STREAM_START',
      sessionId: this.sessionId,
      callId: this.callId
    });
  }

  /**
   * 发送内容增量 chunk（节流合并）
   */
  sendChunk(content) {
    this._pendingChunk += content;

    const now = Date.now();
    const delay = this.config.streamChunkDelay || 0;

    if (now - this.lastSendTime < delay) {
      return; // 节流中，累积到下次
    }

    this._flushChunk();
  }

  /**
   * 强制刷新缓冲区
   */
  _flushChunk() {
    if (!this._pendingChunk) return;

    this.sendStart(); // 确保先发 start

    this._sendFn({
      type: this._typePrefix + 'STREAM_CHUNK',
      sessionId: this.sessionId,
      callId: this.callId,
      delta: this._pendingChunk
    });

    this._pendingChunk = '';
    this.lastSendTime = Date.now();
  }

  /**
   * 流结束：发送 STREAM_DONE + 收集完整数据
   */
  finish() {
    this._flushChunk(); // 发送剩余缓冲区
    this.isStreaming = false;

    const normalizedToolCalls = normalizeToolCalls(this.toolCalls);

    this._sendFn({
      type: this._typePrefix + 'STREAM_DONE',
      sessionId: this.sessionId,
      callId: this.callId,
      finalContent: this.fullContent,
      reasoningContent: this.reasoningContent || null,
      usage: this.usage,
      toolCalls: normalizedToolCalls.length > 0 ? normalizedToolCalls : null
    });
  }

  /**
   * 发送工具调用通知（ReAct 循环中截获 tool_calls）
   */
  sendToolCallNotification() {
    this._flushChunk();

    this._sendFn({
      type: this._typePrefix + 'STREAM_TOOL_CALL',
      sessionId: this.sessionId,
      callId: this.callId,
      toolCalls: this.toolCalls,
      thinkingContent: this.fullContent
    });
  }

  /**
   * 重置控制器（为下一轮 ReAct 迭代）
   */
  reset() {
    this._flushChunk();
    this.fullContent = '';
    this.reasoningContent = '';
    this.usage = null;
    this._streamDone = false;
    this.toolCalls = [];
    this._pendingChunk = '';
    this._streamStarted = false;
    this.isStreaming = false;
  }

  /**
   * 获取最终结果（兼容现有返回格式）
   */
  getResult() {
    const normalizedToolCalls = normalizeToolCalls(this.toolCalls);
    return {
      content: this.fullContent,
      reasoningContent: this.reasoningContent || null,
      usage: this.usage,
      toolCalls: normalizedToolCalls.length > 0 ? normalizedToolCalls : null
    };
  }
}

/**
 * 从 ReadableStream 读取 SSE 并逐行交给 StreamController
 * 返回 { content, usage, toolCalls }
 */
export async function readSSEStream(reader, controller, abortSignal, idleTimeoutMs = STREAM_IDLE_TIMEOUT_MS) {
  const decoder = new TextDecoder();
  let buffer = '';
  // tool_calls 收束后的尾部读取宽限：仅等紧随其后的 usage chunk / [DONE]，
  // 个别网关不发 [DONE] 也不关流，不能按整段空闲超时把工具执行拖住
  const TOOL_CALLS_TAIL_GRACE_MS = 2000;
  let toolCallsNotified = false;
  let toolCallsTailDeadline = 0;

  // 立即通知 Side Panel 流式输出开始，不等首帧内容
  controller.sendStart();

  // 检测到 tool_calls 后发送一次 STREAM_TOOL_CALL 通知前端
  // 这样前端能更早地显示工具执行状态，避免极快工具（如 7ms）的执行中状态不可见
  const notifyToolCalls = () => {
    if (toolCallsNotified) return;
    toolCallsNotified = true;
    // 尾部总宽限按绝对截止时间计算（不随 keep-alive 等无意义数据重置），
    // 否则持续保活但永不关流的网关会把工具执行无限拖住
    toolCallsTailDeadline = Date.now() + TOOL_CALLS_TAIL_GRACE_MS;
    const normalizedToolCalls = normalizeToolCalls(controller.toolCalls);

    // 将规范化后的 IDs 写回，确保 react-loop.js 后续获取的结果使用相同的 ID
    controller.toolCalls = normalizedToolCalls;

    // 先发送累积的 content chunk，确保思考内容在工具卡片之前显示
    controller._flushChunk();

    // 双重保险：检查 streamEnabled 配置，子任务禁用流式输出时不发送 STREAM_TOOL_CALL
    // 即使 reactLoop 中的条件检查被绕过，此处也能防止消息泄漏
    if (!controller.config || controller.config.streamEnabled !== false) {
      // 不要在 _sendFn 的返回值上链 .catch：默认出口是同步的（端口投递 / 内部已兜住广播异常），
      // 返回 undefined，链 .catch 会抛 TypeError 把整条流打断
      controller._sendFn({
        type: controller._typePrefix + 'STREAM_TOOL_CALL',
        sessionId: controller.sessionId,
        callId: controller.callId,
        toolCalls: normalizedToolCalls,
        thinkingContent: controller.fullContent
      });
    }
  };

  // 空闲超时计时器：每轮 reader.read() 前创建、返回后清除，实现"持续无数据才超时"。
  // 正常流式（含 reasoning 增量）会持续收到 chunk 而不断重置，不会误触发。
  let idleTimer = null;
  const clearIdleTimer = () => { if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; } };
  const createIdleRacer = (waitMs = idleTimeoutMs) => new Promise((_, reject) => {
    idleTimer = setTimeout(() => {
      const err = new Error(`Stream idle timeout: no SSE data received for ${waitMs}ms`);
      err.name = 'StreamIdleTimeout';
      err.idleMs = waitMs;
      reject(err);
    }, waitMs);
  });

  try {
    while (true) {
      // 工具调用尾部总宽限到点仍未收到 [DONE]/流关闭：按工具调用结果已收齐正常收尾
      let tailRemaining = idleTimeoutMs;
      if (toolCallsNotified) {
        tailRemaining = toolCallsTailDeadline - Date.now();
        if (tailRemaining <= 0) {
          try { await reader.cancel(); } catch { /* ignore */ }
          return { status: 'tool_calls', ...controller.getResult() };
        }
      }

      // 使用 Promise.race 确保 abort / 空闲超时 能立即中断 reader.read()
      let readResult;
      let cleanupAbortListener = () => {};
      try {
        const racers = [reader.read(), createIdleRacer(toolCallsNotified ? Math.max(tailRemaining, 1) : idleTimeoutMs)];
        if (abortSignal) {
          racers.push(new Promise((_, reject) => {
            if (abortSignal.aborted) {
              reject(new DOMException('Aborted', 'AbortError'));
              return;
            }
            const onAbort = () => {
              reject(new DOMException('Aborted', 'AbortError'));
            };
            abortSignal.addEventListener('abort', onAbort, { once: true });
            cleanupAbortListener = () => abortSignal.removeEventListener('abort', onAbort);
          }));
        }
        readResult = await Promise.race(racers);
      } finally {
        // 确保 reader.read() 先完成时移除 abort 监听器与空闲计时器，防止泄漏
        clearIdleTimer();
        cleanupAbortListener();
      }

      const { done, value } = readResult;
      if (done) break;

      buffer += decoder.decode(value, { stream: false });
      const lines = buffer.split('\n');
      // 最后一个可能是不完整的行
      buffer = lines.pop() || '';

      // tool_calls 已收束：继续读尾部的 usage / [DONE]（同 stop 路径），收到 [DONE] 即收尾
      let tailEnded = false;
      for (const line of lines) {
        const result = controller.feedLine(line.trim());

        if (toolCallsNotified) {
          // 忽略收尾阶段的正文增量，只认流结束标记；
          // 继续读取的关键目的是拿到独立的 usage chunk（stream_options.include_usage）
          if (result.type === 'done') {
            controller._streamDone = true;
            tailEnded = true;
            break;
          }
          continue;
        }

        if (result.type === 'content') {
          controller.sendChunk(result.content);
        } else if (result.type === 'tool_calls') {
          notifyToolCalls();
        } else if (result.type === 'done') {
          // 标记流结束，但不立即返回——继续读取后续 chunk 以提取 usage
          // （OpenAI 兼容 API 的 usage 在独立的最终 chunk 中，choices 为空）
          controller._streamDone = true;
        }
      }
      if (tailEnded) break;
    }

    // 处理剩余的 buffer 行
    if (buffer.trim()) {
      const result = controller.feedLine(buffer.trim());
      if (result.type === 'content') {
        if (!toolCallsNotified) controller.sendChunk(result.content);
      } else if (result.type === 'tool_calls' && !toolCallsNotified) {
        // 与主循环一致：尾部残留的 tool_calls 也必须通知前端，否则工具卡片不会出现
        notifyToolCalls();
      }
    }

    if (toolCallsNotified) {
      // 工具调用轮的流结束不向 UI 发 STREAM_DONE（与既有行为一致），仅回传含 usage 的结果
      return { status: 'tool_calls', ...controller.getResult() };
    }

    controller.finish();
    return { status: 'done', ...controller.getResult() };
  } catch (error) {
    clearIdleTimer();
    if (error.name === 'AbortError') {
      logger.debug('[StreamController] streamingread was already cancel');
      // 不发送 STREAM_DONE，避免残留消息被新任务处理
      throw error;
    } else if (error.name === 'StreamIdleTimeout') {
      if (toolCallsNotified) {
        // 工具调用结果已完整到达，尾部 usage 等不到就按正常收尾（不能把工具轮判成流超时）
        logger.debug(`[StreamController] tool_calls tail wait timeout (${error.idleMs}ms),treat as stream end`);
        try { await reader.cancel(); } catch { /* ignore */ }
        return { status: 'tool_calls', ...controller.getResult() };
      }
      logger.warn(`[StreamController] streamingread idle timeout (${error.idleMs}ms no data),cancel reader`);
      // 主动取消底层流释放连接，否则挂起的 reader.read() 不会结束
      try { await reader.cancel(); } catch { /* ignore */ }
      controller.finish();
      throw error;
    } else {
      logger.error('[StreamController] streamingread error:', error.message);
    }
    controller.finish();
    throw error;
  }
}

// ========== Agent 命令实时输出：合流 ==========
//
// 现场：agent_exec 的 stdout/stderr 每来一帧 WebSocket 输出就发一条消息。跑 build/test
// 时每秒几十到上百条，每条都要跨进程投递 + 前端追加 DOM + 强制滚动布局，是长任务里
// 仅次于正文 chunk 的噪声源。
//
// 做法：按「会话 + execId + 输出类型」合并，80ms 发一条。保留 stderr 独立成条是为了
// 前端仍能按类型分隔着色；单条超过 64KB 立即冲刷，避免大输出在 SW 里攒成巨包。
// AGENT_STREAM_DONE 发出前先把该 execId 的缓冲全部冲刷，保证「输出 → 结束」的顺序。
const AGENT_STREAM_FLUSH_MS = 80;
const AGENT_STREAM_FLUSH_BYTES = 64 * 1024;
const _agentStreamBuffers = new Map(); // `${sessionId}|${execId}|${type}` → 缓冲

function _flushAgentStreamBuffer(key) {
  const buf = _agentStreamBuffers.get(key);
  if (!buf) return;
  _agentStreamBuffers.delete(key);
  if (buf.timer) { clearTimeout(buf.timer); buf.timer = null; }
  if (!buf.data) return;
  sendStreamMessage(buf.sessionId, {
    type: 'AGENT_STREAM',
    sessionId: buf.sessionId,
    execId: buf.execId,
    toolCallId: buf.toolCallId,
    streamType: buf.type,
    data: buf.data,
  });
}

function _flushAgentStreamsForExec(sessionId, execId) {
  for (const [key, buf] of [..._agentStreamBuffers]) {
    if (buf.execId === execId && buf.sessionId === sessionId) _flushAgentStreamBuffer(key);
  }
}

/**
 * 发送 Agent 命令实时输出（合并后发送，见上方说明）
 * @param {string} sessionId - 会话 ID
 * @param {string} execId - Agent 执行 ID
 * @param {string} toolCallId - 工具调用 ID，用于前端关联到对应的工具卡片
 * @param {string} type - 'stdout' | 'stderr'
 * @param {string} data - 输出数据
 */
export function sendAgentStream(sessionId, execId, toolCallId, type, data) {
  if (!execId || !data) return;
  const key = `${sessionId}|${execId}|${type}`;
  let buf = _agentStreamBuffers.get(key);
  if (!buf) {
    buf = { sessionId, execId, toolCallId, type, data: '', timer: null };
    _agentStreamBuffers.set(key, buf);
  }
  buf.toolCallId = toolCallId || buf.toolCallId;
  buf.data += data;
  if (buf.data.length >= AGENT_STREAM_FLUSH_BYTES) {
    _flushAgentStreamBuffer(key);
    return;
  }
  if (!buf.timer) {
    buf.timer = setTimeout(() => _flushAgentStreamBuffer(key), AGENT_STREAM_FLUSH_MS);
  }
}

/**
 * 发送 Agent 命令执行结束
 * @param {string} sessionId - 会话 ID
 * @param {string} execId - Agent 执行 ID
 * @param {string} toolCallId - 工具调用 ID，用于前端关联到对应的工具卡片
 * @param {number} exitCode - 命令退出码
 */
export function sendAgentStreamDone(sessionId, execId, toolCallId, exitCode) {
  _flushAgentStreamsForExec(sessionId, execId);
  sendStreamMessage(sessionId, {
    type: 'AGENT_STREAM_DONE',
    sessionId,
    execId,
    toolCallId,
    exitCode
  });
}
