// shared/execution-evidence.js - 跨轮历史消息中的真实执行证据标注
//
// 背景：面板发送历史时只携带 assistant 的最终文本，工具调用记录（executionLog）被剥离。
// 下一轮模型只能看到自己写过的方案/结论文字，无法区分「计划」与「已执行」，
// 典型故障：历史里讨论过方案 → 用户说「继续」→ 模型把方案结论当已执行直接复述。
// 这里为被选入上下文的历史 assistant 消息末尾追加一段系统生成的事实记录
// （真实工具调用的名称/状态/关键入参，或明确标注本轮没有任何工具调用），
// 作为模型判断「哪些已做、哪些未做」的执行证据。
import { t, registerTranslations } from './i18n.js';

registerTranslations('zh', {
  execEvidence: {
    header: '[执行记录｜系统生成，唯一可作为完成依据的执行证据]',
    headerNone: '[执行记录｜系统生成]',
    none: '本轮未调用任何工具：以上内容仅为文字回复（可能是计划、讨论或说明），没有任何实际执行动作。',
    withTools: '本轮真实工具调用：',
    more: '- …（更早的 {count} 个调用已省略）',
    fail: '错误',
  },
});

registerTranslations('en', {
  execEvidence: {
    header: '[Execution record | system-generated, the only valid evidence of what was done]',
    headerNone: '[Execution record | system-generated]',
    none: 'No tools were called in this turn: the text above is only a reply (possibly a plan, discussion or explanation) — nothing was actually executed.',
    withTools: 'Actual tool calls in this turn:',
    more: '- ... ({count} earlier calls omitted)',
    fail: 'error',
  },
});

// 关键入参白名单：只取定位动作所需的最短信息，绝不把文件正文等大字段带进历史
const PARAM_KEYS = ['action', 'type', 'path', 'filePath', 'file_path', 'file', 'command', 'cmd', 'pattern', 'url', 'query', 'name', 'title', 'target', 'selector'];
const MAX_PARAM_CHARS = 80;
const MAX_ERROR_CHARS = 120;
const MAX_EVIDENCE_ENTRIES = 10;
const MAX_EVIDENCE_CHARS = 900;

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

/**
 * 从一条消息的 executionLog 生成执行证据附录。
 * executionLog 不是数组时返回空串（无记录则不臆造证据）；
 * 没有 tool_exec 记录时，只有确认该轮确实走过 Agent 循环才标注「未调用任何工具」：
 * 以带 apiRequest 的 api_call 节点为准（react-loop 每轮迭代都会写，说明当时工具
 * 可用且日志在记）。旧会话/日志丢失的空日志、以及非 ReAct 路径（未启用工具的
 * 纯对话、定时/外部任务的无工具模式，其 usage 包装节点没有 apiRequest）都不标注，
 * 避免误导模型和浪费 token。
 * @param {Array} executionLog
 * @returns {string} 以 \n\n 开头的附录文本，或空串
 */
export function buildExecutionEvidenceNote(executionLog) {
  if (!Array.isArray(executionLog)) return '';
  const tools = executionLog.filter(
    (e) => e && e.nodeType === 'tool_exec' && (e.status === 'success' || e.status === 'failed' || e.status === 'cancelled'),
  );
  if (tools.length === 0) {
    const hasAgentTrace = executionLog.some((e) => e && e.nodeType === 'api_call' && e.apiRequest);
    if (!hasAgentTrace) return '';
    return `\n\n${t('execEvidence.headerNone')} ${t('execEvidence.none')}`;
  }
  const shown = tools.slice(-MAX_EVIDENCE_ENTRIES);
  const lines = [];
  const omitted = tools.length - shown.length;
  if (omitted > 0) lines.push(t('execEvidence.more', { count: omitted }));
  for (const e of shown) {
    const name = e.action?.name || e.nodeName || 'tool';
    const mark = e.status === 'success' ? '✓' : (e.status === 'cancelled' ? '⊘' : '✗');
    const params = summarizeToolParams(e.action?.params);
    let line = `- ${name} ${mark}${params ? ` (${params})` : ''}`;
    if (e.status !== 'success' && e.error) {
      const err = String(e.error).replace(/\s+/g, ' ').trim().slice(0, MAX_ERROR_CHARS);
      line += ` — ${t('execEvidence.fail')}: ${err}`;
    }
    lines.push(line);
  }
  let body = `${t('execEvidence.header')}\n${t('execEvidence.withTools')}\n${lines.join('\n')}`;
  if (body.length > MAX_EVIDENCE_CHARS) body = body.slice(0, MAX_EVIDENCE_CHARS - 1) + '…';
  return `\n\n${body}`;
}

/**
 * 为历史 assistant 消息补执行证据（纯函数，不修改原对象）。
 * - 非 assistant、无 executionLog 字段或日志为空（旧数据/无工具对话）、已有真实 tool_calls 的消息原样返回；
 * - content 为字符串：直接追加；为多段数组：追加一个 text part。
 * @param {object} msg
 * @returns {object}
 */
export function annotateHistoryMessage(msg) {
  if (!msg || msg.role !== 'assistant') return msg;
  if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) return msg;
  if (!Array.isArray(msg.executionLog)) return msg;
  const note = buildExecutionEvidenceNote(msg.executionLog);
  if (!note) return msg;
  if (typeof msg.content === 'string') {
    return { ...msg, content: msg.content + note };
  }
  if (Array.isArray(msg.content)) {
    return { ...msg, content: [...msg.content, { type: 'text', text: note }] };
  }
  return msg;
}
