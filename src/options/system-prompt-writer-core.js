// options/system-prompt-writer-core.js - 「AI 帮写」系统提示词的纯逻辑（可独立单测）
//
// 只负责：把用户的一句话描述组装成模型请求、清洗模型输出。
// 不碰 DOM、不碰网络，方便单测覆盖三段结构约束与语言切换。

export const MAX_DESCRIPTION_CHARS = 500;
export const MAX_PROMPT_CHARS = 4000;

const SYSTEM_INSTRUCTION_ZH = [
  '你是一个系统提示词撰写助手。用户会描述他想让这个 AI 助手做什么，你要输出一段可直接使用的系统提示词。',
  '要求：',
  '1. 固定三段结构，每段标题单独一行：## 角色定位、## 能力范围、## 工作要求。',
  '2. 用第二人称「你」来描述这个助手，语气专业、具体、可执行，不要空话。',
  '3. 每段 1-3 句；整体控制在 200-400 字。',
  '4. 只写这个助手「是谁、能做什么、怎么做事」；不要写工作目录、具体工具名或工具调用说明、执行环境、当前时间、术语定义、记忆规则——这些运行时会自动追加，写进去会重复冲突。',
  '5. 结合用户描述的具体场景，不要写通用套话。',
  '6. 只输出提示词正文：不要前言、不要解释、不要用代码块围栏包裹。',
].join('\n');

const SYSTEM_INSTRUCTION_EN = [
  'You write system prompts. The user describes what they want this AI assistant to do; you output a ready-to-use system prompt.',
  'Requirements:',
  '1. Always use exactly three sections, each heading on its own line: ## Role, ## Capabilities, ## Working Requirements.',
  '2. Address the assistant in the second person ("You"), professional, specific and actionable; no filler.',
  '3. One to three sentences per section; 120-200 words in total.',
  '4. Describe only who the assistant is, what it can do and how it works. Do NOT mention the working directory, specific tool names or tool-call instructions, execution environment, current time, terminology definitions or memory rules — those are appended automatically at runtime.',
  '5. Be specific to the scenario the user describes; avoid generic boilerplate.',
  '6. Output the prompt body only: no preamble, no explanation, no code fences.',
].join('\n');

/**
 * 截断过长的用户描述，避免把整段需求灌进模型
 * @param {string} text
 * @returns {string}
 */
export function truncateDescription(text) {
  return String(text || '').trim().slice(0, MAX_DESCRIPTION_CHARS);
}

/**
 * 组装「AI 帮写」的模型请求消息
 * @param {string} description - 用户对助手诉求的描述
 * @param {'zh'|'en'} lang - 界面语言，决定生成提示词的语言
 * @returns {{ system: string, user: string }}
 */
export function buildWriterMessages(description, lang = 'zh') {
  const desc = truncateDescription(description);
  const isZh = lang !== 'en';
  return {
    system: isZh ? SYSTEM_INSTRUCTION_ZH : SYSTEM_INSTRUCTION_EN,
    user: isZh ? `[用户描述]\n${desc}` : `[User description]\n${desc}`,
  };
}

/**
 * 清洗模型输出：去代码围栏、去首尾空白、压缩多余空行
 * @param {string} text
 * @returns {string}
 */
export function normalizeWriterOutput(text) {
  let out = String(text || '').trim();
  const fence = out.match(/^```[a-zA-Z]*\s*\n([\s\S]*?)\n?```$/);
  if (fence) out = fence[1].trim();
  return out
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 从 chat/completions 响应里取文本（兼容 content 为字符串/数组、choices[0].text）
 * @param {Object} data
 * @returns {string}
 */
export function extractCompletionText(data) {
  const choice = data?.choices?.[0];
  const content = choice?.message?.content ?? choice?.text ?? '';
  if (Array.isArray(content)) {
    return content.map(part => (typeof part === 'string' ? part : (part?.text || ''))).join('');
  }
  return typeof content === 'string' ? content : '';
}

/**
 * 判断当前配置是否足以调用模型（用于按钮置灰）
 * @param {{ apiBase?: string, model?: string }} cfg
 * @returns {boolean}
 */
export function isWriterModelReady(cfg) {
  return !!(String(cfg?.apiBase || '').trim() && String(cfg?.model || '').trim());
}
