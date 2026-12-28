// followup-generator.js - AI 回答后的推荐追问生成（纯调用与解析逻辑）
//
// 回答成功后用主模型再发起一次轻量补全（非工具循环）：
// 只带最近一轮问答（可选附本轮工具操作摘要），要求模型输出 2~3 条 JSON 对象建议。
// 失败一律返回空数组，调用方静默隐藏，不打扰用户。

import { callChatCompletionWithJsonMode, readStreamEnabledFromStorage } from '../shared/chat-client.js';
import { decodeSecret } from '../shared/secret.js';
import { getState as getModelProfilesState } from '../shared/model-profiles.js';
import logger from '../shared/logger.js';
import { recordTokenUsage } from '../background/token-recorder.js';

const MAX_QUESTION_CHARS = 1000;
const MAX_ANSWER_CHARS = 6000;
const MAX_ANSWER_HEAD_CHARS = 5000;
const ANSWER_TRUNCATION_MARKER = '\n……（中间部分已省略）……\n';
const MAX_ANSWER_TAIL_CHARS = MAX_ANSWER_CHARS - MAX_ANSWER_HEAD_CHARS - ANSWER_TRUNCATION_MARKER.length;
const MAX_SUGGESTIONS = 3;
const MAX_ITEM_CHARS = 120;
// 工具执行摘要独立预算：不占用问答的字符额度，避免挤掉正文
const MAX_TOOL_SUMMARY_CHARS = 600;
const MAX_TOOL_ITEMS = 10;
const MAX_TOOL_ITEM_CHARS = 100;

const SYSTEM_PROMPT = [
  '你是一个 AI 回答后的下一步行动指令生成器。根据用户上一轮的问题和 AI 的回答，给出用户接下来最可能点击执行的 2~3 条下一步行动指令，尽量给满 3 条。',
  '要求：',
  '1. 使用与 AI 回答相同的语言。',
  '2. 所有建议都必须是用户视角、可直接点击发送去执行的可执行指令句（祈使句）；不要生成追问问题，不要用问句形式，也不要写“要不要我…”“还需不需要…”这类询问。即使是了解细节，也写成指令，例如“详细解释方案 B 的实现细节”“对比方案 A 和方案 B 的改动成本”。',
  '3. 优先检查 AI 回答中是否给出了下一步行动、任务或指令（例如“建议你…”“下一步可以…”“可以先做…”“推荐…”“如果你愿意我可以…”等）：若有，必须把该建议提炼成一条可直接发送执行的指令句，放在数组第一位；保留行动语义（如“按方案 B 修改并运行测试”“继续把剩余页面改完”），不要改写成问句，不要遗漏，也不要照搬整段原话。',
  '4. 唯一例外：当回答确实需要用户选择或补充信息才能继续时，可以生成一条明确的选择/确认型指令（例如“按方案 B 继续修改并验证”“使用本地目录后继续执行”），不要写成疑问句。',
  '5. 其余指令要具体、紧扣回答内容，推动任务继续向前；避免空泛建议，避免与第一条语义重复或只是换个说法。',
  '6. 每条一句话，简短自然（中文不超过 30 个汉字，英文不超过 15 个单词），从用户视角表述，可以直接点击发送。',
  '7. 如提供了本轮已执行的工具/文件操作摘要，这些操作已经完成，不要重复建议，基于执行结果提出后续步骤。',
  '8. 严格只输出 JSON 对象，格式为 {"suggestions":["下一步行动指令","第二条行动指令","第三条行动指令"]}；不要输出编号、解释、markdown 代码块或多余文字。',
].join('\n');

const TOOL_DETAIL_KEYS = ['command', 'cmd', 'file_path', 'filePath', 'path', 'url', 'query', 'pattern', 'filename'];

function pickToolDetail(params) {
  if (!params || typeof params !== 'object') return '';
  const verb = typeof params.action === 'string' ? params.action.trim() : '';
  let detail = '';
  for (const key of TOOL_DETAIL_KEYS) {
    const value = params[key];
    if (typeof value === 'string' && value.trim()) {
      detail = value.trim();
      break;
    }
  }
  if (!detail) {
    const first = Object.values(params).find(v => typeof v === 'string' && v.trim());
    detail = first ? first.trim() : '';
  }
  return [verb, detail].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

function toolStatusLabel(status) {
  if (status === 'failed') return '失败';
  if (status === 'cancelled') return '已取消';
  return '成功';
}

function toolStatusRank(status) {
  if (status === 'failed') return 3;
  if (status === 'cancelled') return 2;
  return 1;
}

/**
 * 从执行日志提炼紧凑的「本轮工具操作摘要」：工具名 + 关键参数（命令/文件路径）+ 结果状态。
 * 相同操作合并并保留最差状态；超出条数时失败项和文件写操作优先，输出保持原有先后顺序。
 * @param {Array} executionLog
 * @returns {string} 为空表示本轮没有可摘要的工具调用
 */
export function buildToolSummary(executionLog) {
  const logs = Array.isArray(executionLog) ? executionLog : [];
  const merged = new Map();
  logs.forEach((entry, index) => {
    if (!entry || entry.nodeType !== 'tool_exec') return;
    const name = String(entry.action?.name || '').trim();
    if (!name) return;
    const detail = pickToolDetail(entry.action?.params).slice(0, MAX_TOOL_ITEM_CHARS);
    const key = `${name}\u0000${detail}`;
    const prev = merged.get(key);
    if (prev) {
      if (toolStatusRank(entry.status) > prev.rank) {
        prev.rank = toolStatusRank(entry.status);
        prev.entry = entry;
      }
      return;
    }
    merged.set(key, { index, name, detail, entry, rank: toolStatusRank(entry.status) });
  });
  if (merged.size === 0) return '';

  const items = [...merged.values()];
  let selected = items;
  if (items.length > MAX_TOOL_ITEMS) {
    const priority = (item) => {
      if (item.rank === 3) return 0;
      const verb = String(item.entry.action?.params?.action || '').toLowerCase();
      const isFileOp = /file/i.test(item.name) || ['write', 'edit', 'create', 'delete', 'move', 'rename'].includes(verb);
      return isFileOp ? 1 : 2;
    };
    selected = items
      .map((item, i) => ({ item, i, p: priority(item) }))
      .sort((a, b) => a.p - b.p || b.i - a.i)
      .slice(0, MAX_TOOL_ITEMS)
      .sort((a, b) => a.i - b.i)
      .map(x => x.item);
  }

  const lines = [];
  let used = 0;
  for (const item of selected) {
    const line = `- ${item.name}${item.detail ? `: ${item.detail}` : ''}（${toolStatusLabel(item.entry.status)}）`;
    if (used + line.length + 1 > MAX_TOOL_SUMMARY_CHARS) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.join('\n');
}

/**
 * 构建下一步建议提示词
 * @param {{ question?: string, answer?: string, exclude?: string[], toolSummary?: string }} input
 * @returns {{ system: string, user: string }}
 */
export function buildFollowupPrompt({ question = '', answer = '', exclude = [], toolSummary = '' } = {}) {
  const q = String(question || '').trim().slice(0, MAX_QUESTION_CHARS);
  // 长回答保留头部的同时必须保留尾部：结论与下一步建议通常在末尾，只截头会直接丢掉最该推荐的那条
  const rawAnswer = String(answer || '').trim();
  const a = rawAnswer.length <= MAX_ANSWER_CHARS
    ? rawAnswer
    : `${rawAnswer.slice(0, MAX_ANSWER_HEAD_CHARS)}${ANSWER_TRUNCATION_MARKER}${rawAnswer.slice(-MAX_ANSWER_TAIL_CHARS)}`;
  const summary = String(toolSummary || '').trim().slice(0, MAX_TOOL_SUMMARY_CHARS);
  const toolBlock = summary
    ? `\n\n[本轮已执行的工具操作（已发生，不要重复建议，基于结果提出后续步骤）]\n${summary}`
    : '';
  const avoid = (Array.isArray(exclude) ? exclude : [])
    .map(item => String(item || '').trim())
    .filter(Boolean)
    .slice(0, 6);
  const avoidBlock = avoid.length
    ? `\n\n[已展示过的建议，请换一批不同角度，避免重复]\n${avoid.map(item => `- ${item}`).join('\n')}`
    : '';
  return {
    system: SYSTEM_PROMPT,
    user: `[用户问题]\n${q}\n\n[AI 回答]\n${a}${toolBlock}${avoidBlock}`,
  };
}

/**
 * 从模型响应中取出文本（兼容 content 为字符串/数组以及 choices[0].text）
 * @param {Object} data
 * @returns {string}
 */
export function extractModelText(data) {
  const choice = data?.choices?.[0];
  const content = choice?.message?.content ?? choice?.text ?? '';
  if (Array.isArray(content)) {
    return content.map(part => (typeof part === 'string' ? part : (part?.text || ''))).join('');
  }
  return typeof content === 'string' ? content : '';
}

function stripFence(text) {
  const fence = text.match(/```(?:[a-zA-Z]+)?\s*\n?([\s\S]*?)\n?\s*```/);
  if (fence) return fence[1].trim();
  return text.replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```$/, '').trim();
}

function cleanItem(raw) {
  if (raw === null || raw === undefined) return '';
  let text = String(raw).trim();
  // 去掉列表前缀与包裹引号
  text = text.replace(/^\s*(?:[-*•]|\d+[.、)）])\s*/, '');
  text = text.replace(/^["'「『“]+/, '').replace(/["'」』”]+$/, '');
  text = text.replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (text.length > MAX_ITEM_CHARS) text = text.slice(0, MAX_ITEM_CHARS);
  return text;
}

function normalizeList(list) {
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const text = cleanItem(item);
    if (!text || text.length < 2) continue;
    if (seen.has(text)) continue;
    seen.add(text);
    out.push(text);
    if (out.length >= MAX_SUGGESTIONS) break;
  }
  return out;
}

/**
 * 解析模型输出为推荐追问数组（最多 3 条，已清洗去重）。
 * 依次尝试：JSON 数组 → 文本中的 JSON 数组片段 → 按行拆分。
 * @param {string} raw
 * @returns {string[]}
 */
export function parseFollowups(raw) {
  if (!raw) return [];
  const text = stripFence(String(raw)).trim();
  if (!text) return [];

  // 直接 JSON 解析（数组，或带 questions/followups 字段的对象）
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) return normalizeList(parsed);
    if (parsed && typeof parsed === 'object') {
      const nested = parsed.questions || parsed.followups || parsed.suggestions;
      if (Array.isArray(nested)) return normalizeList(nested);
    }
  } catch { /* 继续尝试其它形态 */ }

  // 从混杂文本里截取 JSON 数组片段
  const arrMatch = text.match(/\[[\s\S]*\]/);
  if (arrMatch) {
    try {
      const parsed = JSON.parse(arrMatch[0]);
      if (Array.isArray(parsed)) return normalizeList(parsed);
    } catch { /* 回退按行拆分 */ }
  }

  // 最后兜底：只接受带列表标记的行和简短的动作指令句，拒绝问句与解释性引导语，
  // 避免把模型的说明文字或追问当建议展示
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const actionLike = lines.filter((line) => {
    if (/[?？]$/.test(line)) return false;
    if (/^([-*•]|\d+[.、)）])/.test(line)) return true;
    if (line.length > MAX_ITEM_CHARS) return false;
    if (/[：:]$/.test(line) || /^(?:以下|下面|希望|以上|注意|说明)/.test(line)) return false;
    return /^(?:下一步|请|帮我?|继续|按|执行|运行|把|将|修改|更改|改|调整|添加|新增|插入|删除|移除|更新|替换|重构|优化|检查|测试|验证|生成|创建|新建|打开|提交|部署|发布|修复|排查|实现|补充|整理|分析|对比|总结|同步|配置|安装|清理|重写|迁移|接入|导出|导入|查看|列出|给出|提供|告诉我|展开|详细|解释|说明|写|做|完成|试一下|使用|采用|切换|回滚|合并|拆分|压缩|增加|减少)/.test(line);
  });
  return normalizeList(actionLike);
}

async function readModelConfig() {
  const cfg = await new Promise((resolve) => {
    try {
      chrome.storage.local.get(['apiBase', 'apiKey', 'modelName'], resolve);
    } catch {
      resolve({});
    }
  });
  return {
    apiBase: String(cfg.apiBase || '').trim().replace(/\/+$/, ''),
    apiKey: decodeSecret(cfg.apiKey) || '',
    model: cfg.modelName || '',
  };
}

/**
 * 生成下一步建议
 * @param {{ question?: string, answer?: string, exclude?: string[], executionLog?: Array, model?: string, providerProfileId?: string, signal?: AbortSignal, fetchImpl?: Function }} options
 *   providerProfileId：本轮回答来自跨厂商临时模型时，沿用该厂商的 apiBase/apiKey 生成建议
 *   executionLog：本轮助手消息的执行日志，用于提炼工具操作摘要
 * @returns {Promise<string[]>} 失败或为空时返回 []
 */
export async function generateFollowups({ question = '', answer = '', exclude = [], executionLog = [], model = '', providerProfileId = '', sessionId = '', signal, fetchImpl } = {}) {
  const trackUsage = (result) => {
    try {
      const usage = result?.data?.usage;
      if (!usage) return;
      Promise.resolve(recordTokenUsage({
        sessionId: sessionId || 'aux_global',
        model: useModel,
        usage,
        callType: 'followup_suggestion',
        category: 'aux',
      })).catch(() => {});
    } catch { /* 统计失败静默 */ }
  };
  if (!String(question || '').trim() || !String(answer || '').trim()) return [];
  if (signal?.aborted) return [];

  const cfg = await readModelConfig();
  let apiBase = cfg.apiBase;
  let apiKey = cfg.apiKey;
  const storedModel = cfg.model;
  // 跟随本轮临时模型所属厂商：按 profileId 读取该厂商的端点与密钥，读不到则回落当前激活配置
  if (providerProfileId) {
    try {
      const profilesState = await getModelProfilesState();
      const profile = profilesState.profiles.find(p => p.id === providerProfileId);
      if (profile && profile.apiBase) {
        apiBase = String(profile.apiBase).trim().replace(/\/+$/, '');
        apiKey = profile.apiKey || '';
      }
    } catch { /* 读取失败回落当前激活配置 */ }
  }
  const useModel = String(model || storedModel || '').trim();
  if (!apiBase || !useModel) return [];

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const toolSummary = buildToolSummary(executionLog);
  const { system, user } = buildFollowupPrompt({ question, answer, exclude, toolSummary });
  const useStream = await readStreamEnabledFromStorage();

  const request = (attempt) => callChatCompletionWithJsonMode(`${apiBase}/chat/completions`, {
    headers: headers,
    body: {
      model: useModel,
      temperature: 0.5,
      max_tokens: attempt === 1 ? 1024 : 2048,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    },
    // 首轮跟随流式开关；空结果重试时改用非流式，规避只回思考增量的网关
    useStream: attempt === 1 ? useStream : false,
    signal,
    fetchImpl,
  });

  try {
    let result = await request(1);
    trackUsage(result);
    if (!result.ok) return [];
    let items = parseFollowups(extractModelText(result.data));
    if (items.length > 0) return items;

    // 推理型模型可能把 token 全花在思考内容上导致 content 为空：非流式 + 更大预算重试一次
    if (signal?.aborted) return [];
    result = await request(2);
    trackUsage(result);
    if (!result.ok) return [];
    items = parseFollowups(extractModelText(result.data));
    return items;
  } catch (err) {
    if (err?.name === 'AbortError') return [];
    logger.debug('[FollowupGenerator] generate followups failed:', err?.message || err);
    return [];
  }
}
