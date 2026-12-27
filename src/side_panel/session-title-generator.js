// session-title-generator.js - 用 AI 从会话内容提炼标题（纯调用与解析逻辑）
//
// 重命名会话弹窗的「AI 生成标题」入口：只带对话的文字摘要做一次轻量补全，
// 要求模型输出一个短标题。失败返回空串，调用方提示后保持原有标题不变。

import { callChatCompletion, readStreamEnabledFromStorage } from '../shared/chat-client.js';
import { decodeSecret } from '../shared/secret.js';
import { getState as getModelProfilesState } from '../shared/model-profiles.js';
import logger from '../shared/logger.js';
import { extractModelText } from './followup-generator.js';
import { recordTokenUsage } from '../background/token-recorder.js';

// 输入框 maxlength=50，标题再短一些更易读
const MAX_TITLE_CHARS = 30;
// 拼进提示词的对话摘要上限：只取开头与结尾，避免长会话把请求撑爆
const MAX_TRANSCRIPT_CHARS = 4000;
const MAX_MESSAGE_CHARS = 800;

const SYSTEM_PROMPT_ZH = [
  '你是会话标题生成器。根据提供的对话记录，提炼一个简短、具体、可辨识的会话标题。',
  '要求：',
  '1. 标题必须是简体中文（产品名、专有名词、代码标识可保留原文），即使对话本身是英文也不要输出英文标题。',
  '2. 不超过 14 个汉字；不要标点、引号、书名号、编号。',
  '3. 概括对话的主题或要完成的任务，避免“关于…的讨论”“会话”这类空泛表述。',
  '4. 只输出标题本身，不要解释、不要 markdown 代码块、不要任何前缀。',
].join('\n');

const SYSTEM_PROMPT_EN = [
  'You generate titles for chat sessions. Read the conversation transcript and produce one short, specific, recognizable title.',
  'Requirements:',
  '1. The title MUST be written in English (keep product names, proper nouns and code identifiers as-is), even if the conversation is in another language.',
  '2. At most 8 words; no punctuation, quotes or numbering.',
  '3. Capture the topic or the task being done; avoid vague titles such as "Discussion" or "Chat about things".',
  '4. Output only the title itself — no explanation, no markdown code block, no prefix.',
].join('\n');

/** 按界面语言选择提示词：界面是英文就出英文标题，中文就出中文标题 */
function systemPromptFor(language) {
  return String(language || '').toLowerCase() === 'en' ? SYSTEM_PROMPT_EN : SYSTEM_PROMPT_ZH;
}

/** 取出消息文本（content 可能是字符串或含 text 分片的数组） */
function messageText(message) {
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.filter(part => part && part.type === 'text').map(part => part.text || '').join('');
  }
  return '';
}

/**
 * 从消息历史拼出对话摘要：保留开头（主题来源）与结尾（最终诉求），中间超长部分省略。
 * @param {Array} history
 * @returns {string}
 */
export function buildConversationDigest(history) {
  const turns = (Array.isArray(history) ? history : [])
    .filter(m => m && (m.role === 'user' || m.role === 'assistant'))
    .map(m => ({
      role: m.role,
      text: messageText(m).replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE_CHARS),
    }))
    .filter(t => t.text);
  if (turns.length === 0) return '';

  const format = (turn) => `${turn.role === 'user' ? '用户' : 'AI'}：${turn.text}`;
  const head = [];
  const tail = [];
  let headSize = 0;
  let tailSize = 0;
  // 一轮约 800 字：先收开头 2 轮，再从结尾往前补，保证首尾语义都在
  for (let i = 0; i < turns.length; i++) {
    const line = format(turns[i]);
    if (i < 2 && headSize + line.length <= MAX_TRANSCRIPT_CHARS) {
      head.push(line);
      headSize += line.length;
    }
  }
  for (let i = turns.length - 1; i >= 2; i--) {
    const line = format(turns[i]);
    if (headSize + tailSize + line.length > MAX_TRANSCRIPT_CHARS) break;
    tail.unshift(line);
    tailSize += line.length;
  }
  return [...head, ...tail].join('\n');
}

/**
 * 构建标题生成提示词
 * @param {{ digest?: string, avoid?: string, language?: string }} input
 *   language：界面语言（zh/en），决定标题输出语言
 * @returns {{ system: string, user: string }}
 */
export function buildTitlePrompt({ digest = '', avoid = '', language = '' } = {}) {
  const body = String(digest || '').trim().slice(0, MAX_TRANSCRIPT_CHARS);
  const avoidText = String(avoid || '').trim().slice(0, MAX_TITLE_CHARS);
  const avoidBlock = avoidText ? `\n\n[不要与下面的标题相同或近似]\n${avoidText}` : '';
  return {
    system: systemPromptFor(language),
    user: `[对话记录]\n${body}${avoidBlock}`,
  };
}

/**
 * 解析模型输出为标题（去掉代码块、标签、引号与多余标点）
 * @param {string} raw
 * @returns {string}
 */
export function parseTitle(raw) {
  if (!raw) return '';
  let text = String(raw).trim();
  const fence = text.match(/```(?:[a-zA-Z]+)?\s*\n?([\s\S]*?)\n?\s*```/);
  if (fence) text = fence[1].trim();
  // 只取第一行，模型偶尔会补一句解释
  text = text.split(/\r?\n/).map(line => line.trim()).find(Boolean) || '';
  // 去掉「标题：」「Title:」这类前缀与包裹引号
  text = text.replace(/^(?:标题|会话标题|title)\s*[:：]\s*/i, '');
  text = text.replace(/^["'「『“]+/, '').replace(/["'」』”]+$/, '');
  text = text.replace(/\s+/g, ' ').trim();
  // 结尾的句号/逗号对标题无意义
  text = text.replace(/[。．.,，;；:：]+$/, '').trim();
  if (!text) return '';
  return text.length > MAX_TITLE_CHARS ? text.slice(0, MAX_TITLE_CHARS).trim() : text;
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
 * 生成会话标题
 * @param {{ digest?: string, avoid?: string, language?: string, model?: string, providerProfileId?: string, signal?: AbortSignal, fetchImpl?: Function }} options
 *   language：界面语言（zh/en），标题按该语言生成
 * @returns {Promise<string>} 失败或为空时返回空串
 */
export async function generateSessionTitle({ digest = '', avoid = '', language = '', model = '', providerProfileId = '', sessionId = '', signal, fetchImpl } = {}) {
  const trackUsage = (result) => {
    try {
      const usage = result?.data?.usage;
      if (!usage) return;
      Promise.resolve(recordTokenUsage({
        sessionId: sessionId || 'aux_global',
        model: useModel,
        usage,
        callType: 'session_title',
        category: 'aux',
      })).catch(() => {});
    } catch { /* 统计失败静默 */ }
  };
  if (!String(digest || '').trim()) return '';
  if (signal?.aborted) return '';

  const cfg = await readModelConfig();
  let apiBase = cfg.apiBase;
  let apiKey = cfg.apiKey;
  const storedModel = cfg.model;
  // 跟随该会话实际使用的厂商：按 profileId 读取端点与密钥，读不到则回落当前激活配置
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
  if (!apiBase || !useModel) return '';

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const { system, user } = buildTitlePrompt({ digest, avoid, language });
  const useStream = await readStreamEnabledFromStorage();

  const request = (attempt) => callChatCompletion(`${apiBase}/chat/completions`, {
    headers,
    body: {
      model: useModel,
      temperature: 0.6,
      max_tokens: attempt === 1 ? 512 : 1024,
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
    if (!result.ok) return '';
    let title = parseTitle(extractModelText(result.data));
    if (title) return title;

    // 推理型模型可能把预算全花在思考内容上导致 content 为空：非流式 + 更大预算重试一次
    if (signal?.aborted) return '';
    result = await request(2);
    trackUsage(result);
    if (!result.ok) return '';
    title = parseTitle(extractModelText(result.data));
    return title;
  } catch (err) {
    if (err?.name === 'AbortError') return '';
    logger.debug('[SessionTitleGenerator] generate title failed:', err?.message || err);
    return '';
  }
}
