// followup-suggestions.js - AI 回答下方的推荐追问
//
// 职责：订阅「回答完成」事件 → 调用 followup-generator 生成 2~3 条追问 →
// 挂载到最新一条助手消息的 footer 之后；支持点击直接发送、点击右侧图标 /
// 平台修饰键+点击带入输入框；结果随消息持久化，切回会话/刷新后按最后一条消息恢复。
//
// 交互事件全部走 document 委托：会话切换的 DOM 缓存恢复走 innerHTML 克隆，
// 逐元素绑定的监听会在克隆后丢失，委托监听天然覆盖缓存恢复与历史重建。

import state from './state.js';
import { t, registerTranslations } from '../shared/i18n.js';
import logger from '../shared/logger.js';
import { stripArtifactMarkers } from './markdown-render.js';
import { adjustInputHeight } from './utils.js';
import { generateFollowups } from './followup-generator.js';
import { saveChatHistory, sendSuggestedQuestion } from './chat-manager.js';

registerTranslations('zh', {
  followupSuggestions: {
    title: '下一步建议',
    ariaLabel: '下一步建议',
    importTitleMac: '带入输入框继续编辑（⌘+点击）',
    importTitle: '带入输入框继续编辑（Ctrl+点击）',
    sendHintMac: '点击直接发送，⌘+点击带入输入框',
    sendHint: '点击直接发送，Ctrl+点击带入输入框',
    refreshTitle: '换一批',
    closeTitle: '关闭下一步建议',
    closeConfirmTitle: '关闭下一步建议',
    closeConfirmMessage: '确定要关闭 AI 下一步建议吗？\n关闭后，仍可前往设置页的「AI 回答后生成下一步建议」重新打开。',
  },
});

registerTranslations('en', {
  followupSuggestions: {
    title: 'Suggested next steps',
    ariaLabel: 'Suggested next steps',
    importTitleMac: 'Insert into input to edit (⌘+click)',
    importTitle: 'Insert into input to edit (Ctrl+click)',
    sendHintMac: 'Click to send, ⌘+click to insert into input',
    sendHint: 'Click to send, Ctrl+click to insert into input',
    refreshTitle: 'Try another batch',
    closeTitle: 'Turn off suggested next steps',
    closeConfirmTitle: 'Turn off suggested next steps',
    closeConfirmMessage: 'Turn off suggested next steps?\nYou can turn them back on later in Settings under "Generate suggested next steps after AI answers".',
  },
});

const SPARKLE_ICON_SVG = [
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" width="13" height="13" aria-hidden="true">',
  '<path d="M8 1.8l1.45 3.75L13.2 7l-3.75 1.45L8 12.2 6.55 8.45 2.8 7l3.75-1.45L8 1.8z"/>',
  '<path d="M12.6 10.6l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6.6-1.4z"/>',
  '</svg>',
].join('');

// 带入输入框：用「铅笔/编辑」语义图标，避免原「下载」形态造成误解
const IMPORT_ICON_SVG = [
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" width="14" height="14" aria-hidden="true">',
  '<path d="M11.3 2.7a1.5 1.5 0 0 1 2.1 2.1L6.2 12l-3 .7.7-3 7.4-7z"/>',
  '<path d="M9.8 4.2l2 2"/>',
  '</svg>',
].join('');

const CLOSE_ICON_SVG = [
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" width="12" height="12" aria-hidden="true">',
  '<path d="M3.5 3.5l9 9"/>',
  '<path d="M12.5 3.5l-9 9"/>',
  '</svg>',
].join('');

const REFRESH_ICON_SVG = [
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" width="13" height="13" aria-hidden="true">',
  '<path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9"/>',
  '<path d="M13.5 2.5v3h-3"/>',
  '</svg>',
].join('');

const FOLLOWUP_TIMEOUT_MS = 30000;

let initialized = false;
let tokenSeq = 0;
let confirmingClose = false;
/** 当前在途请求：{ controller, timeoutId, sessionId, messageId, token } */
let pending = null;

function isMacPlatform() {
  try {
    const nav = globalThis.navigator;
    if (!nav) return false;
    const platform = nav.userAgentData?.platform || nav.platform || nav.userAgent || '';
    return /mac/i.test(String(platform));
  } catch {
    return false;
  }
}

function isImportModifier(event) {
  return isMacPlatform() ? !!event.metaKey : !!event.ctrlKey;
}

function isEnabled() {
  return state.chatConfig?.enableFollowupSuggestions !== false;
}

function extractPlainText(content) {
  let text = content;
  if (Array.isArray(content)) {
    text = content.filter(c => c && c.type === 'text').map(c => c.text || '').join('');
  } else if (typeof content === 'string' && content.startsWith('[')) {
    try {
      const parsed = JSON.parse(content);
      if (Array.isArray(parsed)) {
        text = parsed.filter(c => c && c.type === 'text').map(c => c.text || '').join('');
      }
    } catch { /* 按普通文本处理 */ }
  }
  return stripArtifactMarkers(typeof text === 'string' ? text : '');
}

function findMessageElement(messageId) {
  const container = document.getElementById('chatContainer');
  if (!container || !messageId) return null;
  const nodes = container.querySelectorAll('.message.assistant[data-message-id]');
  for (const node of nodes) {
    if (node.dataset.messageId === messageId) return node;
  }
  return null;
}

/**
 * 移除推荐追问块。
 * 默认只清主会话里的块：划词浮层（.sap-followups）自己管理生命周期，
 * 主会话发新消息/重渲染历史时不该把它已经展示的追问一起清掉。
 * 只有整体关闭该功能（includePopup）时才连浮层一起清。
 * @param {{ includePopup?: boolean }} [options]
 */
function removeAllFollowupBlocks({ includePopup = false } = {}) {
  const selector = includePopup ? '.followup-suggestions' : '.followup-suggestions:not(.sap-followups)';
  document.querySelectorAll(selector).forEach((el) => el.remove());
}

function cancelPendingFollowups({ removeBlocks = false, includePopup = false } = {}) {
  if (pending) {
    clearTimeout(pending.timeoutId);
    try { pending.controller.abort(); } catch { /* 已结束 */ }
    pending = null;
  }
  if (removeBlocks) removeAllFollowupBlocks({ includePopup });
}

/**
 * 挂载推荐追问块到助手消息（footer 之后）。
 * @param {HTMLElement} messageEl
 * @param {string[]} items
 */
export function mountFollowups(messageEl, items) {
  if (!messageEl || !Array.isArray(items) || items.length === 0) return;
  const existing = messageEl.querySelector(':scope > .followup-suggestions');
  if (existing) existing.remove();

  const wrap = document.createElement('div');
  wrap.className = 'followup-suggestions';
  wrap.setAttribute('aria-label', t('followupSuggestions.ariaLabel'));

  const header = document.createElement('div');
  header.className = 'followup-header';
  header.innerHTML = SPARKLE_ICON_SVG;
  const title = document.createElement('span');
  title.textContent = t('followupSuggestions.title');
  header.appendChild(title);

  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'followup-refresh-btn';
  const refreshTitle = t('followupSuggestions.refreshTitle');
  refreshBtn.title = refreshTitle;
  refreshBtn.setAttribute('aria-label', refreshTitle);
  refreshBtn.innerHTML = REFRESH_ICON_SVG;
  header.appendChild(refreshBtn);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'followup-close-btn';
  const closeTitle = t('followupSuggestions.closeTitle');
  closeBtn.title = closeTitle;
  closeBtn.setAttribute('aria-label', closeTitle);
  closeBtn.innerHTML = CLOSE_ICON_SVG;
  header.appendChild(closeBtn);

  wrap.appendChild(header);

  const importTitle = isMacPlatform()
    ? t('followupSuggestions.importTitleMac')
    : t('followupSuggestions.importTitle');
  const sendHint = isMacPlatform()
    ? t('followupSuggestions.sendHintMac')
    : t('followupSuggestions.sendHint');

  for (const item of items) {
    const text = String(item || '').trim();
    if (!text) continue;

    const row = document.createElement('div');
    row.className = 'followup-item';

    const textBtn = document.createElement('button');
    textBtn.type = 'button';
    textBtn.className = 'followup-text-btn';
    textBtn.title = sendHint;

    const label = document.createElement('span');
    label.className = 'followup-text';
    label.textContent = text;
    textBtn.appendChild(label);

    const importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.className = 'followup-import-btn';
    importBtn.title = importTitle;
    importBtn.setAttribute('aria-label', importTitle);
    importBtn.innerHTML = IMPORT_ICON_SVG;

    row.appendChild(textBtn);
    row.appendChild(importBtn);
    wrap.appendChild(row);
  }

  if (wrap.childElementCount === 0) return;
  messageEl.appendChild(wrap);
}

/**
 * 带入输入框：空输入框直接填入；已有草稿时换行追加，不覆盖原草稿
 * @param {string} text
 */
export function importFollowupToInput(text) {
  const question = String(text || '').trim();
  if (!question) return;
  const userInput = document.getElementById('userInput');
  if (!userInput) return;

  const current = userInput.value || '';
  if (current.trim()) {
    userInput.value = current.endsWith('\n') ? `${current}${question}` : `${current}\n${question}`;
  } else {
    userInput.value = question;
  }
  userInput.dispatchEvent(new Event('input', { bubbles: true }));
  userInput.focus();
  try {
    userInput.setSelectionRange(userInput.value.length, userInput.value.length);
  } catch { /* 非 textarea 兜底 */ }
  try { adjustInputHeight(); } catch { /* DOM 未就绪 */ }
}

function sendFollowup(text) {
  const question = String(text || '').trim();
  if (!question) return;
  if (!isEnabled()) {
    removeAllFollowupBlocks();
    return;
  }
  if (state.generatingSessionIds?.has?.(state.activeSessionId) || state.isGenerating) return;
  cancelPendingFollowups();
  Promise.resolve(sendSuggestedQuestion(question))
    .then((result) => {
      // 只有用户消息真正进入对话后才移除推荐追问；后台运行中/未配置模型等提前失败时保留
      if (result && (result.ok || result.delivered === true)) {
        removeAllFollowupBlocks();
      }
    })
    .catch((err) => logger.debug('[FollowupSuggestions] send followup failed:', err?.message || err));
}

async function confirmAndDisableFollowups() {
  if (confirmingClose) return;
  confirmingClose = true;
  try {
    let confirmed = false;
    if (typeof window !== 'undefined' && typeof window.showCustomConfirm === 'function') {
      confirmed = await window.showCustomConfirm(
        t('followupSuggestions.closeConfirmMessage'),
        t('followupSuggestions.closeConfirmTitle')
      );
    }
    if (!confirmed) return;

    state.chatConfig.enableFollowupSuggestions = false;
    // 用户手动关闭推荐追问：主会话与划词浮层的块一起收起
    cancelPendingFollowups({ removeBlocks: true, includePopup: true });
    try {
      chrome.storage.local.set({ enableFollowupSuggestions: false });
    } catch (err) {
      logger.debug('[FollowupSuggestions] persist disable failed:', err?.message || err);
    }
  } finally {
    confirmingClose = false;
  }
}

async function regenerateFollowups(messageEl, refreshBtn) {
  if (!messageEl || !refreshBtn) return;
  if (refreshBtn.disabled || refreshBtn.classList.contains('loading')) return;
  const messageId = messageEl.dataset.messageId;
  if (!messageId || !isEnabled()) return;
  if (state.generatingSessionIds?.has?.(state.activeSessionId) || state.isGenerating) return;

  const history = state.messageHistory || [];
  const msgIndex = history.findIndex(m => m && m.role === 'assistant' && m.messageId === messageId);
  if (msgIndex < 0) return;
  const entry = history[msgIndex];
  if (entry.resumable) return;

  let question = '';
  let userEntry = null;
  for (let i = msgIndex - 1; i >= 0; i--) {
    if (history[i]?.role === 'user') {
      userEntry = history[i];
      question = extractPlainText(history[i].content).trim();
      break;
    }
  }
  const answer = extractPlainText(entry.content).trim();
  if (!question || !answer) return;

  // 推荐追问跟随该轮回答实际使用的模型（含单轮临时模型 / 跨厂商临时模型）
  const followupModel = (userEntry && userEntry.usedModel) || state.currentModel;
  const followupProviderId = (userEntry && userEntry.usedProviderId) || '';

  // 取消可能仍在途的生成（含上一批），但不先移除当前块，失败时保留旧追问
  cancelPendingFollowups();
  const sessionId = state.activeSessionId;
  const token = ++tokenSeq;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    try { controller.abort(); } catch { /* 已结束 */ }
  }, FOLLOWUP_TIMEOUT_MS);
  pending = { controller, timeoutId, sessionId, messageId, token };
  refreshBtn.classList.add('loading');
  refreshBtn.disabled = true;

  try {
    const items = await generateFollowups({
      question,
      answer,
      exclude: Array.isArray(entry.followups) ? entry.followups : [],
      executionLog: Array.isArray(entry.executionLog) ? entry.executionLog : [],
      model: followupModel,
      providerProfileId: followupProviderId,
      sessionId,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!pending || pending.token !== token) return;
    pending = null;
    if (!Array.isArray(items) || items.length === 0) return;
    if (!isEnabled() || state.activeSessionId !== sessionId) return;
    if (state.generatingSessionIds?.has?.(sessionId) || state.isGenerating) return;

    const historyNow = state.messageHistory || [];
    const idxNow = historyNow.findIndex(m => m && m.role === 'assistant' && m.messageId === messageId);
    if (idxNow < 0 || idxNow !== historyNow.length - 1) return;
    const entryNow = historyNow[idxNow];
    if (entryNow.resumable) return;

    entryNow.followups = items.slice(0, 3);
    try { saveChatHistory(); } catch (err) {
      logger.debug('[FollowupSuggestions] persist refreshed followups failed:', err?.message);
    }
    const el = findMessageElement(messageId);
    if (el) mountFollowups(el, entryNow.followups);
  } catch (err) {
    clearTimeout(timeoutId);
    if (pending?.token === token) pending = null;
    logger.debug('[FollowupSuggestions] refresh failed:', err?.message || err);
  } finally {
    if (refreshBtn.isConnected) {
      refreshBtn.classList.remove('loading');
      refreshBtn.disabled = false;
    }
  }
}

function handleDocumentClick(event) {
  const target = event.target;
  if (!target || typeof target.closest !== 'function') return;

  const refreshBtn = target.closest('.followup-refresh-btn');
  if (refreshBtn && refreshBtn.closest('.followup-suggestions')) {
    event.preventDefault();
    event.stopPropagation();
    const messageEl = refreshBtn.closest('.followup-suggestions')?.closest('.message');
    regenerateFollowups(messageEl, refreshBtn);
    return;
  }

  const closeBtn = target.closest('.followup-close-btn');
  if (closeBtn && closeBtn.closest('.followup-suggestions')) {
    event.preventDefault();
    event.stopPropagation();
    confirmAndDisableFollowups();
    return;
  }

  const importBtn = target.closest('.followup-import-btn');
  if (importBtn && importBtn.closest('.followup-suggestions')) {
    event.preventDefault();
    event.stopPropagation();
    const text = importBtn.closest('.followup-item')?.querySelector('.followup-text')?.textContent || '';
    importFollowupToInput(text);
    return;
  }

  const textBtn = target.closest('.followup-text-btn');
  if (!textBtn || !textBtn.closest('.followup-suggestions')) return;

  event.preventDefault();
  event.stopPropagation();
  const text = textBtn.querySelector('.followup-text')?.textContent || '';
  if (isImportModifier(event)) {
    importFollowupToInput(text);
  } else {
    sendFollowup(text);
  }
}

/**
 * 回答成功完成后：生成并挂载推荐追问（仅当前会话、最后一条成功回答）
 * @param {{ sessionId?: string, messageId?: string }} detail
 */
export function handleAnswerCompleted(detail = {}) {
  const { sessionId, messageId } = detail || {};
  if (!sessionId || sessionId !== state.activeSessionId) return;
  if (!messageId || !isEnabled()) return;
  if (state.generatingSessionIds?.has?.(sessionId) || state.isGenerating) return;

  const history = state.messageHistory || [];
  const msgIndex = history.findIndex(m => m && m.role === 'assistant' && m.messageId === messageId);
  if (msgIndex < 0) return;
  const entry = history[msgIndex];
  if (entry.resumable) return;
  // 只针对「最近回答」：后面已有新消息则不再生成
  if (msgIndex !== history.length - 1) return;

  let question = '';
  let userEntry = null;
  for (let i = msgIndex - 1; i >= 0; i--) {
    if (history[i]?.role === 'user') {
      userEntry = history[i];
      question = extractPlainText(history[i].content).trim();
      break;
    }
  }
  const answer = extractPlainText(entry.content).trim();
  if (!question || !answer) return;

  // 推荐追问跟随该轮回答实际使用的模型（含单轮临时模型 / 跨厂商临时模型）
  const followupModel = (userEntry && userEntry.usedModel) || state.currentModel;
  const followupProviderId = (userEntry && userEntry.usedProviderId) || '';

  cancelPendingFollowups({ removeBlocks: true });
  const token = ++tokenSeq;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    try { controller.abort(); } catch { /* 已结束 */ }
  }, FOLLOWUP_TIMEOUT_MS);
  pending = { controller, timeoutId, sessionId, messageId, token };

  generateFollowups({
    question,
    answer,
    executionLog: Array.isArray(entry.executionLog) ? entry.executionLog : [],
    model: followupModel,
    providerProfileId: followupProviderId,
    sessionId,
    signal: controller.signal,
  })
    .then((items) => {
      clearTimeout(timeoutId);
      if (!pending || pending.token !== token) return;
      pending = null;
      if (!Array.isArray(items) || items.length === 0) return;
      if (!isEnabled()) return;
      if (state.activeSessionId !== sessionId) return;
      if (state.generatingSessionIds?.has?.(sessionId) || state.isGenerating) return;

      const historyNow = state.messageHistory || [];
      const idxNow = historyNow.findIndex(m => m && m.role === 'assistant' && m.messageId === messageId);
      if (idxNow < 0 || idxNow !== historyNow.length - 1) return;
      const entryNow = historyNow[idxNow];
      if (entryNow.resumable) return;

      entryNow.followups = items.slice(0, 3);
      try { saveChatHistory(); } catch (err) {
        logger.debug('[FollowupSuggestions] persist followups failed:', err?.message);
      }

      const el = findMessageElement(messageId);
      if (el) mountFollowups(el, entryNow.followups);
    })
    .catch((err) => {
      clearTimeout(timeoutId);
      if (pending?.token === token) pending = null;
      logger.debug('[FollowupSuggestions] schedule failed:', err?.message || err);
    });
}

/**
 * 历史渲染/会话切换后恢复：只给最后一条助手消息挂载已持久化的推荐追问
 */
export function restoreFollowupsForActiveSession() {
  // 历史重渲染可能发生在推荐追问生成在途时：只重建已持久化块，不取消仍针对当前最后回答的请求
  removeAllFollowupBlocks();
  if (!isEnabled()) return;
  if (state.generatingSessionIds?.has?.(state.activeSessionId) || state.isGenerating) return;

  const history = state.messageHistory || [];
  const last = history[history.length - 1];
  if (!last || last.role !== 'assistant' || last.resumable) return;
  const items = Array.isArray(last.followups) ? last.followups.filter(Boolean).slice(0, 3) : [];
  if (items.length === 0) return;

  const el = findMessageElement(last.messageId);
  if (el) mountFollowups(el, items);
}

/**
 * 配置加载完成后的同步入口：确保已有追问块与开关状态一致
 * （初始化早于 GET_CHAT_CONFIG 返回时，避免关闭状态下仍短暂显示历史追问）
 */
export function syncFollowupSettingFromConfig() {
  if (!isEnabled()) {
    // 功能整体关闭：浮层里已展示的追问也要一起收起
    cancelPendingFollowups({ removeBlocks: true, includePopup: true });
    return;
  }
  // 在途请求交给它自己收尾，避免把刚发起的生成误取消
  if (!pending) restoreFollowupsForActiveSession();
}

function handleStorageChange(changes, areaName) {
  if (areaName !== 'local' || !changes.enableFollowupSuggestions) return;
  const enabled = changes.enableFollowupSuggestions.newValue !== false;
  if (state.chatConfig) state.chatConfig.enableFollowupSuggestions = enabled;
  if (!enabled) {
    cancelPendingFollowups({ removeBlocks: true, includePopup: true });
  } else if (!pending) {
    restoreFollowupsForActiveSession();
  }
}

/**
 * 初始化：注册事件监听（幂等）
 */
export function initFollowupSuggestions() {
  if (initialized) return;
  initialized = true;

  document.addEventListener('assistant-answer-completed', (e) => {
    const detail = e.detail || {};
    // 延后一拍：事件通常在 finally 的 notifyGenerationEnded 之前派发，
    // 需要等生成态清除后再读取消息历史并挂载
    setTimeout(() => handleAnswerCompleted(detail), 0);
  });
  document.addEventListener('chat-history-rendered', () => {
    restoreFollowupsForActiveSession();
  });
  document.addEventListener('session-switched', () => {
    cancelPendingFollowups();
    // 会话切换的 DOM 重建在其它监听器内完成，延后一拍再按目标会话恢复
    setTimeout(() => restoreFollowupsForActiveSession(), 0);
  });
  document.addEventListener('generating-state-changed', () => {
    if (state.isGenerating) cancelPendingFollowups({ removeBlocks: true });
  });
  document.addEventListener('click', handleDocumentClick);

  try {
    chrome.storage.onChanged.addListener(handleStorageChange);
  } catch { /* 非扩展环境（单测）忽略 */ }
}

/** 仅供测试：清理模块状态 */
export function __resetFollowupSuggestionsForTest() {
  cancelPendingFollowups({ removeBlocks: true });
  initialized = false;
  tokenSeq = 0;
}
