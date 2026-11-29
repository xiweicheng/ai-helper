// src/side_panel/commit-message-generator.js - 基于当前变更自动生成标准化 Git 提交信息
//
// 流程：从 Agent 拉取「将被提交」的 diff（有已暂存取暂存区，否则取全部工作区改动），
// 调用用户在设置页配置的主模型（apiBase / apiKey / modelName）做一次非流式补全，
// 解析出一条 Conventional Commits 风格的单行提交信息回填到输入框。
//
// 设计取舍：LLM 调用放在插件端而非 Agent 端 —— 模型配置与密钥只存在于 chrome.storage，
// Agent 不持有；插件端已有 chat-client 收口（含流式网关兼容），直接复用即可。
import { callChatCompletion, readStreamEnabledFromStorage } from '../shared/chat-client.js';
import { decodeSecret } from '../shared/secret.js';
import { t, registerTranslations } from '../shared/i18n.js';
import logger from '../shared/logger.js';
import { gitGetCommitDiff } from './workspace-manager.js';

registerTranslations('zh', {
  commitMsg: {
    noChanges: '当前没有可总结的变更',
    noModelConfig: '请先在设置中配置模型（API 地址与模型名）',
    diffFailed: '读取变更差异失败',
    generateFailed: '生成提交信息失败：{detail}',
    emptyResult: '模型未返回有效的提交信息',
  },
});
registerTranslations('en', {
  commitMsg: {
    noChanges: 'No changes to summarize',
    noModelConfig: 'Please configure a model (API base URL and model name) in settings first',
    diffFailed: 'Failed to read the diff',
    generateFailed: 'Failed to generate commit message: {detail}',
    emptyResult: 'The model did not return a valid commit message',
  },
});

/** 读取主模型配置（与设置页 / 主对话同源的 storage 键） */
export async function readModelConfig() {
  const cfg = await new Promise((resolve) => {
    try {
      chrome.storage.local.get(['apiBase', 'apiKey', 'modelName'], resolve);
    } catch {
      resolve({});
    }
  });
  return {
    apiBase: cfg.apiBase || '',
    apiKey: decodeSecret(cfg.apiKey) || '',
    model: cfg.modelName || '',
  };
}

/**
 * 构建生成提交信息的提示词。强制 Conventional Commits 单行、中文 subject、不提构建产物。
 * @param {string} diff
 * @returns {string}
 */
export function buildCommitMessagePrompt(diff) {
  return `请根据以下 Git diff，生成一条标准化的提交信息。

要求：
1. 格式为 <type>: <subject>，必要时可加 scope：<type>(<scope>): <subject>。
2. type 只能取：feat / fix / refactor / docs / style / test / chore / perf / build / ci。
3. subject 使用中文，简洁概括变更的核心意图，不超过 50 个汉字，句末不加句号。
4. 不要描述 dist/、build/ 等构建产物目录的变更。
5. 只输出最终的提交信息，不要输出任何解释、前后缀或代码块。

Git diff：
${diff}`;
}

const SYSTEM_PROMPT = '你是一个 Git 提交信息生成器。根据给定的代码变更，输出一条符合 Conventional Commits 规范的提交信息。只输出提交信息本身，不要解释、不要加引号、不要用代码块包裹。';

/**
 * 从模型原始输出中解析出单行提交信息：
 * 去掉 markdown 代码围栏 / 引号 / 首尾空白，取第一个非空行。
 * @param {string} raw
 * @returns {string}
 */
export function parseCommitMessage(raw) {
  if (!raw) return '';
  let text = String(raw).trim();
  // 去掉整段代码围栏 ```...``` 或首尾的 ```
  const fence = text.match(/```(?:[a-zA-Z]+)?\s*\n?([\s\S]*?)\n?\s*```/);
  if (fence) text = fence[1].trim();
  else text = text.replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```$/, '').trim();
  // 去掉外层成对引号
  text = text.replace(/^["'「『“]+/, '').replace(/["'」』”]+$/, '').trim();
  const firstLine = text.split('\n').map(s => s.trim()).find(s => s.length > 0) || '';
  return firstLine;
}

/**
 * 生成提交信息
 * @param {string} repoRoot 仓库根
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<{ ok: boolean, message?: string, error?: string }>}
 */
export async function generateCommitMessage(repoRoot, options = {}) {
  const diffRes = await gitGetCommitDiff(repoRoot);
  if (!diffRes || diffRes.success === false) {
    return { ok: false, error: (diffRes && diffRes.error) || t('commitMsg.diffFailed') };
  }
  const diff = String(diffRes.diff || '').trim();
  if (!diff) {
    return { ok: false, error: t('commitMsg.noChanges') };
  }

  const { apiBase, apiKey, model } = await readModelConfig();
  if (!apiBase || !model) {
    return { ok: false, error: t('commitMsg.noModelConfig') };
  }

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  try {
    const { ok, status, data, errorText } = await callChatCompletion(`${apiBase}/chat/completions`, {
      headers,
      body: {
        model,
        max_tokens: 200,
        temperature: 0.3,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: buildCommitMessagePrompt(diff) },
        ],
      },
      useStream: await readStreamEnabledFromStorage(),
      signal: options.signal,
    });

    if (!ok) {
      return { ok: false, error: t('commitMsg.generateFailed', { detail: errorText || String(status || '') }) };
    }
    const message = parseCommitMessage(data?.choices?.[0]?.message?.content);
    if (!message) {
      return { ok: false, error: t('commitMsg.emptyResult') };
    }
    return { ok: true, message };
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    logger.warn('commit-message: generate failed', String(err?.message || err));
    return { ok: false, error: t('commitMsg.generateFailed', { detail: String(err?.message || err) }) };
  }
}
