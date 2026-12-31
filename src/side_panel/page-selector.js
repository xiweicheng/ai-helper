// side_panel/page-selector.js - 网页选择器（@ 弹出框中「网页」Tab）
import state from './state.js';
import { escapeHtml, adjustInputHeight } from './utils.js';
import { stripActiveTrigger } from './input-trigger.js';
import { hideAgentAtSelector } from './agent-at-selector.js';
import { sendMessage } from './chat-manager.js';
import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';

registerTranslations('zh', {
  pageSelector: {
    noOpenPages: '暂无打开的网页',
    noTitle: '无标题',
    currentTab: '当前',
    openNewTab: '新建标签页',
    interpretPage: '解读',
    summarizePage: '总结',
    translatePage: '翻译',
    interpretMsg: '解读一下当前网页',
    summarizeMsg: '总结一下当前网页',
    translateMsg: '翻译一下当前网页',
  },
});
registerTranslations('en', {
  pageSelector: {
    noOpenPages: 'No open pages',
    noTitle: 'Untitled',
    currentTab: 'Current',
    openNewTab: 'Open new tab',
    interpretPage: 'Interpret',
    summarizePage: 'Summarize',
    translatePage: 'Translate',
    interpretMsg: 'Interpret the current webpage',
    summarizeMsg: 'Summarize the current webpage',
    translateMsg: 'Translate the current webpage',
  },
});

/**
 * 获取当前窗口所有打开的标签页
 * 当前激活的标签页会排在首位，便于 @ 弹出列表时快速默认选中当前页面
 */
export async function getOpenTabs() {
  try {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    // 稳定排序：当前激活的标签页置顶，其余保持原顺序
    return [...tabs].sort((a, b) => {
      if (a.active === b.active) return 0;
      return a.active ? -1 : 1;
    });
  } catch (err) {
    logger.error('[PageSelector] getlabelpage failed:', err);
    return [];
  }
}

/**
 * 渲染网页列表
 */
export async function renderPageList(filterText = '') {
  const pageList = document.getElementById('agentPageList');
  if (!pageList) return;

  const tabs = await getOpenTabs();
  const filterLower = filterText.toLowerCase();

  // 过滤标签页（按标题或 URL）
  const filteredTabs = tabs.filter(tab => {
    if (!tab.url) return false;
    if (!filterText) return true;
    const titleMatch = (tab.title || '').toLowerCase().includes(filterLower);
    const urlMatch = tab.url.toLowerCase().includes(filterLower);
    return titleMatch || urlMatch;
  });

  if (filteredTabs.length === 0) {
    pageList.innerHTML = `<div class="prompt-empty">${t('pageSelector.noOpenPages')}</div>`;
    state.selectedPageIndex = -1;
    return;
  }

  state.selectedPageIndex = 0;
  const currentSelectedPageId = state.selectedPage ? state.selectedPage.id : null;

  pageList.innerHTML = filteredTabs.map((tab, index) => {
    const title = tab.title || t('pageSelector.noTitle');
    const url = tab.url || '';
    const favIcon = tab.favIconUrl
      ? `<img src="${escapeHtml(tab.favIconUrl)}" width="16" height="16" style="flex-shrink:0;" class="favicon-img">`
      : '<span style="font-size:calc(14px * var(--ui-font-scale, 1));flex-shrink:0;">🌐</span>';
    const isActiveBadge = tab.active ? `<span class="current-tab-badge">${t('pageSelector.currentTab')}</span>` : '';
    const isPageSelected = tab.id === currentSelectedPageId;

    return `
      <div class="prompt-item prompt-item-page ${index === 0 ? 'selected' : ''}"
           data-index="${index}" data-tab-id="${tab.id}">
        <span class="prompt-item-index">${index + 1}</span>
        ${favIcon}
        <span class="prompt-item-content" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
        ${isActiveBadge}
        <span class="prompt-item-code" title="${escapeHtml(url)}">${escapeHtml(url)}</span>
        ${isPageSelected ? `<span class="page-item-actions"><span class="page-selected-mark">✓</span></span>` : ''}
        <span class="page-action-toolbar">
          <span class="page-action-btn" data-action="interpret" data-tab-id="${tab.id}" title="${t('pageSelector.interpretPage')}">${t('pageSelector.interpretPage')}</span>
          <span class="page-action-btn" data-action="summarize" data-tab-id="${tab.id}" title="${t('pageSelector.summarizePage')}">${t('pageSelector.summarizePage')}</span>
          <span class="page-action-btn" data-action="translate" data-tab-id="${tab.id}" title="${t('pageSelector.translatePage')}">${t('pageSelector.translatePage')}</span>
        </span>
      </div>
    `;
  }).join('');

  // favicon 加载失败时隐藏（替代内联 onerror，避免 MV3 CSP 拦截）
  pageList.querySelectorAll('img.favicon-img').forEach(img => {
    img.addEventListener('error', () => { img.style.display = 'none'; });
  });

  // 绑定点击事件
  pageList.querySelectorAll('.prompt-item').forEach(item => {
    item.addEventListener('click', (e) => {
      // 工具栏按钮点击
      const actionBtn = e.target.closest('.page-action-btn');
      if (actionBtn) {
        e.stopPropagation();
        handlePageAction(parseInt(actionBtn.dataset.tabId), actionBtn.dataset.action);
        return;
      }
      const tabId = parseInt(item.dataset.tabId);
      selectPageByTabId(tabId);
    });
  });
}

/**
 * 更新网页列表选中状态
 */
export function updatePageSelection(items) {
  items.forEach((item, index) => {
    if (index === state.selectedPageIndex) {
      item.classList.add('selected');
      // 自动滚动到可见区域
      item.scrollIntoView({ block: 'nearest' });
    } else {
      item.classList.remove('selected');
    }
  });
}

/**
 * 选中网页
 */
export function selectPage(tab) {
  state.selectedPage = {
    id: tab.id,
    title: tab.title || t('pageSelector.noTitle'),
    url: tab.url || '',
    favIconUrl: tab.favIconUrl || ''
  };

  // 显示网页指示器
  const indicator = document.getElementById('pageIndicator');
  const indicatorName = document.getElementById('pageIndicatorName');
  if (indicator && indicatorName) {
    const displayTitle = (state.selectedPage.title && state.selectedPage.title !== t('pageSelector.noTitle')) ? state.selectedPage.title : '';
    const displayUrl = state.selectedPage.url || '';
    if (displayTitle && displayUrl) {
      indicatorName.textContent = `${displayTitle} · ${displayUrl}`;
    } else {
      indicatorName.textContent = displayTitle || displayUrl;
    }
    indicator.style.display = 'flex';
  }
}

/**
 * 取消选中网页
 */
export function clearPageSelection() {
  state.selectedPage = null;
  state.selectedPageIndex = -1;

  const indicator = document.getElementById('pageIndicator');
  if (indicator) {
    indicator.style.display = 'none';
  }
}

/**
 * 通过 tabId 选中网页
 */
function selectPageByTabId(tabId) {
  const userInput = document.getElementById('userInput');

  // 只移除光标前最近的 @xxx 触发 token，触发符之前与光标之后的内容（含其他行）保留；
  // 旧实现 substring(0, lastIndexOf('@')) 截到文末，会把下方已有的多行内容一并清空。
  if (userInput) {
    const stripped = stripActiveTrigger(userInput.value, userInput.selectionStart, 'at');
    if (stripped) {
      userInput.value = stripped.value;
      userInput.selectionStart = userInput.selectionEnd = stripped.caret;
    }
    // 无论触发符是否仍在，选中后都要把焦点交还输入框
    userInput.focus();
  }

  // 通过代理获取 tab 信息
  chrome.tabs.get(tabId, (tab) => {
    if (chrome.runtime.lastError || !tab) {
      logger.error('[PageSelector] getlabelpageinfo failed:', chrome.runtime.lastError);
      return;
    }

    selectPage(tab);

    // 隐藏选择器
    hideAgentAtSelector();

    // 聚焦输入框
    if (userInput) {
      userInput.focus();
      adjustInputHeight();
    }
  });
}

/**
 * 处理网页快捷操作（解读/总结/翻译）
 */
export function handlePageAction(tabId, action) {
  const msgMap = {
    interpret: t('pageSelector.interpretMsg'),
    summarize: t('pageSelector.summarizeMsg'),
    translate: t('pageSelector.translateMsg'),
  };
  const msg = msgMap[action];
  if (!msg) return;

  // 先选中该网页，再发送消息
  chrome.tabs.get(tabId, (tab) => {
    if (chrome.runtime.lastError || !tab) {
      logger.error('[PageSelector] get tab info failed:', chrome.runtime.lastError);
      return;
    }
    selectPage(tab);
    hideAgentAtSelector();

    const userInput = document.getElementById('userInput');
    if (userInput) {
      userInput.value = msg;
      adjustInputHeight();
    }
    sendMessage();
  });
}

/**
 * 初始化页面指标器事件
 */
export function initPageIndicatorEvents() {
  const closeBtn = document.getElementById('pageIndicatorClose');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      clearPageSelection();
    });
  }
}
