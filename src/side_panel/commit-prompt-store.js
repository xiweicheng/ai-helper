// side_panel/commit-prompt-store.js - 提交信息提示词的来源管理
//
// 三级来源（按优先级）：
//   1. 项目级：<workdir>/.ai-helper/commit-message.md，单文件单语言，存在即整份生效
//   2. 全局：插件端 chrome.storage.local，按界面语言区分中英文模板
//   3. 内置默认：DEFAULT_COMMIT_PROMPT_TEMPLATES
//
// 项目级读写走「后台消息 → 代理 /api/project/commit-prompt」，
// 工作目录由会话解析，插件端不自己拼路径。
import { getLanguage } from '../shared/i18n.js';
import logger from '../shared/logger.js';

/** 全局模板的存储键 */
export const COMMIT_PROMPT_STORAGE_KEY = 'commitMessagePromptTemplates';

/**
 * 内置默认模板：按界面语言区分中英文语境。
 * 只包含「生成规则」，变更差异由 buildCommitMessagePrompt 统一拼在末尾，
 * 不让用户接触 diff 占位符，避免误删导致模型拿不到改动。
 */
export const DEFAULT_COMMIT_PROMPT_TEMPLATES = {
  zh: `请根据以下 Git diff，生成一条标准化的提交信息。

要求：
1. 第一行为 <type>: <subject>，必要时可加 scope：<type>(<scope>): <subject>。
2. type 只能取：feat / fix / refactor / docs / style / test / chore / perf / build / ci。
3. subject 使用中文，简洁概括变更的核心意图，不超过 50 个汉字，句末不加句号。
4. 若改动涉及多个方面，在 subject 下空一行，用 "- " 列出 3~5 条要点，每条一行，具体说明改了什么（可点名关键文件）。
5. 不要描述 dist/、build/ 等构建产物目录的变更。
6. 只输出最终的提交信息，不要输出任何解释、前后缀或代码块。`,
  en: `Generate a standardized commit message from the Git diff below.

Requirements:
1. The first line must be <type>: <subject>, or <type>(<scope>): <subject> when a scope helps.
2. type must be one of: feat / fix / refactor / docs / style / test / chore / perf / build / ci.
3. Write the subject in English, concisely summarizing the core intent, at most 72 characters, without a trailing period.
4. If the change spans multiple areas, leave a blank line after the subject and list 3-5 bullet points starting with "- ", one per line, naming key files when useful.
5. Do not describe changes under build output directories such as dist/ or build/.
6. Output only the final commit message — no explanations, prefixes, or code fences.`,
};

/** 语言归一到模板支持的两种语境 */
export function normalizePromptLang(lang) {
  return String(lang || '').toLowerCase().startsWith('en') ? 'en' : 'zh';
}

/** 空模板回退到默认值，避免用户清空后提示词变成只有 diff */
function normalizePromptTemplate(template, fallback) {
  const value = typeof template === 'string' ? template.trim() : '';
  return value || fallback;
}

/** 取某种语言的默认模板 */
export function getDefaultCommitPromptTemplate(lang) {
  return DEFAULT_COMMIT_PROMPT_TEMPLATES[normalizePromptLang(lang)];
}

/**
 * 读取全局自定义模板；缺失或为空的语言用默认模板补齐
 * @returns {Promise<{ zh: string, en: string }>}
 */
export async function readCommitPromptTemplates() {
  const stored = await new Promise((resolve) => {
    try {
      chrome.storage.local.get([COMMIT_PROMPT_STORAGE_KEY], resolve);
    } catch {
      resolve({});
    }
  });
  const value = (stored && stored[COMMIT_PROMPT_STORAGE_KEY]) || {};
  return {
    zh: normalizePromptTemplate(value.zh, DEFAULT_COMMIT_PROMPT_TEMPLATES.zh),
    en: normalizePromptTemplate(value.en, DEFAULT_COMMIT_PROMPT_TEMPLATES.en),
  };
}

/**
 * 保存全局模板（插件端，全局配置）
 * @param {{ zh?: string, en?: string }} templates
 */
export async function saveCommitPromptTemplates(templates = {}) {
  const payload = {
    [COMMIT_PROMPT_STORAGE_KEY]: {
      zh: normalizePromptTemplate(templates.zh, DEFAULT_COMMIT_PROMPT_TEMPLATES.zh),
      en: normalizePromptTemplate(templates.en, DEFAULT_COMMIT_PROMPT_TEMPLATES.en),
    },
  };
  await new Promise((resolve, reject) => {
    try {
      chrome.storage.local.set(payload, () => {
        const err = globalThis.chrome?.runtime?.lastError;
        if (err) reject(new Error(err.message || String(err)));
        else resolve();
      });
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * 向后台发消息（统一容错：扩展上下文失效时按空结果返回）
 * @param {Object} message
 * @returns {Promise<Object|null>}
 */
function sendMessage(message) {
  return new Promise((resolve) => {
    const runtime = globalThis.chrome?.runtime;
    // 非扩展环境（单测 / 预览）或运行时不支持时直接按空结果处理，不产生噪音日志
    if (!runtime || typeof runtime.sendMessage !== 'function') {
      resolve(null);
      return;
    }
    try {
      runtime.sendMessage(message, (response) => {
        if (runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(response || null);
      });
    } catch (err) {
      logger.debug('[CommitPrompt] sendMessage failed:', err?.message);
      resolve(null);
    }
  });
}

/**
 * 读取项目级提交规则
 * @param {string|null} sessionId
 * @returns {Promise<{ available: boolean, exists: boolean, content: string }>}
 */
export async function readProjectCommitPrompt(sessionId) {
  const response = await sendMessage({ type: 'GET_PROJECT_COMMIT_PROMPT', sessionId: sessionId || null });
  if (!response || !response.success) {
    return { available: false, exists: false, content: '' };
  }
  return {
    available: true,
    exists: !!response.exists,
    content: typeof response.content === 'string' ? response.content : '',
  };
}

/**
 * 保存项目级提交规则
 * @param {string} content
 * @param {string|null} sessionId
 */
export async function saveProjectCommitPrompt(content, sessionId) {
  const response = await sendMessage({
    type: 'PROJECT_COMMIT_PROMPT_SAVE',
    content: String(content ?? ''),
    sessionId: sessionId || null,
  });
  if (!response || !response.success) {
    throw new Error(response?.error || 'save failed');
  }
  return true;
}

/**
 * 清除项目级提交规则（恢复为跟随全局）
 * @param {string|null} sessionId
 */
export async function clearProjectCommitPrompt(sessionId) {
  const response = await sendMessage({ type: 'PROJECT_COMMIT_PROMPT_CLEAR', sessionId: sessionId || null });
  if (!response || !response.success) {
    throw new Error(response?.error || 'clear failed');
  }
  return true;
}

/**
 * 解析生效的提交规则：项目级优先，其次全局（按界面语言），最后内置默认
 * @param {string} [lang] 界面语言，默认取当前语言
 * @param {string|null} [sessionId]
 * @returns {Promise<{ template: string, source: 'project'|'global' }>}
 */
export async function resolveCommitPromptTemplate(lang, sessionId) {
  const normalized = normalizePromptLang(lang || getLanguage());
  const project = await readProjectCommitPrompt(sessionId);
  if (project.content) {
    return { template: project.content, source: 'project' };
  }
  const templates = await readCommitPromptTemplates();
  return { template: templates[normalized], source: 'global' };
}
