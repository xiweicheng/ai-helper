// shared/utils.js - Shared utility functions

export function debounce(func, wait) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

export function throttle(func, limit) {
  let inThrottle;
  return function executedFunction(...args) {
    if (!inThrottle) {
      func(...args);
      inThrottle = true;
      setTimeout(() => (inThrottle = false), limit);
    }
  };
}

export function formatDate(date) {
  return new Date(date).toLocaleString('zh-CN');
}

export function truncateText(text, maxLength) {
  if (!text) return '';
  if (text.length <= maxLength) return text;
  return text.substring(0, maxLength) + '...';
}

export function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

export function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substr(2);
}

/**
 * 生成消息 ID
 * 会话历史里的每条消息都必须带唯一 messageId：上下文压缩、分叉、删除、滚动定位都靠它定位。
 * 缺 id 的消息一旦成为压缩点，压缩记录会永久判「锚点失效」。
 */
export function generateMessageId() {
  return 'msg_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8);
}

export function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function getExtensionId() {
  return chrome.runtime.id;
}

export function getCurrentTabId() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      resolve(tabs.length > 0 ? tabs[0].id : null);
    });
  });
}

/**
 * 是否为本扩展自身的页面（side_panel.html / options.html 等）。
 *
 * 侧边栏可「脱离为独立窗口」：它本质是 chrome.windows.create({type:'popup'}) 打开的
 * 扩展页。面板页与 background 里的 `currentWindow` 会指向那个弹窗，其活跃 tab 就是
 * 扩展页自身。若把它当成用户正在看的页面，截图/切换标签页等工具会去激活它，
 * 而激活标签页会把它所在窗口提到系统最前（任务执行中就会莫名抢焦点）。
 * @param {string} url
 * @returns {boolean}
 */
export function isExtensionPageUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    return url.startsWith(chrome.runtime.getURL(''));
  } catch {
    return false;
  }
}

export function sendMessageToTab(tabId, message) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        resolve(null);
      } else {
        resolve(response);
      }
    });
  });
}

export function sendMessageToBackground(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, resolve);
  });
}
