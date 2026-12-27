// ui-prototype.js - UI 原型预览模块

import { getUiPrototype, listUiPrototypes, deleteUiPrototype } from '../storage/db.js';
import { ICON_EYE_24, ICON_EXTERNAL_LINK_24, ICON_EDIT_PEN_24, ICON_TRASH_24, ICON_DOWNLOAD_24 } from './icons.js';
import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';
import { initModalFullscreen } from './utils.js';

// 原型页面库弹窗全屏控制（initPrototypeEvents 时初始化）
let libraryFullscreen = null;

registerTranslations('zh', {
  uiProto: {
    defaultTitle: '原型',
    optimizePrompt: '请帮我优化这个UI原型界面 {id}（{title}），',
    loadFailed: '加载失败',
    noDescription: '暂无描述',
    previewInPanel: '面板内预览',
    continueOptimizeTitle: '继续优化',
    downloadPrototype: '下载原型',
    confirmDeleteTitle: '确认删除',
    confirmDeleteMessage: '确定删除原型 "{title}" 吗？此操作不可撤销。',
    deleteFailed: '删除失败: {message}',
    justNow: '刚刚',
    minutesAgo: '{count} 分钟前',
    hoursAgo: '{count} 小时前',
  },
});

registerTranslations('en', {
  uiProto: {
    defaultTitle: 'Prototype',
    optimizePrompt: 'Please help me optimize this UI prototype {id} ({title}), ',
    loadFailed: 'Load failed',
    noDescription: 'No description',
    previewInPanel: 'Preview in panel',
    continueOptimizeTitle: 'Continue optimizing',
    downloadPrototype: 'Download prototype',
    confirmDeleteTitle: 'Confirm delete',
    confirmDeleteMessage: 'Are you sure you want to delete prototype "{title}"? This action cannot be undone.',
    deleteFailed: 'Delete failed: {message}',
    justNow: 'Just now',
    minutesAgo: '{count} minutes ago',
    hoursAgo: '{count} hours ago',
  },
});

let currentPrototype = null;
let currentZoom = 1.0;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 2.0;
const ZOOM_STEP = 0.1;

/**
 * 包裹原型 HTML，确保在任意容器中都可滚动
 * - 完整 HTML 文档：注入样式覆盖 overflow:hidden
 * - HTML 片段：包裹为标准文档结构
 */
function wrapPrototypeHtml(html) {
  const trimmed = html.trim();
  if (/^\s*<!DOCTYPE\s/i.test(trimmed) || /^\s*<html[\s>]/i.test(trimmed)) {
    const scrollFix = '<style>html,body{overflow:auto!important;height:auto!important;}</style>';
    if (/<\/head>/i.test(trimmed)) {
      return trimmed.replace(/<\/head>/i, scrollFix + '</head>');
    } else if (/<body[\s>]/i.test(trimmed)) {
      return trimmed.replace(/<body([\s>])/i, '<body$1' + scrollFix);
    }
    return trimmed;
  }
  return `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;overflow:auto;">${trimmed}</body>
</html>`;
}

export function showUiPrototypeDialog(prototypeData) {
  logger.debug('[SidePanel] show UI prototype preview:', prototypeData);
  
  currentPrototype = prototypeData;
  resetZoom();
  
  const titleEl = document.getElementById('prototypeTitle');
  const descEl = document.getElementById('prototypeDescription');
  const iframeEl = document.getElementById('prototypeIframe');
  const localOpenBtn = document.getElementById('prototypeLocalOpenBtn');
  
  if (titleEl) {
    titleEl.textContent = prototypeData.title || t('prototype.previewTitle');
  }
  
  if (descEl) {
    descEl.textContent = prototypeData.description || '';
    descEl.style.display = prototypeData.description ? 'block' : 'none';
  }
  
  if (iframeEl && prototypeData.html) {
    iframeEl.srcdoc = wrapPrototypeHtml(prototypeData.html);
  }

  // 有本地文件路径时显示"本地浏览器打开"按钮
  if (localOpenBtn) {
    if (prototypeData.localPath) {
      localOpenBtn.style.display = '';
      localOpenBtn.dataset.path = prototypeData.localPath;
    } else {
      localOpenBtn.style.display = 'none';
    }
  }
  
  const overlay = document.getElementById('prototypeOverlay');
  if (overlay) {
    overlay.classList.add('show');
  }
  
  logger.debug('[SidePanel] UI prototype previewpopupshown');
}

export function hideUiPrototypeDialog() {
  const overlay = document.getElementById('prototypeOverlay');
  if (overlay) {
    overlay.classList.remove('show');
  }
  
  const iframeEl = document.getElementById('prototypeIframe');
  if (iframeEl) {
    iframeEl.srcdoc = '';
  }
  
  currentPrototype = null;
  
  logger.debug('[SidePanel] UI prototype previewpopuphidden');
}

export function continueOptimizePrototype() {
  if (!currentPrototype) return;
  
  const prototypeId = currentPrototype.id;
  const title = currentPrototype.title || t('uiProto.defaultTitle');

  hideUiPrototypeDialog();

  const userInput = document.getElementById('userInput');
  if (userInput) {
    userInput.value = t('uiProto.optimizePrompt', { id: prototypeId, title });
    userInput.focus();
    userInput.style.height = 'auto';
    userInput.style.height = userInput.scrollHeight + 'px';
  }
  
  logger.debug('[SidePanel] continue optimizeprototype:', prototypeId);
}

export function downloadPrototype() {
  if (!currentPrototype || !currentPrototype.html) {
    logger.error('[SidePanel] no downloadable prototype');
    return;
  }
  
  const wrappedHtml = wrapPrototypeHtml(currentPrototype.html);
  const blob = new Blob([wrappedHtml], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  
  const a = document.createElement('a');
  a.href = url;
  a.download = (currentPrototype.title || 'prototype').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, '_') + '.html';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  
  logger.debug('[SidePanel] prototype down loaded:', a.download);
}

export function openPrototypeInNewTab() {
  if (!currentPrototype || !currentPrototype.html) {
    logger.error('[SidePanel] no  has can open prototype');
    return;
  }
  
  const wrappedHtml = wrapPrototypeHtml(currentPrototype.html);
  // 使用 base64 data URI 在新标签页打开，避免 blob URL 继承扩展 CSP 导致 JS 被阻止
  const base64 = btoa(unescape(encodeURIComponent(wrappedHtml)));
  const dataUri = 'data:text/html;base64,' + base64;
  
  chrome.tabs.create({ url: dataUri, active: true });
  
  logger.debug('[SidePanel] prototype in newlabelpageopen');
}

export async function loadAndShowPrototype(prototypeId) {
  try {
    const prototype = await getUiPrototype(prototypeId);
    
    if (!prototype) {
      logger.error('[SidePanel] not foundprototype:', prototypeId);
      return;
    }
    
    showUiPrototypeDialog(prototype);
    
  } catch (err) {
    logger.error('[SidePanel] load prototype failed:', err);
  }
}

/**
 * 加载原型并在浏览器标签页中自动打开（用于远端代理场景）
 */
export async function loadAndAutoOpenPrototype(prototypeId) {
  try {
    const prototype = await getUiPrototype(prototypeId);
    
    if (!prototype) {
      logger.error('[SidePanel] not foundprototype (autoopen):', prototypeId);
      return;
    }
    
    currentPrototype = prototype;
    openPrototypeInNewTab();
    logger.debug('[SidePanel] prototype inbrowserlabelpageautoopen:', prototype.title);
  } catch (err) {
    logger.error('[SidePanel] autoopenprototype failed:', err);
  }
}

export async function showPrototypeLibrary() {
  const listEl = document.getElementById('prototypeLibraryList');
  const modal = document.getElementById('prototypeLibraryModal');
  
  if (!listEl || !modal) return;
  
  listEl.innerHTML = `<div class="prototype-library-empty">${t('common.loading')}</div>`;
  
  try {
    const prototypes = await listUiPrototypes();
    
    renderPrototypeLibraryList(prototypes);
    
    // 绑定搜索和排序事件
    bindPrototypeLibraryControls(prototypes);
    
  } catch (err) {
    logger.error('[SidePanel] loadprototype page library failed:', err);
    listEl.innerHTML = `<div class="prototype-library-empty">${t('uiProto.loadFailed')}</div>`;
  }
  
  modal.classList.add('show');
  logger.debug('[SidePanel] prototype page libraryshown');
}

function renderPrototypeLibraryList(prototypes) {
  const listEl = document.getElementById('prototypeLibraryList');
  if (!listEl) return;

  if (prototypes.length === 0) {
    listEl.innerHTML = `<div class="prototype-library-empty">${t('prototype.empty')}</div>`;
  } else {
    listEl.innerHTML = prototypes.map(p => {
        const shortId = p.id.replace('proto_', '').slice(-6);
        return `
        <div class="prototype-library-item" data-id="${p.id}">
          <div class="prototype-library-item-info">
            <div class="prototype-library-item-title" title="${escapeHtml(p.title)}">${escapeHtml(p.title)}</div>
            ${p.description ? `<div class="prototype-library-item-desc" title="${escapeHtml(p.description)}">${escapeHtml(p.description)}</div>` : `<div class="prototype-library-item-desc prototype-library-item-desc-empty">${t('uiProto.noDescription')}</div>`}
            <div class="prototype-library-item-meta">
              <span class="prototype-library-item-id">ID: ${shortId}</span>
              <span class="prototype-library-item-time">${formatTime(p.createdAt)}</span>
            </div>
          </div>
          <div class="prototype-library-item-actions">
            <button class="prototype-library-item-open" title="${t('uiProto.previewInPanel')}">
              ${ICON_EYE_24}
            </button>
            ${p.localPath ? `
            <button class="prototype-library-item-local-open" data-path="${escapeHtml(p.localPath)}" title="${t('prototype.openLocal')}">
              ${ICON_EXTERNAL_LINK_24}
            </button>
            ` : ''}
            <button class="prototype-library-item-optimize" data-id="${p.id}" title="${t('uiProto.continueOptimizeTitle')}">
              ${ICON_EDIT_PEN_24}
            </button>
            <button class="prototype-library-item-delete" data-id="${p.id}" title="${t('common.delete')}">
              ${ICON_TRASH_24}
            </button>
            <button class="prototype-library-item-download" data-id="${p.id}" title="${t('uiProto.downloadPrototype')}">
              ${ICON_DOWNLOAD_24}
            </button>
          </div>
        </div>
      `;
      }).join('');
      
      listEl.querySelectorAll('.prototype-library-item').forEach(item => {
        const infoArea = item.querySelector('.prototype-library-item-info');
        const openBtn = item.querySelector('.prototype-library-item-open');
        const localOpenBtn = item.querySelector('.prototype-library-item-local-open');
        const optimizeBtn = item.querySelector('.prototype-library-item-optimize');
        const deleteBtn = item.querySelector('.prototype-library-item-delete');
        const downloadBtn = item.querySelector('.prototype-library-item-download');
        
        if (infoArea) {
          infoArea.addEventListener('click', () => {
            const id = item.dataset.id;
            loadAndShowPrototype(id);
          });
        }
        
        if (openBtn) {
          openBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = item.dataset.id;
            loadAndShowPrototype(id);
          });
        }

        if (localOpenBtn) {
          localOpenBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const path = localOpenBtn.dataset.path;
            chrome.runtime.sendMessage({ type: 'OPEN_LOCAL_PROTOTYPE', path }, (response) => {
              if (!response?.success) {
                logger.error('[SidePanel] local browseropen failed:', response?.error);
              }
            });
          });
        }
        
        if (optimizeBtn) {
          optimizeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = optimizeBtn.dataset.id;
            const title = item.querySelector('.prototype-library-item-title')?.textContent || t('uiProto.defaultTitle');
            continueOptimizeFromLibrary(id, title);
            hidePrototypeLibrary();
          });
        }

        if (deleteBtn) {
          deleteBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = deleteBtn.dataset.id;
            const title = item.querySelector('.prototype-library-item-title')?.textContent || t('uiProto.defaultTitle');
            deletePrototypeItem(id, title);
          });
        }

        if (downloadBtn) {
          downloadBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = downloadBtn.dataset.id;
            downloadPrototypeFromLibrary(id);
          });
        }
      });
    }
  }

function bindPrototypeLibraryControls(allPrototypes) {
  const applyFilter = () => {
    const searchInput = document.getElementById('prototypeLibrarySearch');
    const sortSelect = document.getElementById('prototypeLibrarySort');
    const searchText = (searchInput?.value || '').trim().toLowerCase();
    const sortValue = sortSelect?.value || 'createdAt_desc';
    
    let filtered = allPrototypes;
    if (searchText) {
      filtered = allPrototypes.filter(p =>
        (p.title || '').toLowerCase().includes(searchText) ||
        (p.description || '').toLowerCase().includes(searchText)
      );
    }
    
    // 排序
    const [field, order] = sortValue.split('_');
    filtered = [...filtered].sort((a, b) => {
      let cmp;
      if (field === 'title') {
        cmp = (a.title || '').localeCompare(b.title || '', 'zh-CN');
      } else {
        cmp = (a.createdAt || 0) - (b.createdAt || 0);
      }
      return order === 'desc' ? -cmp : cmp;
    });
    
    renderPrototypeLibraryList(filtered);
  };
  
  const searchInput = document.getElementById('prototypeLibrarySearch');
  const sortSelect = document.getElementById('prototypeLibrarySort');
  
  if (searchInput) {
    const newSearch = searchInput.cloneNode(true);
    searchInput.parentNode.replaceChild(newSearch, searchInput);
    newSearch.addEventListener('input', applyFilter);
  }
  
  if (sortSelect) {
    const newSort = sortSelect.cloneNode(true);
    sortSelect.parentNode.replaceChild(newSort, sortSelect);
    newSort.addEventListener('change', applyFilter);
  }
}

export function hidePrototypeLibrary() {
  const modal = document.getElementById('prototypeLibraryModal');
  if (modal) {
    modal.classList.remove('show');
  }
  if (libraryFullscreen) libraryFullscreen.setFullscreen(false);
  logger.debug('[SidePanel] prototype page libraryhidden');
}

function continueOptimizeFromLibrary(prototypeId, title) {
  const userInput = document.getElementById('userInput');
  if (userInput) {
    userInput.value = t('uiProto.optimizePrompt', { id: prototypeId, title });
    userInput.focus();
    userInput.style.height = 'auto';
    userInput.style.height = userInput.scrollHeight + 'px';
  }
  
  logger.debug('[SidePanel]  from prototype page librarycontinue optimizeprototype:', prototypeId);
}

async function downloadPrototypeFromLibrary(prototypeId) {
  try {
    const prototype = await getUiPrototype(prototypeId);
    if (!prototype || !prototype.html) {
      logger.error('[SidePanel] download prototype failed:not foundprototype', prototypeId);
      return;
    }
    
    const wrappedHtml = wrapPrototypeHtml(prototype.html);
    const blob = new Blob([wrappedHtml], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    
    const a = document.createElement('a');
    a.href = url;
    a.download = (prototype.title || 'prototype').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, '_') + '.html';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    
    logger.debug('[SidePanel] prototype fromprototypelibrarydownload:', a.download);
  } catch (err) {
    logger.error('[SidePanel] download prototype failed:', err);
  }
}

async function deletePrototypeItem(prototypeId, title) {
  const confirmed = await showConfirm(
    t('uiProto.confirmDeleteTitle'),
    t('uiProto.confirmDeleteMessage', { title }),
    t('common.delete')
  );
  
  if (!confirmed) return;
  
  try {
    // 删除前先获取原型数据，检查是否有本地文件
    const prototype = await getUiPrototype(prototypeId);
    
    await deleteUiPrototype(prototypeId);
    logger.debug('[SidePanel] prototype deleted:', prototypeId);

    // 级联删除本地文件
    if (prototype?.localPath) {
      chrome.runtime.sendMessage(
        { type: 'DELETE_LOCAL_PROTOTYPE', path: prototype.localPath },
        (response) => {
          if (response?.success) {
            logger.debug('[SidePanel] local prototypefile deleted:', prototype.localPath);
          } else {
            logger.warn('[SidePanel] local prototypefiledelete failed:', response?.error);
          }
        }
      );
    }

    showPrototypeLibrary();
  } catch (err) {
    logger.error('[SidePanel] delete prototype failed:', err);
    alert(t('uiProto.deleteFailed', { message: err.message }));
  }
}

/**
 * 显示自定义确认弹窗，返回 Promise<boolean>
 * @param {string} title 标题
 * @param {string} message 提示消息
 * @param {string} okText 确认按钮文字，默认"确认"
 */
function showConfirm(title, message, okText = t('common.confirm')) {
  return new Promise((resolve) => {
    const modal = document.getElementById('genericConfirmModal');
    const titleEl = document.getElementById('genericConfirmTitle');
    const messageEl = document.getElementById('genericConfirmMessage');
    const okBtn = document.getElementById('genericConfirmOkBtn');
    const cancelBtn = document.getElementById('genericConfirmCancelBtn');
    
    if (!modal) {
      resolve(confirm(message));
      return;
    }
    
    titleEl.textContent = title;
    messageEl.textContent = message;
    okBtn.textContent = okText;
    
    const cleanup = () => {
      modal.classList.remove('show');
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
    };
    
    const onOk = () => { cleanup(); resolve(true); };
    const onCancel = () => { cleanup(); resolve(false); };
    
    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    
    modal.classList.add('show');
  });
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function formatTime(timestamp) {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  const now = new Date();
  const diff = now - date;
  
  if (diff < 60000) {
    return t('uiProto.justNow');
  } else if (diff < 3600000) {
    return t('uiProto.minutesAgo', { count: Math.floor(diff / 60000) });
  } else if (diff < 86400000) {
    return t('uiProto.hoursAgo', { count: Math.floor(diff / 3600000) });
  } else {
    return date.toLocaleDateString('zh-CN');
  }
}

// ========== 缩放功能 ==========

function applyZoom(newZoom) {
  currentZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, newZoom));
  currentZoom = Math.round(currentZoom * 100) / 100;
  
  const iframeEl = document.getElementById('prototypeIframe');
  const levelEl = document.getElementById('prototypeZoomLevel');
  
  if (iframeEl) {
    iframeEl.style.zoom = currentZoom;
  }
  
  if (levelEl) {
    levelEl.textContent = Math.round(currentZoom * 100) + '%';
    if (currentZoom !== 1.0) {
      levelEl.classList.add('zoomed');
    } else {
      levelEl.classList.remove('zoomed');
    }
  }
}

function zoomIn() {
  applyZoom(currentZoom + ZOOM_STEP);
  flashZoomLevel();
}

function zoomOut() {
  applyZoom(currentZoom - ZOOM_STEP);
  flashZoomLevel();
}

function resetZoom() {
  applyZoom(1.0);
}

function setZoom(level) {
  applyZoom(level);
  flashZoomLevel();
}

function flashZoomLevel() {
  const levelEl = document.getElementById('prototypeZoomLevel');
  if (!levelEl) return;
  levelEl.classList.add('flash');
  setTimeout(() => levelEl.classList.remove('flash'), 150);
}

function handleZoomWheel(e) {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  
  if (e.deltaY < 0) {
    zoomIn();
  } else {
    zoomOut();
  }
}

function handleZoomKeydown(e) {
  if ((e.ctrlKey || e.metaKey) && e.key === '0') {
    e.preventDefault();
    resetZoom();
  }
}

export function initPrototypeEvents() {
  const closeBtn = document.getElementById('prototypeCloseBtn');
  if (closeBtn) {
    closeBtn.addEventListener('click', hideUiPrototypeDialog);
  }
  
  const downloadBtn = document.getElementById('prototypeDownloadBtn');
  if (downloadBtn) {
    downloadBtn.addEventListener('click', downloadPrototype);
  }
  
  const openTabBtn = document.getElementById('prototypeOpenTabBtn');
  if (openTabBtn) {
    openTabBtn.addEventListener('click', openPrototypeInNewTab);
  }

  const localOpenBtn = document.getElementById('prototypeLocalOpenBtn');
  if (localOpenBtn) {
    localOpenBtn.addEventListener('click', () => {
      const path = localOpenBtn.dataset.path;
      if (path) {
        chrome.runtime.sendMessage({ type: 'OPEN_LOCAL_PROTOTYPE', path }, (response) => {
          if (!response?.success) {
            logger.error('[SidePanel] local browseropen failed:', response?.error);
          }
        });
      }
    });
  }
  
  const continueBtn = document.getElementById('prototypeContinueBtn');
  if (continueBtn) {
    continueBtn.addEventListener('click', continueOptimizePrototype);
  }
  
  // 缩放按钮事件
  const zoomInBtn = document.getElementById('prototypeZoomInBtn');
  if (zoomInBtn) {
    zoomInBtn.addEventListener('click', zoomIn);
  }
  
  const zoomOutBtn = document.getElementById('prototypeZoomOutBtn');
  if (zoomOutBtn) {
    zoomOutBtn.addEventListener('click', zoomOut);
  }
  
  const zoomLevel = document.getElementById('prototypeZoomLevel');
  if (zoomLevel) {
    zoomLevel.addEventListener('click', resetZoom);
  }
  
  // Ctrl+滚轮缩放
  const contentEl = document.getElementById('prototypeContent');
  if (contentEl) {
    contentEl.addEventListener('wheel', handleZoomWheel, { passive: false });
  }
  
  // Ctrl+0 快捷键
  document.addEventListener('keydown', handleZoomKeydown);
  
  const libraryCloseBtn = document.getElementById('prototypeLibraryCloseBtn');
  if (libraryCloseBtn) {
    libraryCloseBtn.addEventListener('click', hidePrototypeLibrary);
  }

  const libraryModal = document.getElementById('prototypeLibraryModal');
  const libraryFullscreenBtn = document.getElementById('prototypeLibraryFullscreenBtn');
  if (libraryModal && libraryFullscreenBtn) {
    libraryFullscreen = initModalFullscreen(libraryModal, libraryFullscreenBtn);
  }
  
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'SHOW_UI_PROTOTYPE') {
      logger.debug('[SidePanel] received showprototyperequested :', message);
      if (message.data.localOpened) {
        // 已在代理端浏览器打开，不弹窗
        logger.debug('[SidePanel] prototype inagent-side browseropen,skip popup');
      } else if (message.data.isRemoteAgent) {
        // 远端代理：自动在浏览器标签页打开
        logger.debug('[SidePanel] remoteagent,will use browserlabelpageautoopenprototype');
        loadAndAutoOpenPrototype(message.data.prototypeId);
      } else {
        // 默认：在侧边栏弹窗预览
        loadAndShowPrototype(message.data.prototypeId);
      }
      sendResponse({ success: true });
    }
  });
  
  logger.debug('[SidePanel] UI prototype moduleeventinitializing');
}
