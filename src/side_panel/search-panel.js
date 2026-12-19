// ========== 消息搜索面板 ==========

import state from './state.js';
import { switchToSession } from './session-manager.js';
import { escapeHtml, showToast, clampPanelToViewport, releasePanelClamp, focusMessageInView } from './utils.js';
import { getSideRailSlot } from './side-rail.js';
import { enablePanelFloat } from './panel-float.js';
import { bindFullscreenButton, createFullscreenButton, exitPanelFullscreen, isPanelFullscreen } from './panel-fullscreen.js';
import { getAllSessions, getSession, deleteMessageFromSession } from '../storage/db.js';
import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';

registerTranslations('zh', {
  searchPanel: {
    toggleTitle: '消息搜索',
    title: '消息搜索',
    closeTitle: '关闭',
    inputPlaceholder: '搜索消息（支持 & | 组合搜索）...',
    clearTitle: '清除',
    globalSearchTitle: '在所有会话中搜索',
    globalSearch: '全局搜索',
    currentSessionTitle: '仅在当前会话中搜索',
    currentSession: '当前会话',
    startSearchHint: '输入关键词开始搜索',
    searching: '搜索中...',
    searchingWithCount: '搜索中... {count} 条',
    searchError: '搜索出错',
    noActiveSession: '没有活跃会话',
    noSessionData: '没有会话数据',
    noMatch: '未找到匹配消息',
    unknownSession: '未知会话',
    countResult: '{count} 条',
    noResult: '无结果',
    searchingSuffix: ' (搜索中...)',
    currentSessionResults: '当前会话{label} · {count} 条',
    otherSessionsResults: '其他会话 · {count} 条',
    roleUser: '你',
    roleAssistant: '助手',
    sessionNotExist: '会话已不存在',
    messageDeleted: '消息已被删除',
  },
});

registerTranslations('en', {
  searchPanel: {
    toggleTitle: 'Search messages',
    title: 'Message search',
    closeTitle: 'Close',
    inputPlaceholder: 'Search messages (supports & | combined search)...',
    clearTitle: 'Clear',
    globalSearchTitle: 'Search in all sessions',
    globalSearch: 'Global search',
    currentSessionTitle: 'Search in current session only',
    currentSession: 'Current session',
    startSearchHint: 'Enter keywords to start searching',
    searching: 'Searching...',
    searchingWithCount: 'Searching... {count} found',
    searchError: 'Search error',
    noActiveSession: 'No active session',
    noSessionData: 'No session data',
    noMatch: 'No matching messages found',
    unknownSession: 'Unknown session',
    countResult: '{count} found',
    noResult: 'No results',
    searchingSuffix: ' (searching...)',
    currentSessionResults: 'Current session{label} · {count} found',
    otherSessionsResults: 'Other sessions · {count} found',
    roleUser: 'You',
    roleAssistant: 'Assistant',
    sessionNotExist: 'Session no longer exists',
    messageDeleted: 'Message has been deleted',
  },
});

// 搜索状态
let isSearching = false;
let cancelSearch = false;
let searchResults = [];
let lastSearchQuery = '';

/**
 * 初始化搜索面板：创建固定入口按钮和面板 DOM
 */
export function initSearchPanel() {
  // 初始化搜索输入历史
  state.searchInputHistory = [];
  state.searchInputHistoryIndex = -1;
  try {
    chrome.storage.local.get(['searchInputHistory'], (result) => {
      if (result.searchInputHistory) {
        state.searchInputHistory = result.searchInputHistory;
      }
    });
  } catch (e) {
    // 非扩展上下文，忽略
  }

  const container = document.createElement('div');
  container.className = 'search-panel-container';
  container.id = 'searchPanelContainer';
  container.innerHTML = `
    <button class="search-panel-toggle" id="searchPanelToggle" title="${t('searchPanel.toggleTitle')}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="11" cy="11" r="8"/>
        <line x1="21" y1="21" x2="16.65" y2="16.65"/>
      </svg>
    </button>
    <div class="search-panel" id="searchPanel">
      <div class="search-panel-header">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px;color:var(--info-500);">
          <circle cx="11" cy="11" r="8"/>
          <line x1="21" y1="21" x2="16.65" y2="16.65"/>
        </svg>
        <span>${t('searchPanel.title')}</span>
        <span class="search-panel-count" id="searchPanelCount"></span>
        <button class="search-panel-close-btn" id="searchPanelClose" title="${t('searchPanel.closeTitle')}">
          <svg viewBox="0 0 16 16" fill="currentColor"><path d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z"/></svg>
        </button>
      </div>
      <div class="search-panel-input-area">
        <div class="search-panel-input-wrapper">
          <input type="text" class="search-panel-input" id="searchPanelInput" placeholder="${t('searchPanel.inputPlaceholder')}" />
          <button class="search-panel-clear" id="searchPanelClear" title="${t('searchPanel.clearTitle')}" style="display:none;">
            <svg viewBox="0 0 16 16" fill="currentColor"><path d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z"/></svg>
          </button>
        </div>
        <div class="search-panel-mode-btns">
          <button class="search-mode-btn active" id="searchModeGlobal" title="${t('searchPanel.globalSearchTitle')}">${t('searchPanel.globalSearch')}</button>
          <button class="search-mode-btn" id="searchModeCurrent" title="${t('searchPanel.currentSessionTitle')}">${t('searchPanel.currentSession')}</button>
        </div>
      </div>
      <div class="search-panel-content" id="searchPanelContent">
        <div class="search-panel-empty">${t('searchPanel.startSearchHint')}</div>
      </div>
    </div>
  `;
  getSideRailSlot('search').appendChild(container);

  bindSearchPanelEvents();
  logger.debug('[SearchPanel] search panelinitializing');
}

/**
 * 绑定搜索面板事件
 */
function bindSearchPanelEvents() {
  const container = document.getElementById('searchPanelContainer');
  const panel = document.getElementById('searchPanel');
  const toggle = document.getElementById('searchPanelToggle');
  const searchInput = document.getElementById('searchPanelInput');
  const searchClear = document.getElementById('searchPanelClear');
  const searchClose = document.getElementById('searchPanelClose');
  const modeGlobal = document.getElementById('searchModeGlobal');
  const modeCurrent = document.getElementById('searchModeCurrent');

  // 支持标题栏拖拽移动 + 右下角拖拽缩放；默认随搜索结果自动调整高度（手动缩放过才固定）
  enablePanelFloat(panel, {
    header: panel.querySelector('.search-panel-header'),
    minWidth: 260,
    minHeight: 220,
    autoHeight: true,
  });

  toggle.addEventListener('click', () => {
    const isOpen = panel.classList.contains('expanded');
    if (isOpen) {
      closePanel();
    } else {
      openPanel();
    }
  });

  // 关闭按钮
  searchClose.addEventListener('click', () => {
    closePanel();
  });

  // 全屏：退出后重新夹取一次位置，避免全屏期间窗口尺寸变化留下偏差
  const fsBtn = createFullscreenButton('search-panel-close-btn');
  searchClose.before(fsBtn);
  bindFullscreenButton(fsBtn, panel, {
    headerEl: panel.querySelector('.search-panel-header'),
    onToggle: (on) => {
      if (!on) clampPanelToViewport(panel);
    },
  });

  // 搜索结果会把面板高度撑大，居中锚点会让顶部上移出视口（Header 被裁）；
  // 面板尺寸变化时同步重新夹取，并避免移除偏移造成的一帧跳动
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      if (!panel.classList.contains('expanded') || isPanelFullscreen(panel)) return;
      clampPanelToViewport(panel, { immediate: true });
    }).observe(panel);
  }

  // 清除按钮
  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    searchClear.style.display = 'none';
    resetSearch();
    searchInput.focus();
  });

  // 输入事件
  searchInput.addEventListener('input', () => {
    const val = searchInput.value.trim();
    searchClear.style.display = val ? '' : 'none';
    if (!val) {
      resetSearch();
    }
  });

  // 键盘事件：回车搜索、上下键历史、ESC关闭
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.stopPropagation();
      const query = searchInput.value.trim();
      if (query) {
        addToSearchHistory(query);
        performSearch(query);
      }
    } else if (e.key === 'Escape') {
      if (state.searchInputHistoryIndex >= 0) {
        state.searchInputHistoryIndex = -1;
        searchInput.value = '';
      } else {
        e.stopPropagation();
        closePanel();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const history = state.searchInputHistory;
      if (history.length === 0) return;
      if (state.searchInputHistoryIndex === -1) {
        state.searchInputHistoryIndex = history.length - 1;
      } else if (state.searchInputHistoryIndex > 0) {
        state.searchInputHistoryIndex--;
      }
      searchInput.value = history[state.searchInputHistoryIndex] || '';
      searchClear.style.display = searchInput.value ? '' : 'none';
      // 光标移到末尾
      searchInput.selectionStart = searchInput.selectionEnd = searchInput.value.length;
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      const history = state.searchInputHistory;
      if (state.searchInputHistoryIndex >= 0 && state.searchInputHistoryIndex < history.length - 1) {
        state.searchInputHistoryIndex++;
        searchInput.value = history[state.searchInputHistoryIndex] || '';
        // 光标移到末尾
        searchInput.selectionStart = searchInput.selectionEnd = searchInput.value.length;
      } else {
        state.searchInputHistoryIndex = -1;
        searchInput.value = '';
      }
      searchClear.style.display = searchInput.value ? '' : 'none';
    }
  });

  /**
   * 添加到搜索输入历史
   */
  function addToSearchHistory(text) {
    if (!text || !text.trim()) return;
    const trimmed = text.trim();
    const history = state.searchInputHistory;
    const idx = history.indexOf(trimmed);
    if (idx !== -1) history.splice(idx, 1);
    history.push(trimmed);
    if (history.length > 20) history.shift();
    state.searchInputHistoryIndex = -1;
    try {
      chrome.storage.local.set({ searchInputHistory: history });
    } catch (e) {
      // 非扩展上下文，忽略
    }
  }

  // 搜索模式切换（已选中状态再次点击也会触发搜索，应对新消息/切会话场景）
  modeGlobal.addEventListener('click', () => {
    if (!modeGlobal.classList.contains('active')) {
      modeGlobal.classList.add('active');
      modeCurrent.classList.remove('active');
    }
    const query = searchInput.value.trim();
    if (query) {
      performSearch(query);
    }
  });

  modeCurrent.addEventListener('click', () => {
    if (!modeCurrent.classList.contains('active')) {
      modeCurrent.classList.add('active');
      modeGlobal.classList.remove('active');
    }
    const query = searchInput.value.trim();
    if (query) {
      performSearch(query);
    }
  });

  // 面板内容区点击（结果导航，不关闭面板，方便多次定位）
  document.getElementById('searchPanelContent').addEventListener('click', async (e) => {
    const item = e.target.closest('.search-result-item');
    if (!item) return;

    const sessionId = item.dataset.sessionId;
    const messageId = item.dataset.messageId;
    await navigateToSearchResult(sessionId, messageId);
    // 不关闭面板，保留搜索结果，方便继续点击其他结果
  });
}

/**
 * 打开面板
 */
function openPanel() {
  const panel = document.getElementById('searchPanel');
  const searchInput = document.getElementById('searchPanelInput');
  panel.classList.add('expanded');
  // 面板带展开过渡，rAF 时测量到的是过渡中的位置；已有搜索结果时重开会直接复用
  // 旧结果撑起的高度，偏移量会算小导致顶部被裁，这里同步夹取确保落位准确
  clampPanelToViewport(panel, { immediate: true });
  // 如果已有搜索词且结果为空，重新搜索
  if (searchInput.value.trim() && searchResults.length === 0) {
    performSearch(searchInput.value.trim());
  }
  setTimeout(() => searchInput.focus(), 100);
}

/**
 * 关闭面板（仅隐藏，不清空搜索结果）
 */
function closePanel() {
  const panel = document.getElementById('searchPanel');
  exitPanelFullscreen(panel);
  panel.classList.remove('expanded');
  releasePanelClamp(panel);
  // 关闭时取消正在进行的搜索
  cancelSearch = true;
  isSearching = false;
}

/**
 * 重置搜索状态
 */
function resetSearch() {
  cancelSearch = true;
  isSearching = false;
  searchResults = [];
  lastSearchQuery = '';
  const content = document.getElementById('searchPanelContent');
  const count = document.getElementById('searchPanelCount');
  if (content) content.innerHTML = `<div class="search-panel-empty">${t('searchPanel.startSearchHint')}</div>`;
  if (count) count.textContent = '';
}

/**
 * 执行搜索（异步增量式）
 */
async function performSearch(query) {
  if (!query || !query.trim()) return;
  query = query.trim().toLowerCase();

  // 如果已在搜索同一词，跳过
  if (isSearching && lastSearchQuery === query) return;

  // 取消之前的搜索
  cancelSearch = true;
  // 等待之前的搜索完全停止
  await new Promise(r => setTimeout(r, 50));

  isSearching = true;
  cancelSearch = false;
  searchResults = [];
  lastSearchQuery = query;

  const content = document.getElementById('searchPanelContent');
  const count = document.getElementById('searchPanelCount');
  content.innerHTML = `<div class="search-panel-loading">${t('searchPanel.searching')}</div>`;
  count.textContent = '';

  const modeGlobal = document.getElementById('searchModeGlobal');
  const isGlobal = modeGlobal.classList.contains('active');

  try {
    if (isGlobal) {
      await searchAllSessions(query, content, count);
    } else {
      await searchCurrentSession(query, content, count);
    }
  } catch (err) {
    logger.error('[SearchPanel] search error:', err);
    if (!cancelSearch) {
      content.innerHTML = `<div class="search-panel-empty">${t('searchPanel.searchError')}</div>`;
    }
  }

  if (!cancelSearch) {
    isSearching = false;
  }
}

/**
 * 搜索当前会话（从 state.messageHistory）
 */
async function searchCurrentSession(query, content, count) {
  const currentSessionId = state.activeSessionId;
  if (!currentSessionId) {
    content.innerHTML = `<div class="search-panel-empty">${t('searchPanel.noActiveSession')}</div>`;
    return;
  }

  const messages = state.messageHistory || [];
  const results = searchInMessages(messages, query, currentSessionId);

  if (cancelSearch) return;

  searchResults = results;
  count.textContent = results.length > 0 ? t('searchPanel.countResult', { count: results.length }) : t('searchPanel.noResult');

  if (results.length === 0) {
    content.innerHTML = `<div class="search-panel-empty">${t('searchPanel.noMatch')}</div>`;
    return;
  }

  renderSearchResults(results, query, content);
}

/**
 * 全局搜索所有会话
 */
async function searchAllSessions(query, content, count) {
  const currentSessionId = state.activeSessionId;
  const allSessions = await getAllSessions();
  // 归档会话不在搜索结果里出现（它们只在归档区可见，与 loadSessions 的默认过滤对齐）
  const visibleSessions = (allSessions || []).filter((s) => !s.archivedAt && !s.deletedAt);
  
  if (cancelSearch) return;

  if (!visibleSessions || visibleSessions.length === 0) {
    content.innerHTML = `<div class="search-panel-empty">${t('searchPanel.noSessionData')}</div>`;
    return;
  }

  const currentResults = [];
  const otherResults = [];

  // 先搜索当前会话（从 state 中取，更快）
  if (currentSessionId) {
    const messages = state.messageHistory || [];
    const results = searchInMessages(messages, query, currentSessionId);

    if (cancelSearch) return;

    // 获取当前会话标题
    const currentSession = allSessions.find(s => s.id === currentSessionId);
    const currentTitle = currentSession?.title || t('searchPanel.currentSession');

    for (const r of results) {
      currentResults.push({ ...r, sessionTitle: currentTitle });
    }

    // 立即渲染第一批结果
    searchResults = [...currentResults];
    count.textContent = t('searchPanel.searchingWithCount', { count: currentResults.length });
    renderSearchResults(searchResults, query, content, true);
  }

  // 逐个搜索其他会话（归档会话已被 visibleSessions 过滤掉）
  const otherSessions = visibleSessions.filter(s => s.id !== currentSessionId);

  for (const session of otherSessions) {
    if (cancelSearch) return;

    try {
      // 从 IndexedDB 加载完整会话数据
      const fullSession = await getSession(session.id);
      if (!fullSession || !fullSession.messageHistory) continue;

      const messages = fullSession.messageHistory || [];
      const results = searchInMessages(messages, query, session.id);

      if (results.length > 0) {
        for (const r of results) {
          otherResults.push({ ...r, sessionTitle: session.title || t('searchPanel.unknownSession') });
        }

        searchResults = [...currentResults, ...otherResults];
        const totalCount = currentResults.length + otherResults.length;
        count.textContent = totalCount > 0 ? t('searchPanel.countResult', { count: totalCount }) : t('searchPanel.noResult');
        renderSearchResults(searchResults, query, content);
      }
    } catch (err) {
      logger.warn('[SearchPanel] searchsession failed:', session.id, err);
    }

    // 每搜索一个会话后短暂暂停，让 UI 更新
    await new Promise(r => setTimeout(r, 10));
  }

  if (cancelSearch) return;

  const totalCount = searchResults.length;
  count.textContent = totalCount > 0 ? t('searchPanel.countResult', { count: totalCount }) : t('searchPanel.noResult');

  if (totalCount === 0) {
    content.innerHTML = `<div class="search-panel-empty">${t('searchPanel.noMatch')}</div>`;
    return;
  }

  renderSearchResults(searchResults, query, content);
}

/**
 * 在消息列表中搜索
 * @returns {Array<{messageId, content, role, sessionId, matchPreview}>}
 */
function searchInMessages(messages, query, sessionId) {
  const results = [];
  if (!messages || messages.length === 0) return results;

  const isAdvanced = query.includes('&') || query.includes('|');

  for (const msg of messages) {
    // 只搜索 assistant 和 user 消息
    if (msg.role !== 'assistant' && msg.role !== 'user') continue;
    
    // 跳过没有 messageId 的消息（无法定位到 DOM，展示无意义）
    const messageId = msg.messageId || msg.id;
    if (!messageId) continue;
    
    // 提取纯文本内容
    const textContent = extractTextContent(msg.content);
    if (!textContent) continue;

    const lowerContent = textContent.toLowerCase();
    let matchIdx = -1;
    let matchTerm = query;

    if (isAdvanced) {
      // 高级搜索: & = AND, | = OR, & 优先级高于 |
      const orGroups = query.split('|').map(g => g.trim()).filter(Boolean);
      let matched = false;
      for (const group of orGroups) {
        const andTerms = group.split('&').map(t => t.trim()).filter(Boolean);
        if (andTerms.length === 0) continue;
        const allMatch = andTerms.every(term => lowerContent.includes(term));
        if (allMatch) {
          matched = true;
          matchTerm = andTerms[0]; // 用于预览定位
          matchIdx = lowerContent.indexOf(matchTerm);
          break;
        }
      }
      if (!matched) continue;
    } else {
      if (!lowerContent.includes(query)) continue;
      matchIdx = lowerContent.indexOf(query);
    }

    // 生成匹配预览
    const queryLen = matchTerm.length;
    const start = Math.max(0, matchIdx - 30);
    const end = Math.min(textContent.length, matchIdx + queryLen + 30);
    let preview = textContent.substring(start, end);
    if (start > 0) preview = '...' + preview;
    if (end < textContent.length) preview = preview + '...';

    results.push({
      messageId,
      content: textContent.substring(0, 200),
      role: msg.role,
      sessionId,
      matchPreview: preview,
      query
    });
  }

  return results;
}

/**
 * 从消息内容中提取纯文本
 */
function extractTextContent(content) {
  if (!content) return '';
  if (typeof content === 'string') {
    // 移除 HTML 标签
    return content.replace(/<[^>]*>/g, '');
  }
  if (Array.isArray(content)) {
    return content
      .filter(c => c.type === 'text')
      .map(c => c.text || '')
      .join(' ');
  }
  return String(content);
}

/**
 * 渲染搜索结果
 * @param {boolean} isIncremental - 是否增量模式（搜索进行中）
 */
function renderSearchResults(results, query, contentEl, isIncremental) {
  if (!contentEl) {
    contentEl = document.getElementById('searchPanelContent');
  }
  if (!contentEl) return;

  if (results.length === 0) {
    contentEl.innerHTML = `<div class="search-panel-empty">${t('searchPanel.noMatch')}</div>`;
    return;
  }

  const currentSessionId = state.activeSessionId;
  const currentResults = results.filter(r => r.sessionId === currentSessionId);
  const otherResults = results.filter(r => r.sessionId !== currentSessionId);

  let html = '';
  const searchLabel = isIncremental ? t('searchPanel.searchingSuffix') : '';

  // 当前会话结果
  if (currentResults.length > 0) {
    html += `<div class="search-section">
      <div class="search-section-title">${t('searchPanel.currentSessionResults', { label: searchLabel, count: currentResults.length })}</div>
      ${renderResultItems(currentResults, query)}
    </div>`;
  }

  // 其他会话结果
  if (otherResults.length > 0) {
    html += `<div class="search-section">
      <div class="search-section-title">${t('searchPanel.otherSessionsResults', { count: otherResults.length })}</div>
      ${renderResultItems(otherResults, query)}
    </div>`;
  }

  contentEl.innerHTML = html;
}

/**
 * 渲染结果条目
 */
function renderResultItems(results, query) {
  return results.map((r, idx) => {
    const roleIcon = r.role === 'user' ? '👤' : '🤖';
    const roleLabel = r.role === 'user' ? t('searchPanel.roleUser') : t('searchPanel.roleAssistant');
    const sessionTitle = r.sessionTitle || '';
    const isCurrentSession = r.sessionId === state.activeSessionId;

    // 高亮匹配文本
    const highlightedPreview = highlightText(escapeHtml(r.matchPreview), query);

    return `
      <div class="search-result-item" data-session-id="${r.sessionId}" data-message-id="${r.messageId}" title="${escapeHtml(r.content)}">
        <div class="search-result-header">
          <span class="search-result-role">${roleIcon} ${roleLabel}</span>
          ${!isCurrentSession ? `<span class="search-result-session" title="${escapeHtml(sessionTitle)}">${escapeHtml(sessionTitle.length > 20 ? sessionTitle.substring(0, 20) + '...' : sessionTitle)}</span>` : ''}
        </div>
        <div class="search-result-preview">${highlightedPreview}</div>
      </div>
    `;
  }).join('');
}

/**
 * 文本高亮（支持 & / | 多词高亮）
 */
function highlightText(text, query) {
  if (!query) return text;
  // 提取所有搜索词（含 & / | 分隔）
  const terms = query.split(/[&|]/).map(t => t.trim()).filter(Boolean);
  if (terms.length === 0) return text;
  const escapedTerms = terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`(${escapedTerms.join('|')})`, 'gi');
  return text.replace(regex, '<mark class="search-highlight-match">$1</mark>');
}

/**
 * 导航到搜索结果
 */
async function navigateToSearchResult(sessionId, messageId) {
  if (!sessionId || !messageId) return;

  // 如果不在目标会话，先切换
  if (state.activeSessionId !== sessionId) {
    try {
      const previousSessionId = state.activeSessionId;
      const switched = await switchToSession(sessionId);
      // 切换失败说明会话已不存在
      if (switched === false || state.activeSessionId !== sessionId) {
        showToast(t('searchPanel.sessionNotExist'), 'warning');
        return;
      }
      // 触发 DOM 更新（session-switched 事件会重建 chatContainer）
      document.dispatchEvent(new CustomEvent('session-switched', {
        detail: { sessionId, previousSessionId, skipScrollRestore: true }
      }));
      // 刷新会话 Tab 选中状态
      try {
        const { renderSessionTabs } = await import('./session-manager-ui.js');
        renderSessionTabs();
      } catch (e) {
        logger.warn('[SearchPanel] refreshsessionTab failed:', e);
      }
    } catch (e) {
      logger.error('[SearchPanel] switchsession failed:', e);
      return;
    }
  }

  // 定位到消息（等待 DOM 重建完成）
  setTimeout(async () => {
    const chatContainer = document.getElementById('chatContainer');
    if (!chatContainer) {
      logger.warn('[SearchPanel] chatContainer not found');
      return;
    }
    // 与收藏 / 停靠芯片 / 会话跳转共用定位口径：贴顶 + 多帧校正，
    // 避免 content-visibility 占位高度让目标落到相邻消息上
    if (focusMessageInView(messageId)) return;

    const allMsgIds = Array.from(chatContainer.querySelectorAll('[data-message-id]'), el => el.dataset.messageId);
    logger.warn('[SearchPanel] positionmessage failed', {
      targetSessionId: sessionId,
      activeSessionId: state.activeSessionId,
      targetMessageId: messageId,
      typeOfMessageId: typeof messageId,
      messageIdLength: messageId.length,
      domMessageIds: allMsgIds,
      chatContainerHtmlLen: chatContainer.innerHTML.length,
    });
    showToast(t('searchPanel.messageDeleted'), 'warning');
    // 消息在 DOM 中找不到，说明是 IndexedDB 中的脏数据（之前删除未成功清理）
    // 自动从 IndexedDB 中移除，下次搜索不会再命中
    try {
      const cleaned = await deleteMessageFromSession(sessionId, messageId);
      if (cleaned) {
        // 也从当前搜索结果中移除，避免重复点击
        searchResults = searchResults.filter(r => !(r.sessionId === sessionId && r.messageId === messageId));
        // 刷新搜索结果面板
        const content = document.getElementById('searchPanelContent');
        const count = document.getElementById('searchPanelCount');
        if (content && searchResults.length > 0) {
          renderSearchResults(searchResults, lastSearchQuery, content);
          count.textContent = t('searchPanel.countResult', { count: searchResults.length });
        } else if (content && searchResults.length === 0) {
          content.innerHTML = `<div class="search-panel-empty">${t('searchPanel.noMatch')}</div>`;
          if (count) count.textContent = t('searchPanel.noResult');
        }
        logger.debug('[SearchPanel] cleaned IndexedDB dirtydata:', sessionId, messageId);
      }
    } catch (e) {
      logger.warn('[SearchPanel] cleanupdirtydata failed:', e);
    }
  }, 500);
}
