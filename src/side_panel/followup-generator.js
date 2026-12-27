// followup-generator.js - AI 回答后的推荐追问生成（纯调用与解析逻辑）
//
// 回答成功后用主模型再发起一次轻量补全（非工具循环）：
// 只带最近一轮问答，要求模型输出 2~3 条 JSON 字符串数组。
// 失败一律返回空数组，调用方静默隐藏，不打扰用户。

import { callChatCompletion, readStreamEnabledFromStorage } from '../shared/chat-client.js';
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

const SYSTEM_PROMPT = [
  '你是一个对话推荐追问生成器。根据用户上一轮的问题和 AI 的回答，推测用户接下来最可能继续追问的 2~3 个问题，尽量给满 3 个。',
  '要求：',
  '1. 使用与 AI 回答相同的语言。',
  '2. 优先检查 AI 回答中是否给出了下一步建议（例如“建议你…”“下一步可以…”“可以先做…”“推荐…”“如果你愿意我可以…”等）：若有，必须把该建议提炼成一条用户视角、可直接点击发送的追问，放在数组第一位；不要遗漏，也不要照搬整段原话。',
  '3. 再补充其它角度的追问，帮助用户深入理解、验证或落地；问题要具体、紧扣回答内容；避免空泛的“还有别的问题吗”，避免与第一条语义重复或只是换个说法。',
  '4. 每个问题一句话，简短自然（中文不超过 30 个汉字，英文不超过 15 个单词），从用户视角提出，可以直接点击发送。',
  '5. 严格只输出 JSON 字符串数组，例如 ["问题一","问题二","问题三"]；不要输出编号、解释、markdown 代码块或多余文字。',
].join('\n');

/**
 * 构建推荐追问提示词
 * @param {{ question?: string, answer?: string, exclude?: string[] }} input
 * @returns {{ system: string, user: string }}
 */
export function buildFollowupPrompt({ question = '', answer = '', exclude = [] } = {}) {
  const q = String(question || '').trim().slice(0, MAX_QUESTION_CHARS);
  // 长回答保留头部的同时必须保留尾部：结论与下一步建议通常在末尾，只截头会直接丢掉最该推荐的那条
  const rawAnswer = String(answer || '').trim();
  const a = rawAnswer.length <= MAX_ANSWER_CHARS
    ? rawAnswer
    : `${rawAnswer.slice(0, MAX_ANSWER_HEAD_CHARS)}${ANSWER_TRUNCATION_MARKER}${rawAnswer.slice(-MAX_ANSWER_TAIL_CHARS)}`;
  const avoid = (Array.isArray(exclude) ? exclude : [])
    .map(item => String(item || '').trim())
    .filter(Boolean)
    .slice(0, 6);
  const avoidBlock = avoid.length
    ? `\n\n[已展示过的追问，请换一批不同角度的问题，避免重复]\n${avoid.map(item => `- ${item}`).join('\n')}`
    : '';
  return {
    system: SYSTEM_PROMPT,
    user: `[用户问题]\n${q}\n\n[AI 回答]\n${a}${avoidBlock}`,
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

  // 最后兜底：只接受带列表标记或以问号结尾的行，避免把模型的解释性文字当追问展示
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const questionLike = lines.filter(line => /^([-*•]|\d+[.、)）])/.test(line) || /[?？]$/.test(line));
  return normalizeList(questionLike);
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
 * 生成推荐追问
 * @param {{ question?: string, answer?: string, exclude?: string[], model?: string, providerProfileId?: string, signal?: AbortSignal, fetchImpl?: Function }} options
 *   providerProfileId：本轮回答来自跨厂商临时模型时，沿用该厂商的 apiBase/apiKey 生成追问
 * @returns {Promise<string[]>} 失败或为空时返回 []
 */
export async function generateFollowups({ question = '', answer = '', exclude = [], model = '', providerProfileId = '', sessionId = '', signal, fetchImpl } = {}) {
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

  const { system, user } = buildFollowupPrompt({ question, answer, exclude });
  const useStream = await readStreamEnabledFromStorage();

  const request = (attempt) => callChatCompletion(`${apiBase}/chat/completions`, {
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
