// shared/execution-evidence.js - 跨轮历史消息中的真实执行证据（原生 tool_calls 回放）
//
// 背景：面板保存/发送历史时只携带 assistant 的最终文本，工具调用记录（executionLog）被剥离。
// 下一轮模型只能看到自己写过的方案/结论文字，无法区分「计划」与「已执行」，
// 典型故障：历史里讨论过方案 → 用户说「继续」→ 模型把方案结论当已执行直接复述。
//
// 方案：主流 Agent 的原生做法 —— 把历史 assistant 消息的 executionLog 还原成
// assistant(tool_calls) + tool 结果消息对，随历史一起发给模型。
// - 真实的工具调用在协议结构里天然可见，未调工具的那轮只是普通文字消息，模型能直接区分；
// - 不在 assistant 正文里注入任何文本附注，模型不会误把附注当成自己的输出格式去模仿。

// 关键入参白名单：只取定位动作所需的最短信息，绝不把文件正文等大字段带进历史
const PARAM_KEYS = ['action', 'type', 'path', 'filePath', 'file_path', 'file', 'command', 'cmd', 'pattern', 'url', 'query', 'name', 'title', 'target', 'selector'];
const MAX_PARAM_CHARS = 80;
const MAX_ERROR_CHARS = 120;
const MAX_REPLAY_ENTRIES = 10;

/**
 * 把工具入参压成一行可读摘要（最多 3 个白名单键，值截断）
 * @param {object} params
 * @returns {string}
 */
export function summarizeToolParams(params) {
  if (!params || typeof params !== 'object') return '';
  const parts = [];
  for (const key of PARAM_KEYS) {
    if (parts.length >= 3) break;
    const val = params[key];
    if (val === undefined || val === null || val === '' || typeof val === 'object') continue;
    let s = String(val).replace(/\s+/g, ' ').trim();
    if (!s) continue;
    if (s.length > MAX_PARAM_CHARS) s = s.slice(0, MAX_PARAM_CHARS - 1) + '…';
    parts.push(`${key}=${s}`);
  }
  return parts.join(', ');
}

/** 只保留白名单关键入参的紧凑对象（用于还原 tool_calls.function.arguments） */
function compactToolParams(params) {
  if (!params || typeof params !== 'object') return {};
  const out = {};
  let count = 0;
  for (const key of PARAM_KEYS) {
    if (count >= 3) break;
    const val = params[key];
    if (val === undefined || val === null || val === '' || typeof val === 'object') continue;
    let s = String(val).replace(/\s+/g, ' ').trim();
    if (!s) continue;
    if (s.length > MAX_PARAM_CHARS) s = s.slice(0, MAX_PARAM_CHARS - 1) + '…';
    out[key] = s;
    count++;
  }
  return out;
}

/**
 * 从 executionLog 提取可回放的真实工具调用（仅成功/失败/取消的 tool_exec，取最近 N 条）。
 * 没有任何可用记录时返回空数组 —— 无记录就不臆造证据。
 * @param {Array} executionLog
 * @returns {Array<{name:string,status:string,paramsText:string,paramsObj:object,resultText:string}>}
 */
export function extractExecutionToolRecords(executionLog) {
  if (!Array.isArray(executionLog)) return [];
  const tools = executionLog.filter(
    (e) => e && e.nodeType === 'tool_exec' && (e.status === 'success' || e.status === 'failed' || e.status === 'cancelled'),
  );
  if (tools.length === 0) return [];
  return tools.slice(-MAX_REPLAY_ENTRIES).map((e) => {
    const rawName = e.action?.name || e.nodeName || 'tool';
    // 工具名需符合 OpenAI function name 规范：仅 a-zA-Z0-9_-，最长 64
    const name = String(rawName).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'tool';
    const paramsText = summarizeToolParams(e.action?.params);
    const paramsObj = compactToolParams(e.action?.params);
    let resultText = 'OK';
    if (e.status === 'cancelled') {
      resultText = 'CANCELLED';
    } else if (e.status === 'failed') {
      const err = e.error ? String(e.error).replace(/\s+/g, ' ').trim().slice(0, MAX_ERROR_CHARS) : '';
      resultText = err ? `ERROR: ${err}` : 'ERROR';
    } else if (paramsText) {
      resultText = `OK (${paramsText})`;
    }
    return { name, status: e.status, paramsText, paramsObj, resultText };
  });
}

/**
 * 把单条历史消息展开为发送用的消息序列（纯函数，不修改原对象）。
 * - 非 assistant / 已有真实 tool_calls：原样返回；
 * - 有真实工具执行记录：展开为 assistant(tool_calls) + 多条 tool 结果 + （若有正文）原 assistant 文本；
 * - 没有工具执行记录（计划/讨论/纯文本回答）：不注入任何附注，原样返回。
 * @param {object} msg
 * @param {string|number} [seed] - 生成 tool_call id 的唯一锚点（建议用 messageId 或序号）
 * @returns {Array<object>}
 */
export function expandHistoryMessageForSend(msg, seed = 'h') {
  if (!msg || msg.role !== 'assistant') return [msg];
  if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) return [msg];
  if (!Array.isArray(msg.executionLog)) return [msg];
  const records = extractExecutionToolRecords(msg.executionLog);
  if (records.length === 0) return [msg];

  const safeSeed = String(seed ?? 'h').replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 24) || 'h';
  const toolCalls = records.map((r, i) => ({
    id: `call_hist_${safeSeed}_${i}`,
    type: 'function',
    function: { name: r.name, arguments: JSON.stringify(r.paramsObj) },
  }));
  const toolMessages = records.map((r, i) => ({
    role: 'tool',
    tool_call_id: `call_hist_${safeSeed}_${i}`,
    content: r.resultText,
  }));
  const replayAssistant = { role: 'assistant', content: '', tool_calls: toolCalls };
  // DeepSeek 等思考模型要求带 tools 的历史 assistant 消息回传 reasoning_content；
  // 沿用原消息的思考内容，由后续 attachReasoningContentToHistory 按模型能力映射字段名
  const reasoning = msg.reasoningContent || msg.reasoning_content;
  if (typeof reasoning === 'string' && reasoning) replayAssistant.reasoningContent = reasoning;
  const replay = [replayAssistant, ...toolMessages];
  if (typeof msg.content === 'string') {
    if (msg.content.trim()) replay.push(msg);
  } else if (Array.isArray(msg.content) && msg.content.length > 0) {
    replay.push(msg);
  }
  return replay;
}
