// options/system-prompt-writer.js - 设置页「AI 帮写」系统提示词的交互与请求接线
//
// 职责：
//   - 在「系统提示词」输入框旁提供一个入口按钮，未配置模型时置灰
//   - 弹窗内收取用户诉求 → 单次调用当前激活模型 → 预览三段式提示词
//   - 「应用到输入框」只写入、不自动保存（设置页保存是全量提交，自动保存风险大）

import { t, getLanguage } from '../shared/i18n.js';
import { callChatCompletion } from '../shared/chat-client.js';
import { recordTokenUsage } from '../background/token-recorder.js';
import { decodeSecret } from '../shared/secret.js';
import { showToast, showCustomConfirm } from './toolbox-shared.js';
import logger from '../shared/logger.js';
import {
  buildWriterMessages,
  normalizeWriterOutput,
  extractCompletionText,
  isWriterModelReady,
  MAX_PROMPT_CHARS,
} from './system-prompt-writer-core.js';

const REQUEST_TIMEOUT_MS = 60 * 1000;

let initialized = false;
let generating = false;
let controller = null;
let lastDescription = '';

function $(id) {
  return document.getElementById(id);
}

function els() {
  return {
    button: $('aiWritePromptBtn'),
    modal: $('aiWriterModal'),
    close: $('aiWriterCloseBtn'),
    desc: $('aiWriterDesc'),
    previewWrap: $('aiWriterPreviewWrap'),
    preview: $('aiWriterPreview'),
    error: $('aiWriterError'),
    generate: $('aiWriterGenerateBtn'),
    apply: $('aiWriterApplyBtn'),
    target: $('systemPrompt'),
  };
}

/**
 * 读取当前激活模型的端点与密钥（与聊天、推荐追问同一份 storage 口径）
 * @returns {Promise<{apiBase: string, apiKey: string, model: string}>}
 */
async function readActiveModelConfig() {
  let raw = {};
  try {
    raw = await new Promise((resolve) => {
      chrome.storage.local.get(['apiBase', 'apiKey', 'modelName'], (result) => resolve(result || {}));
    });
  } catch {
    raw = {};
  }
  return {
    apiBase: String(raw.apiBase || '').trim().replace(/\/+$/, ''),
    apiKey: decodeSecret(raw.apiKey) || '',
    model: String(raw.modelName || '').trim(),
  };
}

/**
 * 按当前模型配置刷新入口按钮可用性
 */
export async function refreshWriterAvailability() {
  const { button } = els();
  if (!button) return;
  const cfg = await readActiveModelConfig();
  const ready = isWriterModelReady(cfg);
  button.disabled = !ready;
  const title = ready ? t('settings.aiWritePrompt') : t('settings.aiWritePromptHint');
  button.title = title;
  button.setAttribute('aria-label', title);
}

function showError(message) {
  const { error } = els();
  if (!error) return;
  error.textContent = message || '';
  error.hidden = !message;
}

function setGenerating(active) {
  generating = active;
  const { generate, apply, desc, modal } = els();
  if (generate) {
    generate.disabled = active;
    generate.textContent = active ? t('settings.promptWriterGenerating') : t('settings.promptWriterGenerate');
  }
  if (apply) apply.disabled = active;
  if (desc) desc.disabled = active;
  if (modal) modal.classList.toggle('ai-writer-busy', active);
}

function closeModal() {
  const { modal } = els();
  if (controller) {
    try { controller.abort(); } catch { /* 已结束 */ }
    controller = null;
  }
  if (generating) setGenerating(false);
  if (modal) modal.style.display = 'none';
}

function openModal() {
  const { modal, desc, previewWrap, error, apply, generate, button } = els();
  if (!modal || button?.disabled) return;
  desc.value = lastDescription;
  if (previewWrap) previewWrap.hidden = true;
  showError('');
  if (apply) apply.disabled = true;
  if (generate) {
    generate.disabled = false;
    generate.textContent = t('settings.promptWriterGenerate');
  }
  modal.style.display = 'flex';
  desc.focus();
}

async function generate() {
  const { desc, previewWrap, preview, apply } = els();
  if (generating) return;
  const description = String(desc?.value || '').trim();
  if (!description) {
    showError(t('settings.promptWriterEmpty'));
    desc?.focus();
    return;
  }
  lastDescription = description;
  showError('');
  const cfg = await readActiveModelConfig();
  if (!isWriterModelReady(cfg)) {
    showError(t('settings.aiWritePromptHint'));
    return;
  }

  const { system, user } = buildWriterMessages(description, getLanguage());
  const headers = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

  controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => {
    try { controller?.abort(); } catch { /* 忽略 */ }
  }, REQUEST_TIMEOUT_MS);

  setGenerating(true);
  try {
    let text = '';
    for (const maxTokens of [1200, 2400]) {
      const result = await callChatCompletion(`${cfg.apiBase}/chat/completions`, {
        headers,
        body: {
          model: cfg.model,
          temperature: 0.4,
          max_tokens: maxTokens,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        },
        useStream: false,
        signal: controller?.signal,
      });
      Promise.resolve(recordTokenUsage({
        sessionId: 'aux_global',
        model: cfg.model,
        usage: result?.data?.usage,
        callType: 'system_prompt_writer',
        category: 'aux',
      })).catch(() => {});
      if (!result?.ok) {
        const detail = String(result?.errorText || '').trim();
        throw new Error(detail ? detail.slice(0, 200) : `HTTP ${result?.status || ''}`.trim());
      }
      text = normalizeWriterOutput(extractCompletionText(result.data));
      // 推理型模型可能把预算全花在思考内容上导致正文为空，加大预算再试一次
      if (text) break;
    }
    if (!text) {
      showError(t('settings.promptWriterEmptyResult'));
      return;
    }
    if (preview) preview.textContent = text;
    if (previewWrap) previewWrap.hidden = false;
    if (apply) apply.disabled = false;
    if (text.length > MAX_PROMPT_CHARS) {
      showToast(t('settings.promptWriterTooLong', { count: text.length }));
    }
  } catch (err) {
    if (err?.name === 'AbortError') return;
    logger.warn('[PromptWriter] generate failed:', err?.message || err);
    showError(t('settings.promptWriterFailed', { message: err?.message || String(err) }));
  } finally {
    clearTimeout(timer);
    controller = null;
    setGenerating(false);
  }
}

async function applyToTarget() {
  const { preview, target } = els();
  const text = String(preview?.textContent || '').trim();
  if (!text || !target) return;
  if (String(target.value || '').trim()) {
    const confirmed = await showCustomConfirm(
      t('settings.promptWriterOverwriteMessage'),
      t('settings.promptWriterOverwriteTitle')
    );
    if (!confirmed) return;
  }
  target.value = text;
  target.dispatchEvent(new Event('input', { bubbles: true }));
  closeModal();
  // 只填输入框不保存：设置页保存会全量提交表单，自动保存可能带上其它未保存项
  showToast(t('settings.promptWriterApplied'), 'success');
}

/**
 * 初始化「AI 帮写」（幂等）
 */
export function initSystemPromptWriter() {
  if (initialized) return;
  // 注意：不能用 generate / apply 命名解构出的按钮，否则会遮蔽同名函数，
  // 监听器被绑成一个不可调用的 DOM 元素，点击时静默无响应
  const { button, modal, close, generate: generateBtn, apply: applyBtn, desc } = els();
  if (!button || !modal) return;
  initialized = true;

  button.addEventListener('click', openModal);
  close?.addEventListener('click', closeModal);
  generateBtn?.addEventListener('click', generate);
  applyBtn?.addEventListener('click', applyToTarget);
  desc?.addEventListener('keydown', (e) => {
    // Ctrl/⌘ + Enter 直接生成，普通 Enter 保留换行
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      generate();
    }
  });
  // 遮罩不关闭：避免误触丢掉已生成的提示词，仅叉号与 Esc 可关
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || modal.style.display === 'none') return;
    e.stopPropagation();
    closeModal();
  });

  refreshWriterAvailability();
  try {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes.apiBase || changes.modelName || changes.apiKey) refreshWriterAvailability();
    });
  } catch { /* 非扩展环境忽略 */ }
}
