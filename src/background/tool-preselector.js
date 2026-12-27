// background/tool-preselector.js - 工具预筛选：通过前置规划调用减少工具传递

import { getStoredConfig } from './config.js';
import { applyProviderOverride } from '../shared/model-profiles.js';
import { PRESELECT_MIN_TOOL_COUNT, TOOL_CATEGORY_MAP } from './constants.js';
import { fetchWithRetry } from './tool-executor.js';
import { callChatCompletion, resolveUseStream } from '../shared/chat-client.js';
import { extractTextFromContent } from '../shared/token-counter.js';
import { recordTokenUsage } from './token-recorder.js';
import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';

registerTranslations('zh', {
  preselector: {
    nodeName: '工具预筛选',
    reasonFewTools: '工具数量少',
    reasonExtractFailed: '无法提取用户问题',
    reasonApiFailed: 'API 请求失败: {status}',
    reasonEmptyResult: '模型返回空数组',
    reasonNoMatch: '筛选结果无匹配',
    reasonMalformedEnvelope: '预筛选返回的 JSON 格式非法且无法恢复',
  },
});

registerTranslations('en', {
  preselector: {
    nodeName: 'Tool Pre-filter',
    reasonFewTools: 'Too few tools',
    reasonExtractFailed: 'Unable to extract user question',
    reasonApiFailed: 'API request failed: {status}',
    reasonEmptyResult: 'Model returned empty array',
    reasonNoMatch: 'No matching results after filtering',
    reasonMalformedEnvelope: 'Pre-filter returned malformed JSON that could not be recovered',
  },
});

/**
 * 截断过长内容（仅保留文本部分，避免 Base64 图片污染）
 */
function truncateContent(content, maxLen = 2000) {
  const str = extractTextFromContent(content);
  return str.length > maxLen ? str.substring(0, maxLen) + '...' : str;
}

/**
 * 从消息列表中提取最后一条用户消息（当前问题）
 */
function extractLastUserQuestion(messages) {
  const userMessages = messages.filter(m => m.role === 'user');
  if (userMessages.length === 0) return '';
  return truncateContent(userMessages[userMessages.length - 1].content);
}

/**
 * 提取最近对话历史（排除 system/tool 消息），用于工具预筛选时提供上下文
 * 最多保留最近 HISTORY_COUNT 条 user+assistant 交替消息
 */
const HISTORY_COUNT = 4;

function extractHistoryContext(messages) {
  // 排除 system、tool 角色，只保留 user 和 assistant
  const dialogMessages = messages.filter(m => m.role === 'user' || m.role === 'assistant');
  if (dialogMessages.length === 0) return [];

  // 最后一条 user 消息是当前问题，不包含在历史中
  const lastUserIdx = dialogMessages.map((m, i) => ({ m, i })).filter(x => x.m.role === 'user').pop()?.i;
  if (lastUserIdx === undefined) return [];

  // 取最后一条 user 消息之前的最近 HISTORY_COUNT 条消息作为历史上下文
  const historyBefore = dialogMessages.slice(0, lastUserIdx);
  const recentHistory = historyBefore.slice(-HISTORY_COUNT);

  // 截断每条历史消息的内容，防止 token 过多
  return recentHistory.map(m => ({
    role: m.role,
    content: truncateContent(m.content, 1000)
  }));
}

// 预筛选目录分类展示顺序（与工具面板分类顺序保持一致，动态分类追加到末尾）
const PRESELECT_CATEGORY_LABELS = {
  page_interaction: 'Page Interaction',
  form_operation: 'Form Operations',
  content_extraction: 'Content Extraction',
  tab_management: 'Tab Management',
  bookmark_history: 'Bookmarks & History',
  storage_management: 'Storage & Cookies',
  network_request: 'Network & Search',
  media_output: 'Media & Downloads',
  debug_dev: 'Debugging',
  ai_collaboration: 'AI Collaboration & Tasks',
  local_agent: 'Local Agent',
  mcp: 'MCP Tools',
  knowledge: 'Knowledge Base',
};
const PRESELECT_CATEGORY_ORDER = Object.keys(PRESELECT_CATEGORY_LABELS);

// 仅用于预筛选摘要的通用/低信息参数，不进入能力摘要
const PRESELECT_IGNORED_PARAMS = new Set([
  'tabId', 'waitTime', 'timeout', 'waitForLoad', 'loadTimeout', 'bypassCache', 'pauseMs',
]);
// 对能力判断更有价值的参数名（优先进入摘要，避免机械截取前几个参数）
const PRESELECT_KEY_PARAMS = new Set([
  'action', 'subAction', 'query', 'url', 'selector', 'ref', 'text', 'value', 'path', 'domain',
  'name', 'command', 'pattern', 'content', 'format', 'dataType', 'file', 'image', 'question',
  'title', 'message', 'searchType', 'scope', 'fields', 'optionText', 'key', 'expression',
  'filterUrl', 'filterText', 'css', 'injectMode', 'prompt', 'schedule', 'taskDescription',
  'filterType', 'mode', 'elementTypes', 'triggerSelector', 'optionSelector', 'agentId',
  'task', 'subAgentId', 'prototypeId', 'includeHeaders', 'filePattern', 'fileName',
]);

function cleanPreselectText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function truncatePreselectText(value, maxLen) {
  const text = cleanPreselectText(value);
  if (!text || text.length <= maxLen) return text;
  let cut = text.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  if (lastSpace > maxLen * 0.6) cut = cut.slice(0, lastSpace);
  return cut.trimEnd().replace(/[;,.:\s]+$/, '') + '…';
}

function summarizeToolPurpose(description, maxLen = 240) {
  const text = cleanPreselectText(description);
  if (!text) return '';
  if (text.length <= maxLen) return text;
  const firstSentence = text.match(/^.*?[.!?](?=\s|$)/);
  if (firstSentence && firstSentence[0].length >= 60 && firstSentence[0].length <= maxLen) {
    return firstSentence[0].trim();
  }
  return truncatePreselectText(text, maxLen);
}

function formatPreselectParam(name, schema, required) {
  const segments = [];
  if (Array.isArray(schema?.enum) && schema.enum.length > 0) {
    segments.push(schema.enum.join('/'));
  } else if (schema?.type && schema.type !== 'string') {
    segments.push(schema.type);
  }
  const desc = truncatePreselectText(schema?.description, 45);
  if (desc) segments.push(desc);
  return `${name}${required ? '*' : ''}${segments.length > 0 ? ` (${segments.join('; ')})` : ''}`;
}

function selectPreselectParams(properties = {}, required = []) {
  const requiredSet = new Set(required);
  const requiredNames = [];
  const optionalNames = [];

  for (const name of Object.keys(properties)) {
    // action 枚举统一由 Actions 行展示，避免与 Params 重复
    if (name === 'action' && Array.isArray(properties[name]?.enum) && properties[name].enum.length > 0) {
      continue;
    }
    if (requiredSet.has(name)) requiredNames.push(name);
    else if (!PRESELECT_IGNORED_PARAMS.has(name)) optionalNames.push(name);
  }

  const rankedOptional = optionalNames
    .map((name, index) => {
      const schema = properties[name] || {};
      let score = 0;
      if (PRESELECT_KEY_PARAMS.has(name)) score += 3;
      if (Array.isArray(schema.enum) && schema.enum.length > 0) score += 2;
      if (schema.description) score += 1;
      return { name, index, score };
    })
    .sort((a, b) => (b.score - a.score) || (a.index - b.index));

  const chosenOptional = rankedOptional.slice(0, 5).sort((a, b) => a.index - b.index).map(item => item.name);
  return [...requiredNames, ...chosenOptional];
}

function prettifyPreselectCategory(category) {
  return String(category || 'other')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, ch => ch.toUpperCase());
}

function buildToolSelectionEntry(tool) {
  const fn = tool?.function || {};
  const name = fn.name || tool?.id;
  if (!name) return '';
  const properties = fn.parameters?.properties || {};
  const required = Array.isArray(fn.parameters?.required) ? fn.parameters.required : [];
  const lines = [`- ${name}`];

  const purpose = summarizeToolPurpose(fn.description);
  if (purpose) lines.push(`  Use: ${purpose}`);

  const actionSchema = properties.action;
  if (actionSchema && Array.isArray(actionSchema.enum) && actionSchema.enum.length > 0) {
    const actionRequired = required.includes('action') ? '*' : '';
    const actionDesc = truncatePreselectText(actionSchema.description, 130);
    lines.push(`  Actions${actionRequired}: ${actionSchema.enum.join(' | ')}${actionDesc ? ` — ${actionDesc}` : ''}`);
  }

  const keyParamNames = selectPreselectParams(properties, required);
  if (keyParamNames.length > 0) {
    const requiredSet = new Set(required);
    const paramText = keyParamNames
      .map(paramName => formatPreselectParam(paramName, properties[paramName] || {}, requiredSet.has(paramName)))
      .join(', ');
    lines.push(`  Params: ${paramText}`);
  }
  return lines.join('\n');
}

/**
 * 解析工具分类：getTools() 下发给模型的工具对象不携带 category，
 * 需要回退到内置映射（按 id/name）或动态工具前缀，否则所有工具都会落入 Other 分组。
 */
function resolvePreselectCategory(tool) {
  if (tool?.category) return tool.category;
  const id = tool?.id || '';
  const name = tool?.function?.name || '';
  const mapped = TOOL_CATEGORY_MAP[id] || TOOL_CATEGORY_MAP[name];
  if (mapped) return mapped;
  if (id.startsWith('mcp_') || name.startsWith('mcp_')) return 'mcp';
  if (id.startsWith('knowledge_') || name.startsWith('knowledge_')) return 'knowledge';
  return 'other';
}

/**
 * 构建传给预筛选模型的工具目录：按分类分组 + 结构化摘要（用途 / Actions / 关键参数）。
 * 不改变工具定义本身，也不影响主模型收到的 schema。
 */
export function buildToolSelectionCatalog(tools = []) {
  const groups = new Map();
  for (const tool of tools || []) {
    const fn = tool?.function || {};
    const name = fn.name || tool?.id;
    if (!name) continue;
    const category = resolvePreselectCategory(tool);
    if (!groups.has(category)) groups.set(category, []);
    const entry = buildToolSelectionEntry(tool);
    if (entry) groups.get(category).push(entry);
  }

  const orderedCategories = [
    ...PRESELECT_CATEGORY_ORDER.filter(category => groups.has(category)),
    ...[...groups.keys()].filter(category => !PRESELECT_CATEGORY_ORDER.includes(category)),
  ];

  return orderedCategories.map((category) => {
    const label = PRESELECT_CATEGORY_LABELS[category] || prettifyPreselectCategory(category);
    return `## ${label}\n${groups.get(category).join('\n')}`;
  }).join('\n\n');
}

/**
 * 构建工具预筛选的系统提示词
 */
export function buildPreselectPrompt(tools) {
  const toolCatalog = buildToolSelectionCatalog(tools);

  return `You are an intelligent assistant. Based on the user's question, determine whether tools are needed to complete the task.

Rules:
1. If the question is very simple and you can answer directly (e.g., greetings, general knowledge, simple calculations), provide the answer directly.
2. If the question requires tools to complete (e.g., reading files, searching code, executing commands, fetching real-time information), select the needed tools.

Available tools (grouped by category; * marks a required action or parameter):
${toolCatalog}

Output in JSON format:
- For direct answers: {"type": "answer", "data": "your answer text"}
- When tools are needed: {"type": "tools", "data": ["tool_name_1", "tool_name_2"]}

Strict JSON rules:
- The output must be ONE valid JSON object and nothing else.
- Inside the "data" string value, double quotes MUST be escaped as \\" and newlines as \\n. Never place a raw unescaped double quote inside a string (e.g., when quoting JSON examples in your answer).`;
}

/**
 * 解析工具预筛选的模型返回结果
 *
 * 优先解析新 JSON 格式（response_format: json_object 模式）：
 *   {"type": "answer", "data": "直接回答文本"}
 *   {"type": "tools", "data": ["tool1", "tool2"]}
 *
 * 兜底：若模型不支持 response_format，退回到旧格式提取逻辑
 *
 * @param {string} text - 模型返回的原始文本
 * @returns {{type: 'answer', content: string}|{type: 'tools', tools: Array}|null}
 */
function parsePreselectResponse(text) {
  if (!text || typeof text !== 'string') return null;
  const trimmed = text.trim();

  // 尝试解析为新 JSON 格式 { type, data }
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && parsed.type && 'data' in parsed) {
      if (parsed.type === 'answer' && typeof parsed.data === 'string') {
        return { type: 'answer', content: parsed.data };
      }
      if (parsed.type === 'tools' && Array.isArray(parsed.data)) {
        return { type: 'tools', tools: parsed.data };
      }
    }
  } catch {
    // 非 JSON 或新格式，先尝试 answer 信封的容错恢复，再退到旧逻辑
    const recovered = recoverAnswerEnvelopeData(trimmed);
    if (recovered) {
      logger.debug('[ToolPreselector] answer 信封 JSON 非法，已容错恢复 data 内容');
      return { type: 'answer', content: recovered };
    }
  }

  // 兜底：旧格式提取（兼容不支持 response_format 的模型）
  const extracted = extractToolListFromResponse(trimmed);
  if (extracted) {
    return { type: 'tools', tools: extracted };
  }

  return null;
}

/**
 * 判断文本是否像一个 {type,data} 预筛选信封（但 JSON.parse 已失败）
 * 用于区分「模型返回纯文本回答」与「畸形 JSON 信封」：后者不得原样透传给 UI
 */
function looksLikePreselectEnvelope(text) {
  return /^\{\s*"type"\s*:\s*"(answer|tools)"/.test((text || '').trim());
}

/**
 * answer 信封容错恢复：模型偶尔会在 data 字符串里输出未转义的双引号
 * （如在回答中复述 JSON 示例），导致整体 JSON.parse 失败。
 * 此时提取 "data": " 之后到「最后一个裸引号」之前的原始内容（结尾引号后
 * 只能跟可选的 } 与空白，据此定位边界），并反转义常见序列。
 *
 * @param {string} text - JSON.parse 失败的原始文本
 * @returns {string|null} 恢复出的回答文本，无法恢复返回 null
 */
function recoverAnswerEnvelopeData(text) {
  if (!/^\{\s*"type"\s*:\s*"answer"/.test(text)) return null;
  const keyMatch = text.match(/"data"\s*:\s*"/);
  if (!keyMatch) return null;
  const start = keyMatch.index + keyMatch[0].length;
  // 从末尾定位结尾引号：最后一个后面只剩可选 } 与空白的引号即字符串边界
  const endMatch = text.match(/"\s*\}?\s*$/);
  if (!endMatch) return null;
  const end = endMatch.index;
  if (end <= start) return null;
  const raw = text.slice(start, end);
  // 反转义：先保护 \\ 再处理其余序列，避免 \" 被二次解错
  return raw
    .replace(/\\\\/g, '\u0000')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\u0000/g, '\\');
}

/**
 * 从模型返回的文本中健壮地提取工具名称 JSON 数组（兜底逻辑）
 *
 * 当模型不支持 response_format 时，可能返回混合格式（文本中夹带 JSON），
 * 此函数通过多种策略尝试提取：
 * 1. 提取 ```json ... ``` 或 ``` ... ``` 代码块中的 JSON
 * 2. 查找文本中的 JSON 数组（以 [ 开头、] 结尾的最大匹配）
 * 3. 正则匹配 JSON 数组
 *
 * @param {string} text - 模型返回的原始文本
 * @returns {Array|null} 解析成功的工具名称数组，失败返回 null
 */
function extractToolListFromResponse(text) {
  if (!text || typeof text !== 'string') return null;

  // 策略1: 提取 ```json ... ``` 或 ``` ... ``` 代码块中的 JSON
  const fencedMatch = text.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/);
  if (fencedMatch) {
    const inner = fencedMatch[1].trim();
    const result = tryParseJson(inner);
    if (result) {
      logger.debug('[ToolPreselector]  from code blockmentionedfetch JSON successful');
      return result;
    }
  }

  // 策略2: 查找文本中的 JSON 数组（以 [ 开头、] 结尾的最大匹配）
  // 从第一个 [ 开始，找到对应的 ]
  const firstBracket = text.indexOf('[');
  if (firstBracket !== -1) {
    // 从第一个 [ 开始，尝试找到配对的 ]
    let depth = 0;
    let lastBracket = -1;
    for (let i = firstBracket; i < text.length; i++) {
      if (text[i] === '[') depth++;
      if (text[i] === ']') {
        depth--;
        if (depth === 0) {
          lastBracket = i;
          break;
        }
      }
    }

    if (lastBracket !== -1) {
      const jsonCandidate = text.substring(firstBracket, lastBracket + 1);
      const result = tryParseJson(jsonCandidate);
      if (result) {
        logger.debug('[ToolPreselector] from textmentionedfetch JSON group successful');
        return result;
      }
    }
  }

  // 策略3: 正则匹配 JSON 数组（作为兜底，也尝试用 /\[[\s\S]*?\]/ 在多次 [... 出现时能更保守地提取）
  const arrayMatches = text.match(/\[[\s\S]*?\]/g);
  if (arrayMatches) {
    for (const candidate of arrayMatches) {
      const result = tryParseJson(candidate);
      if (result) {
        logger.debug('[ToolPreselector] via regexmentionedfetch JSON group successful');
        return result;
      }
    }
  }

  return null;
}

/**
 * 尝试解析 JSON，支持常见的格式错误修复
 *
 * @param {string} jsonStr - JSON 字符串
 * @returns {Array|null} 解析成功的数组，失败返回 null
 */
function tryParseJson(jsonStr) {
  if (!jsonStr || typeof jsonStr !== 'string') return null;

  const trimmed = jsonStr.trim();

  // 首先尝试直接解析
  try {
    const result = JSON.parse(trimmed);
    if (Array.isArray(result)) return result;
  } catch {
    // 直接解析失败，尝试修复常见问题
  }

  // 修复1: 移除尾部多余逗号 (如 ["a", "b",])
  try {
    const fixed = trimmed.replace(/,\s*\]/g, ']');
    const result = JSON.parse(fixed);
    if (Array.isArray(result)) return result;
  } catch {
    // 继续尝试其他修复
  }

  // 修复2: 确保所有元素都是字符串，给非字符串元素加引号
  try {
    const fixed = trimmed.replace(/\[([\s\S]*)\]/g, (_, inner) => {
      const items = inner.split(',').map(item => {
        const t = item.trim();
        // 如果已经有引号（单引号或双引号），保持不变
        if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
          return t;
        }
        // 否则加上双引号
        return `"${t}"`;
      });
      return `[${items.join(', ')}]`;
    });
    const result = JSON.parse(fixed);
    if (Array.isArray(result)) return result;
  } catch {
    // 所有修复都失败
  }

  return null;
}

/**
 * 预筛选工具：通过一次轻量 API 调用让大模型判断需要哪些工具
 *
 * 对于简单问题，模型会直接回答，无需二次调用。
 *
 * @param {Array} messages - 用户消息列表
 * @param {string} model - 模型名称
 * @param {Array} tools - 全量工具列表
 * @param {Object} apiParams - API 参数（temperature 等）
 * @param {number} callCount - 当前对话轮次（用于阈值判定）
 * @param {string[]|null} mustKeepToolIds - 必须保留的工具 ID 列表（如 / 手动指定的 MCP 服务工具），预筛选不得丢弃
 * @returns {Promise<{type: 'answer', content: string, executionLog: Array}|{type: 'tools', tools: Array, executionLog: Array}>}
 */
export async function preselectTools(messages, model, tools, apiParams = {}, callCount = 1, mustKeepToolIds = null, sessionId = null) {
  const totalCount = tools.length;
  const preselectId = crypto.randomUUID();
  const now = new Date().toISOString();

  // 基础 entry
  const createEntry = (status, extra = {}) => ({
    id: preselectId,
    iteration: 0,
    timestamp: now,
    nodeType: 'preselect',
    nodeName: t('preselector.nodeName'),
    ...extra,
    status
  });

  // 预筛选阈值为固定常量（非配置项），所有消费点统一引用 PRESELECT_MIN_TOOL_COUNT
  const config = await getStoredConfig();
  // 单轮临时模型跨厂商：预筛选请求也必须走模型所属厂商的端点与密钥
  await applyProviderOverride(config, apiParams);
  const preselectMinToolCount = PRESELECT_MIN_TOOL_COUNT;

  // 如果工具数量未超过阈值，不需要筛选
  if (totalCount <= preselectMinToolCount) {
    logger.debug(`[ToolPreselector] tool count  count  ${totalCount} <= ${preselectMinToolCount},skip pre-filter`);
    return { type: 'tools', tools, executionLog: [createEntry('success', { action: { name: 'skip', params: { reason: t('preselector.reasonFewTools'), toolCount: totalCount } }, duration: 1 })] };
  }

  const userQuestion = extractLastUserQuestion(messages);
  if (!userQuestion) {
    logger.warn('[ToolPreselector] cannot extractuseraskquestion,using alltool');
    return { type: 'tools', tools, executionLog: [createEntry('failed', { error: t('preselector.reasonExtractFailed') })] };
  }

  const historyContext = extractHistoryContext(messages);
  const systemPrompt = buildPreselectPrompt(tools);

  logger.debug(`[ToolPreselector] start pre-filter,full count tool: ${totalCount} ,with historymessage: ${historyContext.length} `);

  const startTime = Date.now();

  try {
    const preselectConfig = config; // 复用上面已获取的 config
    const apiUrl = `${preselectConfig.apiBase}/chat/completions`;

    const apiMessages = [
      { role: 'system', content: systemPrompt },
      ...historyContext,
      { role: 'user', content: `User question: ${userQuestion}` }
    ];

    const requestBody = {
      model: model || preselectConfig.modelName,
      messages: apiMessages,
      temperature: 0.1,
      max_tokens: Math.min(4096, Math.max(1024, totalCount * 30)),
      response_format: { type: 'json_object' }
    };

    // 跟随流式总开关：部分企业网关会在非流式请求上追加 stream_options 导致报错
    const { ok, status, data } = await callChatCompletion(apiUrl, {
      headers: {
        'Authorization': `Bearer ${preselectConfig.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: requestBody,
      useStream: resolveUseStream(preselectConfig),
      fetchImpl: (url, options) => fetchWithRetry(url, options, preselectConfig.reactConfig.apiTimeout, preselectConfig.reactConfig.apiRetryCount, preselectConfig.reactConfig.apiRetryBaseDelay),
    });

    // 记录预筛选调用消耗（aux：不参与上下文占比，失败静默）
    Promise.resolve(recordTokenUsage({
      sessionId: sessionId || 'aux_global',
      model: requestBody.model,
      usage: data?.usage,
      callType: 'tool_preselect',
      category: 'aux',
    })).catch(() => {});

    const duration = Date.now() - startTime;

    if (!ok) {
      logger.warn('[ToolPreselector] API request failed,using alltool');
      return { type: 'tools', tools, executionLog: [createEntry('failed', { error: t('preselector.reasonApiFailed', { status }), duration })] };
    }

    const rawContent = (data.choices?.[0]?.message?.content || '').trim();

    logger.debug('[ToolPreselector] largemodelreturn:', rawContent);

    // 解析模型返回结果（优先新 JSON 格式，兜底旧格式提取）
    const parsed = parsePreselectResponse(rawContent);

    if (parsed) {
      // 新格式直接判定为直接回答
      if (parsed.type === 'answer') {
        logger.debug('[ToolPreselector] modeldirect answer (newformat),no secondarycall with ');
        return { type: 'answer', content: parsed.content, executionLog: [createEntry('success', { thought: parsed.content, duration })] };
      }

      // parsed.type === 'tools'
      const selectedNames = parsed.tools;

      if (selectedNames.length === 0) {
        logger.warn('[ToolPreselector] returned empty toolgroup,using alltool');
        return { type: 'tools', tools, executionLog: [createEntry('success', { action: { name: 'all_tools', params: { reason: t('preselector.reasonEmptyResult') } }, duration })] };
      }

      // 使用 case-insensitive 匹配，防止模型返回大小写不一致的工具名
      const selectedNamesLower = new Set(selectedNames.map(n => String(n).toLowerCase()));
      const selectedTools = tools.filter(t =>
        selectedNamesLower.has(t.function.name.toLowerCase())
      );

      // 兜底：如果用户消息中包含 proto_（原型ID），确保 UI 原型工具被包含
      if (userQuestion.includes('proto_')) {
        const protoTools = ['preview_ui'];
        for (const toolName of protoTools) {
          if (!selectedTools.some(t => t.function.name === toolName)) {
            const tool = tools.find(t => t.function.name === toolName);
            if (tool) {
              selectedTools.push(tool);
              logger.debug(`[ToolPreselector] fallback appendprototypetool: ${toolName}`);
            }
          }
        }
      }

      // 强制保留工具（如用户通过 / 手动指定的 MCP 服务）：预筛选不得丢弃
      if (Array.isArray(mustKeepToolIds) && mustKeepToolIds.length > 0) {
        const keepSet = new Set(mustKeepToolIds);
        for (const tool of tools) {
          if (keepSet.has(tool.function.name) && !selectedTools.some(st => st.function.name === tool.function.name)) {
            selectedTools.push(tool);
            logger.debug(`[ToolPreselector] 强制保留工具: ${tool.function.name}`);
          }
        }
      }

      if (selectedTools.length === 0) {
        logger.warn('[ToolPreselector] filter after toolempty,using alltool');
        return { type: 'tools', tools, executionLog: [createEntry('success', { action: { name: 'all_tools', params: { reason: t('preselector.reasonNoMatch') } }, duration })] };
      }

      logger.debug(`[ToolPreselector] pre-filter complete: ${totalCount} → ${selectedTools.length} tool`,
        selectedTools.map(t => t.function.name));

      return {
        type: 'tools',
        tools: selectedTools,
        executionLog: [createEntry('success', {
          action: {
            name: 'preselect',
            params: { selected: selectedTools.map(t => t.function.name) }
          },
          apiRequest: { model: requestBody.model, messageCount: apiMessages.length, toolCount: totalCount },
          apiResponse: { toolCountAfter: selectedTools.length },
          duration
        })]
      };
    }

    // 畸形 {type,data} 信封且恢复失败：内部协议不得原样上屏，回退全量工具走主力模型
    if (looksLikePreselectEnvelope(rawContent)) {
      logger.warn('[ToolPreselector] 预筛选返回畸形 JSON 信封且无法恢复，回退全量工具');
      return { type: 'tools', tools, executionLog: [createEntry('failed', { error: t('preselector.reasonMalformedEnvelope'), duration, apiResponse: { raw: rawContent.substring(0, 200) } })] };
    }

    // 非信封格式（不支持 response_format 的模型直接输出纯文本回答），当作直接回答
    logger.debug('[ToolPreselector] modeldirect answer,no secondarycall with ');
    return { type: 'answer', content: rawContent, executionLog: [createEntry('success', { thought: rawContent, duration })] };
  } catch (error) {
    const duration = Date.now() - startTime;
    logger.warn('[ToolPreselector] pre-filter exception,using alltool:', error.message);
    return { type: 'tools', tools, executionLog: [createEntry('failed', { error: error.message, duration })] };
  }
}
