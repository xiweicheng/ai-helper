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
import { t, registerTranslations, getLanguage } from '../shared/i18n.js';
import logger from '../shared/logger.js';
import { recordTokenUsage } from '../background/token-recorder.js';
import { gitGetCommitDiff } from './workspace-manager.js';
import { DEFAULT_COMMIT_PROMPT_TEMPLATES, normalizePromptLang, resolveCommitPromptTemplate } from './commit-prompt-store.js';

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
 * 构建生成提交信息的提示词：用户规则 + 自动附加的 diff。
 * diff 由代码统一拼接，模板里不需要也不允许写占位符。
 * @param {string} diff
 * @param {string} [template] 用户自定义模板；为空时用中文默认模板
 * @returns {string}
 */
export function buildCommitMessagePrompt(diff, template) {
  const body = String(diff ?? '');
  const value = typeof template === 'string' ? template.trim() : '';
  const tpl = value || DEFAULT_COMMIT_PROMPT_TEMPLATES.zh;
  return `${tpl}\n\nGit diff:\n${body}`;
}

const SYSTEM_PROMPT_ZH = '你是一个 Git 提交信息生成器。根据给定的代码变更，输出符合 Conventional Commits 规范的提交信息（首行 subject，必要时补充要点列表）。只输出提交信息本身，不要解释、不要加引号、不要用代码块包裹。';
const SYSTEM_PROMPT_EN = 'You are a Git commit message generator. Given a code change, output a Conventional Commits style commit message (a subject line, plus a bullet list when useful). Output only the commit message itself — no explanations, quotes, or code fences.';

/**
 * 从模型响应中取出文本内容，兼容 content 为字符串/数组以及 choices[0].text 的返回形态。
 * @param {Object} data
 * @returns {string}
 */
export function extractModelContent(data) {
  const choice = data?.choices?.[0];
  const content = choice?.message?.content ?? choice?.text ?? '';
  if (Array.isArray(content)) {
    return content.map(part => (typeof part === 'string' ? part : (part?.text || ''))).join('');
  }
  return typeof content === 'string' ? content : '';
}

/**
 * 从模型原始输出中解析提交信息：
 * 去掉 markdown 代码围栏 / 引号，保留 subject 与其后的要点列表，压缩多余空行。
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

  const lines = text.split('\n').map(s => s.replace(/\s+$/, ''));
  const firstIdx = lines.findIndex(s => s.trim().length > 0);
  if (firstIdx < 0) return '';

  // 保留多行结构，压缩连续空行并去掉尾部空行
  const out = [];
  for (const line of lines.slice(firstIdx)) {
    if (!line.trim()) {
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
      continue;
    }
    out.push(line);
  }
  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  return out.join('\n');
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

  // 提示词语境跟随界面语言；项目级规则优先，其次全局模板
  const lang = normalizePromptLang(getLanguage());
  const resolved = await resolveCommitPromptTemplate(lang, options.sessionId);

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const trackUsage = (result) => {
    try {
      const usage = result?.data?.usage;
      if (!usage) return;
      Promise.resolve(recordTokenUsage({
        sessionId: options.sessionId || 'aux_global',
        model,
        usage,
        callType: 'commit_message',
        category: 'aux',
      })).catch(() => {});
    } catch { /* 统计失败静默 */ }
  };

  const useStream = await readStreamEnabledFromStorage();
  const request = (attempt) => callChatCompletion(`${apiBase}/chat/completions`, {
    headers,
    body: {
      model,
      max_tokens: attempt === 1 ? 1024 : 2048,
      temperature: 0.3,
      messages: [
        { role: 'system', content: lang === 'en' ? SYSTEM_PROMPT_EN : SYSTEM_PROMPT_ZH },
        { role: 'user', content: buildCommitMessagePrompt(diff, resolved.template) },
      ],
    },
    // 首轮跟随流式开关；空结果重试时改用非流式，规避只回思考增量的网关
    useStream: attempt === 1 ? useStream : false,
    signal: options.signal,
  });

  try {
    let result = await request(1);
    trackUsage(result);
    if (!result.ok) {
      return { ok: false, error: t('commitMsg.generateFailed', { detail: result.errorText || String(result.status || '') }) };
    }
    let message = parseCommitMessage(extractModelContent(result.data));

    if (!message) {
      // 推理型模型可能把 token 全花在思考内容上导致 content 为空：非流式 + 更大预算重试一次
      logger.warn('commit-message: empty content from model, retrying without stream');
      result = await request(2);
      trackUsage(result);
      if (!result.ok) {
        return { ok: false, error: t('commitMsg.generateFailed', { detail: result.errorText || String(result.status || '') }) };
      }
      message = parseCommitMessage(extractModelContent(result.data));
    }

    if (!message) {
      return { ok: false, error: t('commitMsg.emptyResult') };
    }
    return { ok: true, message, staged: !!diffRes.staged, truncated: !!diffRes.truncated };
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    logger.warn('commit-message: generate failed', String(err?.message || err));
    return { ok: false, error: t('commitMsg.generateFailed', { detail: String(err?.message || err) }) };
  }
}
