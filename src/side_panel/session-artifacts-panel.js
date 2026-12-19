// session-artifacts-panel.js - 会话文件产物侧边抽屉
//
// 背景：消息级产物已存在（每条 AI 回复页脚的 artifacts-btn 弹框），但用户想找
// 「这个会话一共产出了哪些文件」时，只能逐条翻消息、逐个打开弹框。
//
// 方案：从当前会话全部消息的 executionLog + 正文声明聚合产物（按路径去重、保留最新状态、
// 记录产生它的来源消息），在对话区右侧展开抽屉统一展示，复用产物弹框已有的
// 预览 / 下载 / 定位 / 复制能力，并增加「跳转到来源消息」。
//
// 入口与查找条对称：左侧会话栏展开时的顶部标题栏按钮 + 标签栏模式的悬停浮层按钮。
import state from './state.js';
import { t, registerTranslations } from '../shared/i18n.js';
import { extractTextFromContent } from '../shared/token-counter.js';
import {
  buildArtifactsForMessage,
  filterInvalidArtifacts,
  downloadArtifact,
  previewArtifact,
  locateArtifact,
  copyArtifact,
} from './artifacts-manager.js';
import { getFileIcon, supportsPreview } from './workspace-manager.js';
import { prepareWorkspacePanelForArtifacts } from './workspace-panel.js';
import { bindFullscreenButton, createFullscreenButton, exitPanelFullscreen, isPanelFullscreen } from './panel-fullscreen.js';
import { enablePanelFloat } from './panel-float.js';
import { showToast, focusMessageInView, clampPanelToViewport } from './utils.js';
import { closeSessionFind } from './session-find.js';
import { resolveHistoryNav } from './input-history-nav.js';
import { getSession } from '../storage/db.js';
import logger from '../shared/logger.js';

registerTranslations('zh', {
  sessionArtifacts: {
    title: '会话文件产物',
    entryTitle: '会话文件产物',
    entryTitleCount: '会话文件产物 ({count})',
    filterPlaceholder: '筛选文件名...',
    clearFilter: '清空筛选',
    sort: '排序',
    sortTitle: '排序：{mode}',
    sortUpdatedDesc: '最近更新',
    sortUpdatedAsc: '最早更新',
    sortNameAsc: '文件名 A→Z',
    sortNameDesc: '文件名 Z→A',
    sortCountDesc: '操作次数最多',
    refresh: '刷新',
    close: '关闭',
    loading: '加载中...',
    empty: '当前会话暂无文件产物',
    emptyHint: 'AI 生成或修改文件后会显示在这里',
    noMatch: '没有匹配的文件',
    deletedToggle: '已删除({count})',
    deletedTag: '已删除',
    preview: '预览',
    download: '下载',
    locate: '定位到工作目录',
    copy: '复制文件名（Ctrl/Cmd+点击复制路径）',
    jumpSource: '跳转到来源消息',
    sourceNotFound: '未找到对应的来源消息',
    operationCount: '操作 {count} 次',
    loadFailed: '加载文件产物失败',
  },
});

registerTranslations('en', {
  sessionArtifacts: {
    title: 'Session files',
    entryTitle: 'Session files',
    entryTitleCount: 'Session files ({count})',
    filterPlaceholder: 'Filter by file name...',
    clearFilter: 'Clear filter',
    sort: 'Sort',
    sortTitle: 'Sort: {mode}',
    sortUpdatedDesc: 'Recently updated',
    sortUpdatedAsc: 'Oldest updated',
    sortNameAsc: 'File name A→Z',
    sortNameDesc: 'File name Z→A',
    sortCountDesc: 'Most operations',
    refresh: 'Refresh',
    close: 'Close',
    loading: 'Loading...',
    empty: 'No file artifacts in this session',
    emptyHint: 'Files generated or modified by AI will appear here',
    noMatch: 'No matching files',
    deletedToggle: 'Deleted({count})',
    deletedTag: 'Deleted',
    preview: 'Preview',
    download: 'Download',
    locate: 'Locate in workspace',
    copy: 'Copy file name (Ctrl/Cmd+click to copy path)',
    jumpSource: 'Jump to source message',
    sourceNotFound: 'Source message not found',
    operationCount: '{count} operations',
    loadFailed: 'Failed to load file artifacts',
  },
});

// 与 AI 回复底部工具条「文件产物」按钮同款图标（带加号的文件），避免与工作目录的文件夹图标混淆
const ICON_ARTIFACTS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg>';
const ICON_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
const ICON_REFRESH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>';
const ICON_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
const ICON_PREVIEW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const ICON_DOWNLOAD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
const ICON_LOCATE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
const ICON_COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const ICON_JUMP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>';
const ICON_CLEAR = '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z"/></svg>';
const ICON_SORT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="6" x2="13" y2="6"/><line x1="4" y1="12" x2="10" y2="12"/><line x1="4" y1="18" x2="7" y2="18"/><polyline points="15 14 18 17 21 14"/><line x1="18" y1="7" x2="18" y2="17"/></svg>';

const FILTER_HISTORY_KEY = 'sessionArtifactsFilterHistory';
const FILTER_HISTORY_MAX = 20;
const SORT_STORAGE_KEY = 'sessionArtifactsSortMode';
const SORT_MODES = ['updatedDesc', 'updatedAsc', 'nameAsc', 'nameDesc', 'countDesc'];
const SORT_LABEL_KEYS = {
  updatedDesc: 'sortUpdatedDesc',
  updatedAsc: 'sortUpdatedAsc',
  nameAsc: 'sortNameAsc',
  nameDesc: 'sortNameDesc',
  countDesc: 'sortCountDesc',
};

/** 流式/生成状态事件触发的徽标刷新去抖 */
const REFRESH_DEBOUNCE_MS = 250;
/** 手动刷新至少展示旋转反馈的时长，避免校验很快时用户完全感知不到点击生效 */
const REFRESH_FEEDBACK_MS = 350;
/** 文件名筛选输入防抖：避免每敲一个字符就重绘整份列表 */
const FILTER_RENDER_DEBOUNCE_MS = 140;

let drawerEl = null;
let titleEl = null;
let countEl = null;
let filterInputEl = null;
let filterClearEl = null;
let deletedToggleEl = null;
let refreshBtnEl = null;
let sortWrapEl = null;
let sortBtnEl = null;
let sortMenuEl = null;
let sortMode = 'updatedDesc';
let listEl = null;
let renderedKey = '';
let filterRenderTimer = null;
let filterHistory = [];
let filterHistoryIndex = -1;
let filterHistoryLoaded = false;
// 非当前会话的产物数量缓存（悬停浮层展示用），key 为 sessionId
const inactiveCountCache = new Map();
let resizeObserver = null;
let workspacePanelObserver = null;
let syncFullscreenBtn = () => {};
let isOpen = false;
let showDeleted = false;
let currentEntries = [];
let renderToken = 0;
let refreshTimer = null;
let refreshInFlight = 0;
let refreshSpinnerUntil = 0;
let refreshSpinnerTimer = null;
let inited = false;

/**
 * 会话级产物缓存：key 变化（会话切换 / 消息增减）才重算。
 * validated 表示本次聚合结果是否已经过文件存在性校验；未校验的结果不能用来显示徽标计数，
 * 否则会把磁盘上已不存在的产物也计入，出现「先显示大数字再变小/消失」的跳动。
 */
let cache = { key: '', sessionId: '', validated: false, entries: [] };

// ==================== 聚合（纯函数，便于单测） ====================

function normalizeArtifactKey(p) {
  return String(p || '').replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

function fallbackFileName(p) {
  const norm = normalizeArtifactKey(p);
  const parts = norm.split('/');
  return parts[parts.length - 1] || norm;
}

function parseTime(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * 把会话消息聚合成文件产物列表。
 * 规则：
 *  - 只取 assistant 消息，逐条用 buildArtifactsForMessage 提取（executionLog 静态分析 + 正文声明）
 *  - 按规范化路径去重；同一文件多次操作只保留一行，记录最新状态、操作次数与最新来源消息
 *  - 最新一次操作带 deleted 标记（同一条日志里删除）或异步校验不存在的，标记 deleted=true
 *  - 按最新操作时间倒序（无时间戳的排后）
 *
 * @param {Array<Object>} messages - 会话 messageHistory
 * @returns {Array<Object>} 聚合后的产物条目
 */
export function collectSessionArtifacts(messages) {
  const list = Array.isArray(messages) ? messages : [];
  const byKey = new Map();
  let seq = 0;

  for (const msg of list) {
    if (!msg || msg.role !== 'assistant') continue;
    const rawText = extractTextFromContent(msg.content) || '';
    let artifacts = [];
    try {
      artifacts = buildArtifactsForMessage(Array.isArray(msg.executionLog) ? msg.executionLog : [], rawText);
    } catch (err) {
      logger.debug('[SessionArtifacts] extract failed:', err?.message || err);
      continue;
    }
    const msgTs = parseTime(msg.timestamp);
    for (const a of artifacts) {
      if (!a || !a.path) continue;
      const key = normalizeArtifactKey(a.path);
      if (!key) continue;
      const timestamp = parseTime(a.timestamp) ?? msgTs;
      const latest = {
        path: a.path,
        fileName: a.fileName || fallbackFileName(a.path),
        type: a.type || 'file',
        action: a.action || 'typeOther',
        toolName: a.toolName || '',
        size: Number(a.size) || 0,
        note: a.note || '',
        source: a.source || 'static',
        deleted: Boolean(a.deleted),
        messageId: msg.messageId || '',
        timestamp,
      };
      const prev = byKey.get(key);
      if (prev) {
        byKey.set(key, { ...latest, timestamp: latest.timestamp ?? prev.timestamp, count: prev.count + 1, _seq: ++seq });
      } else {
        byKey.set(key, { ...latest, count: 1, _seq: ++seq });
      }
    }
  }

  return Array.from(byKey.values())
    .map(({ _seq, ...entry }) => entry)
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
}

// ==================== 缓存与对外查询 ====================

function cacheKey() {
  const msgs = Array.isArray(state.messageHistory) ? state.messageHistory : [];
  const last = msgs[msgs.length - 1];
  return `${state.activeSessionId || ''}|${msgs.length}|${last?.messageId || ''}|${Array.isArray(last?.executionLog) ? last.executionLog.length : 0}`;
}

/** 当前会话的产物列表（带缓存；force=true 强制重算） */
export function getSessionArtifacts({ force = false } = {}) {
  const key = cacheKey();
  if (!force && cache.key === key) return cache.entries;
  cache = {
    key,
    sessionId: state.activeSessionId || '',
    validated: false,
    entries: collectSessionArtifacts(Array.isArray(state.messageHistory) ? state.messageHistory : []),
  };
  return cache.entries;
}

export function getSessionArtifactsCount() {
  return getSessionArtifacts().filter(e => !isHiddenArtifact(e)).length;
}

/** 日志里已删除（deleted）或异步校验发现文件已不存在（missing）的统一视为不可用 */
function isHiddenArtifact(entry) {
  return Boolean(entry && (entry.deleted || entry.missing));
}

/** 把聚合结果写到入口按钮的计数徽标与 tooltip（标题栏按钮） */
function updateBadgeDom(entries) {
  const badgeEl = document.getElementById('chatSessionBarFilesBadge');
  const btnEl = document.getElementById('chatSessionBarFiles');
  const list = Array.isArray(entries) ? entries : [];
  const count = list.filter(e => !isHiddenArtifact(e)).length;
  if (badgeEl) {
    badgeEl.textContent = count > 99 ? '99+' : String(count);
    badgeEl.style.display = count > 0 ? '' : 'none';
  }
  if (btnEl) {
    const title = count > 0 ? t('sessionArtifacts.entryTitleCount', { count }) : t('sessionArtifacts.entryTitle');
    btnEl.title = title;
    btnEl.setAttribute('aria-label', title);
  }
  // 通知标签悬停浮层同步同一份已校验计数
  if (typeof document !== 'undefined') {
    document.dispatchEvent(new CustomEvent('session-artifacts-badge-updated', {
      detail: { sessionId: state.activeSessionId || '', count },
    }));
  }
}

/** 当前会话已校验的有效产物数量；尚未校验时返回 null（用于悬停浮层保持一致，不暴露未校验数字） */
export function getActiveSessionArtifactsCount() {
  const key = cacheKey();
  if (cache.key !== key || !cache.validated || cache.sessionId !== (state.activeSessionId || '')) return null;
  return cache.entries.filter(e => !isHiddenArtifact(e)).length;
}

/**
 * 查询任意会话的有效产物数量（标签悬停浮层用）：
 * 当前会话直接复用已校验缓存；非当前会话按需读取完整会话记录聚合（带缓存）。
 */
export async function fetchSessionArtifactsCount(sessionId, cacheStamp = '') {
  if (!sessionId) return null;
  if (sessionId === (state.activeSessionId || '')) return getActiveSessionArtifactsCount();
  const cached = inactiveCountCache.get(sessionId);
  if (cached && cached.stamp === cacheStamp) return cached.count;
  try {
    const record = await getSession(sessionId);
    if (!record) return null;
    const entries = collectSessionArtifacts(Array.isArray(record.messageHistory) ? record.messageHistory : []);
    const count = entries.filter(e => !isHiddenArtifact(e)).length;
    inactiveCountCache.set(sessionId, { stamp: cacheStamp, count });
    return count;
  } catch {
    return null;
  }
}

/**
 * 同步入口按钮徽标（标题栏渲染 / 会话切换时调用）。
 * 不在渲染路径里同步聚合长会话的全部执行日志，缓存失效时改为防抖后重算，
 * 避免标签栏高频刷新被产物提取阻塞；期间先沿用旧计数。
 */
export function syncSessionFilesBadge() {
  const key = cacheKey();
  if (cache.key !== key || !cache.validated) {
    // 切到别的会话时先清掉上一个会话的旧计数；同会话缓存未校验（重算/校验进行中）时保留旧值，
    // 校验完成后由刷新流程写入准确计数，绝不展示未校验的数字
    const activeSessionId = state.activeSessionId || '';
    if (cache.key !== key && cache.sessionId !== activeSessionId) updateBadgeDom([]);
    scheduleRefresh();
    return;
  }
  updateBadgeDom(cache.entries);
}

// ==================== 抽屉 DOM ====================

function ensureDrawer() {
  if (drawerEl || typeof document === 'undefined') return drawerEl;
  drawerEl = document.createElement('aside');
  drawerEl.className = 'session-artifacts-drawer';
  drawerEl.id = 'sessionArtifactsDrawer';
  drawerEl.setAttribute('aria-hidden', 'true');
  drawerEl.setAttribute('inert', '');
  drawerEl.innerHTML = `
    <div class="session-artifacts-header">
      <span class="session-artifacts-title-icon">${ICON_ARTIFACTS}</span>
      <span class="session-artifacts-title"></span>
      <span class="session-artifacts-count"></span>
      <span class="session-artifacts-sort-wrap">
        <button class="session-artifacts-icon-btn session-artifacts-sort-btn" type="button" title="${t('sessionArtifacts.sort')}" aria-label="${t('sessionArtifacts.sort')}" aria-haspopup="true" aria-expanded="false">${ICON_SORT}</button>
        <div class="session-artifacts-sort-menu" role="menu">
          ${SORT_MODES.map(mode => `<button class="session-artifacts-sort-item" type="button" role="menuitemradio" aria-checked="false" data-sort="${mode}">${t(`sessionArtifacts.${SORT_LABEL_KEYS[mode]}`)}</button>`).join('')}
        </div>
      </span>
      <button class="session-artifacts-icon-btn session-artifacts-refresh" type="button" title="${t('sessionArtifacts.refresh')}" aria-label="${t('sessionArtifacts.refresh')}">${ICON_REFRESH}</button>
      <button class="session-artifacts-icon-btn session-artifacts-close" type="button" title="${t('sessionArtifacts.close')}" aria-label="${t('sessionArtifacts.close')}">${ICON_CLOSE}</button>
    </div>
    <div class="session-artifacts-filter">
      <span class="session-artifacts-filter-icon">${ICON_SEARCH}</span>
      <input class="session-artifacts-filter-input" type="text" placeholder="${t('sessionArtifacts.filterPlaceholder')}" aria-label="${t('sessionArtifacts.filterPlaceholder')}" autocomplete="off" />
      <button class="session-artifacts-filter-clear" type="button" title="${t('sessionArtifacts.clearFilter')}" aria-label="${t('sessionArtifacts.clearFilter')}" style="visibility:hidden">${ICON_CLEAR}</button>
      <button class="session-artifacts-deleted-toggle" type="button" aria-pressed="false"></button>
    </div>
    <div class="session-artifacts-list"></div>
  `;
  titleEl = drawerEl.querySelector('.session-artifacts-title');
  countEl = drawerEl.querySelector('.session-artifacts-count');
  filterInputEl = drawerEl.querySelector('.session-artifacts-filter-input');
  filterClearEl = drawerEl.querySelector('.session-artifacts-filter-clear');
  deletedToggleEl = drawerEl.querySelector('.session-artifacts-deleted-toggle');
  sortWrapEl = drawerEl.querySelector('.session-artifacts-sort-wrap');
  sortBtnEl = drawerEl.querySelector('.session-artifacts-sort-btn');
  sortMenuEl = drawerEl.querySelector('.session-artifacts-sort-menu');
  listEl = drawerEl.querySelector('.session-artifacts-list');
  loadFilterHistory();
  loadSortMode();
  syncSortUi();

  drawerEl.querySelector('.session-artifacts-close').addEventListener('click', () => closeSessionArtifactsPanel());
  const refreshBtn = drawerEl.querySelector('.session-artifacts-refresh');
  refreshBtnEl = refreshBtn;
  // 全屏按钮复用侧栏浮层的统一实现：同图标、同文案、同 .panel-fullscreen 全屏样式
  const fsBtn = createFullscreenButton('session-artifacts-icon-btn');
  refreshBtn.before(fsBtn);
  syncFullscreenBtn = bindFullscreenButton(fsBtn, drawerEl, {
    headerEl: drawerEl.querySelector('.session-artifacts-header'),
    onToggle: (on) => {
      if (on) {
        // 已拖拽脱离锚点的抽屉保留内联几何，全屏由 .panel-fullscreen 的 !important 规则接管
        if (!drawerEl.classList.contains('panel-detached')) clearDrawerInlinePosition();
        // 全屏会盖住工作目录面板，不能停在较低让位层级
        drawerEl.classList.remove('under-workspace');
        if (workspacePanelObserver) {
          workspacePanelObserver.disconnect();
          workspacePanelObserver = null;
        }
      } else if (isOpen) {
        if (drawerEl.classList.contains('panel-detached')) clampPanelToViewport(drawerEl, { immediate: true });
        else positionDrawer();
        syncDrawerUnderWorkspace();
      }
    },
  });

  // 支持标题栏拖拽移动 + 右下角拖拽缩放（挂载在 body 根层，基础层级对齐抽屉自身 z-index）
  enablePanelFloat(drawerEl, {
    header: drawerEl.querySelector('.session-artifacts-header'),
    minWidth: 240,
    minHeight: 180,
    zIndexBase: 10004,
  });
  refreshBtn.addEventListener('click', () => {
    void refreshPanel({ force: true, validate: true });
  });
  sortBtnEl.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleSortMenu();
  });
  sortMenuEl.addEventListener('click', (e) => {
    const item = e.target.closest('.session-artifacts-sort-item');
    if (!item) return;
    e.stopPropagation();
    setSortMode(item.dataset.sort);
  });
  filterInputEl.addEventListener('input', () => {
    filterHistoryIndex = -1;
    updateFilterClearVisibility();
    scheduleFilterRender();
  });
  filterInputEl.addEventListener('keydown', onFilterInputKeydown);
  filterClearEl.addEventListener('click', () => {
    cancelFilterRender();
    filterInputEl.value = '';
    filterHistoryIndex = -1;
    updateFilterClearVisibility();
    renderRows();
    filterInputEl.focus();
  });
  deletedToggleEl.addEventListener('click', () => {
    showDeleted = !showDeleted;
    deletedToggleEl.classList.toggle('active', showDeleted);
    deletedToggleEl.setAttribute('aria-pressed', showDeleted ? 'true' : 'false');
    renderRows();
  });

  document.body.appendChild(drawerEl);
  return drawerEl;
}

/** 贴在对话区右侧，跟随侧栏开合 / 面板宽度变化；全屏时由 .panel-fullscreen 的 inset 铺满 */
function positionDrawer() {
  if (!drawerEl || isPanelFullscreen(drawerEl)) return;
  // 已拖拽/缩放到自由位置：保留用户几何，不再被对话区尺寸变化拽回默认锚点
  if (drawerEl.classList.contains('panel-detached')) return;
  const chat = document.getElementById('chatContainer');
  if (!chat) return;
  const rect = chat.getBoundingClientRect();
  const width = Math.min(320, Math.max(240, rect.width - 16));
  drawerEl.style.top = `${Math.round(rect.top)}px`;
  drawerEl.style.height = `${Math.round(rect.height)}px`;
  drawerEl.style.right = `${Math.round(Math.max(0, window.innerWidth - rect.right))}px`;
  drawerEl.style.width = `${Math.round(width)}px`;
}

function clearDrawerInlinePosition() {
  if (!drawerEl) return;
  drawerEl.style.top = '';
  drawerEl.style.right = '';
  drawerEl.style.height = '';
  drawerEl.style.width = '';
}

/** 以程序方式退出全屏（Esc / 预览定位 / 关闭抽屉前）：同步按钮态并恢复常规定位 */
function exitDrawerFullscreen() {
  if (!drawerEl || !isPanelFullscreen(drawerEl)) return;
  exitPanelFullscreen(drawerEl);
  syncFullscreenBtn();
  if (isOpen) {
    if (drawerEl.classList.contains('panel-detached')) clampPanelToViewport(drawerEl, { immediate: true });
    else positionDrawer();
    syncDrawerUnderWorkspace();
  }
}

/**
 * 工作目录面板以浮窗展开且无法嵌入（宽度不足）时会盖在抽屉上方：
 * 临时把抽屉降到工作目录浮窗之下，工作目录面板关闭后自动恢复层级，
 * 抽屉始终保持打开，无需重新打开。
 */
function syncDrawerUnderWorkspace() {
  if (!drawerEl) return;
  const panel = document.getElementById('workspacePanel');
  const container = document.getElementById('workspacePanelContainer');
  const floatingExpanded = Boolean(
    panel && panel.classList.contains('expanded')
    && container && !container.classList.contains('embedded')
  );
  drawerEl.classList.toggle('under-workspace', floatingExpanded);
  if (floatingExpanded) {
    if (!workspacePanelObserver && typeof MutationObserver !== 'undefined') {
      workspacePanelObserver = new MutationObserver(() => syncDrawerUnderWorkspace());
      workspacePanelObserver.observe(panel, { attributes: true, attributeFilter: ['class'] });
      if (container) workspacePanelObserver.observe(container, { attributes: true, attributeFilter: ['class'] });
    }
  } else if (workspacePanelObserver) {
    workspacePanelObserver.disconnect();
    workspacePanelObserver = null;
  }
}

/**
 * 抽屉触发预览/定位：不关闭抽屉；退出全屏态后按用户当前/偏好的工作目录模式打开
 * （偏好嵌入才用嵌入分栏，偏好浮窗保持浮窗；浮窗盖住时抽屉临时让位，关闭浮窗后继续可见）
 */
async function runWorkspaceAction(action) {
  exitDrawerFullscreen();
  prepareWorkspacePanelForArtifacts();
  try {
    const task = action();
    // 工作目录面板的 expanded 类在 action 同步阶段即加上：立刻同步层级，避免加载期间被抽屉盖住
    syncDrawerUnderWorkspace();
    await task;
  } finally {
    syncDrawerUnderWorkspace();
  }
}

function bindResizeObserver() {
  if (resizeObserver || typeof ResizeObserver === 'undefined') return;
  const chat = document.getElementById('chatContainer');
  if (!chat) return;
  resizeObserver = new ResizeObserver(positionDrawer);
  resizeObserver.observe(chat);
}

// ==================== 渲染 ====================

function getDirLabel(p) {
  const norm = normalizeArtifactKey(p);
  const idx = norm.lastIndexOf('/');
  if (idx < 0) return '';
  if (idx === 0) return '/';
  return norm.slice(0, idx);
}

function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate();
  return sameDay
    ? `${pad(d.getHours())}:${pad(d.getMinutes())}`
    : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function createActionButton(className, title, svg, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `session-artifact-action-btn ${className}`;
  btn.title = title;
  btn.setAttribute('aria-label', title);
  btn.innerHTML = svg;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick(e, btn);
  });
  return btn;
}

function buildRow(entry) {
  const hidden = isHiddenArtifact(entry);
  const row = document.createElement('div');
  row.className = 'session-artifact-row';
  if (hidden) row.classList.add('is-deleted');
  row.dataset.path = entry.path;

  const iconEl = document.createElement('span');
  iconEl.className = 'session-artifact-icon';
  iconEl.textContent = getFileIcon(entry.fileName, entry.type);
  row.appendChild(iconEl);

  const main = document.createElement('div');
  main.className = 'session-artifact-main';

  const nameLine = document.createElement('div');
  nameLine.className = 'session-artifact-name-line';
  const nameEl = document.createElement('span');
  nameEl.className = 'session-artifact-name';
  nameEl.textContent = entry.fileName;
  nameEl.title = entry.path;
  nameLine.appendChild(nameEl);
  if (entry.count > 1) {
    const timesEl = document.createElement('span');
    timesEl.className = 'session-artifact-times';
    timesEl.textContent = `×${entry.count}`;
    timesEl.title = t('sessionArtifacts.operationCount', { count: entry.count });
    nameLine.appendChild(timesEl);
  }
  main.appendChild(nameLine);

  const meta = document.createElement('div');
  meta.className = 'session-artifact-meta';
  const dir = getDirLabel(entry.path);
  if (dir) {
    const dirEl = document.createElement('span');
    dirEl.className = 'session-artifact-dir';
    dirEl.textContent = dir;
    dirEl.title = dir;
    meta.appendChild(dirEl);
  }
  const actionEl = document.createElement('span');
  actionEl.className = 'session-artifact-action-label';
  actionEl.textContent = t(`artifacts.${entry.action}`);
  meta.appendChild(actionEl);
  const time = formatTime(entry.timestamp);
  if (time) {
    const timeEl = document.createElement('span');
    timeEl.className = 'session-artifact-time';
    timeEl.textContent = time;
    meta.appendChild(timeEl);
  }
  if (hidden) {
    const delEl = document.createElement('span');
    delEl.className = 'session-artifact-deleted-tag';
    delEl.textContent = t('sessionArtifacts.deletedTag');
    meta.appendChild(delEl);
  }
  main.appendChild(meta);

  const previewable = !hidden && supportsPreview(entry.fileName);
  if (previewable) {
    main.classList.add('is-previewable');
    main.addEventListener('click', () => {
      void runWorkspaceAction(() => previewArtifact(entry));
    });
  }
  row.appendChild(main);

  const actions = document.createElement('div');
  actions.className = 'session-artifact-actions';
  if (previewable) {
    actions.appendChild(createActionButton('preview-btn', t('sessionArtifacts.preview'), ICON_PREVIEW, () => {
      void runWorkspaceAction(() => previewArtifact(entry));
    }));
  }
  if (!hidden) {
    actions.appendChild(createActionButton('download-btn', t('sessionArtifacts.download'), ICON_DOWNLOAD, () => {
      void downloadArtifact(entry);
    }));
    actions.appendChild(createActionButton('locate-btn', t('sessionArtifacts.locate'), ICON_LOCATE, () => {
      void runWorkspaceAction(() => locateArtifact(entry));
    }));
  }
  actions.appendChild(createActionButton('copy-btn', t('sessionArtifacts.copy'), ICON_COPY, (e, btn) => {
    void copyArtifact(entry, { copyPath: e.ctrlKey || e.metaKey, btn });
  }));
  if (entry.messageId) {
    actions.appendChild(createActionButton('jump-btn', t('sessionArtifacts.jumpSource'), ICON_JUMP, () => {
      const ok = focusMessageInView(entry.messageId);
      if (!ok) showToast(t('sessionArtifacts.sourceNotFound'), 'error');
    }));
  }
  row.appendChild(actions);

  return row;
}

function renderEmptyState(text, hint = '') {
  if (!listEl) return;
  const wrap = document.createElement('div');
  wrap.className = 'session-artifacts-empty';
  const icon = document.createElement('div');
  icon.className = 'session-artifacts-empty-icon';
  icon.innerHTML = ICON_ARTIFACTS;
  wrap.appendChild(icon);
  const textEl = document.createElement('div');
  textEl.className = 'session-artifacts-empty-text';
  textEl.textContent = text;
  wrap.appendChild(textEl);
  if (hint) {
    const hintEl = document.createElement('div');
    hintEl.className = 'session-artifacts-empty-hint';
    hintEl.textContent = hint;
    wrap.appendChild(hintEl);
  }
  listEl.appendChild(wrap);
}

function loadFilterHistory() {
  if (filterHistoryLoaded) return;
  filterHistoryLoaded = true;
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.get([FILTER_HISTORY_KEY], (result) => {
        if (Array.isArray(result?.[FILTER_HISTORY_KEY])) filterHistory = result[FILTER_HISTORY_KEY];
      });
    }
  } catch {
    // 非扩展上下文，忽略
  }
}

function addToFilterHistory(text) {
  if (!filterInputEl) return;
  const trimmed = String(text || '').trim();
  if (!trimmed) return;
  const idx = filterHistory.indexOf(trimmed);
  if (idx !== -1) filterHistory.splice(idx, 1);
  filterHistory.push(trimmed);
  if (filterHistory.length > FILTER_HISTORY_MAX) filterHistory.shift();
  filterHistoryIndex = -1;
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.set({ [FILTER_HISTORY_KEY]: filterHistory });
    }
  } catch {
    // 非扩展上下文，忽略
  }
}

function cancelFilterRender() {
  if (filterRenderTimer) {
    clearTimeout(filterRenderTimer);
    filterRenderTimer = null;
  }
}

function scheduleFilterRender() {
  cancelFilterRender();
  filterRenderTimer = setTimeout(() => {
    filterRenderTimer = null;
    renderRows();
  }, FILTER_RENDER_DEBOUNCE_MS);
}

function updateFilterClearVisibility() {
  if (filterClearEl) filterClearEl.style.visibility = filterInputEl && filterInputEl.value ? 'visible' : 'hidden';
}

function loadSortMode() {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.get([SORT_STORAGE_KEY], (result) => {
        const mode = result?.[SORT_STORAGE_KEY];
        if (SORT_MODES.includes(mode)) {
          sortMode = mode;
          syncSortUi();
          if (isOpen) renderRows();
        }
      });
    }
  } catch {
    // 非扩展上下文，忽略
  }
}

function saveSortMode() {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.set({ [SORT_STORAGE_KEY]: sortMode });
    }
  } catch {
    // 非扩展上下文，忽略
  }
}

function syncSortUi() {
  if (sortBtnEl) {
    const title = t('sessionArtifacts.sortTitle', { mode: t(`sessionArtifacts.${SORT_LABEL_KEYS[sortMode]}`) });
    sortBtnEl.title = title;
    sortBtnEl.setAttribute('aria-label', title);
  }
  if (sortMenuEl) {
    sortMenuEl.querySelectorAll('.session-artifacts-sort-item').forEach((item) => {
      const active = item.dataset.sort === sortMode;
      item.classList.toggle('active', active);
      item.setAttribute('aria-checked', active ? 'true' : 'false');
    });
  }
}

function closeSortMenu() {
  if (sortMenuEl) sortMenuEl.classList.remove('open');
  if (sortBtnEl) {
    sortBtnEl.classList.remove('active');
    sortBtnEl.setAttribute('aria-expanded', 'false');
  }
}

function toggleSortMenu() {
  if (!sortMenuEl) return;
  const open = !sortMenuEl.classList.contains('open');
  if (open) {
    sortMenuEl.classList.add('open');
    sortBtnEl?.classList.add('active');
    sortBtnEl?.setAttribute('aria-expanded', 'true');
  } else {
    closeSortMenu();
  }
}

function setSortMode(mode) {
  if (!SORT_MODES.includes(mode)) return;
  sortMode = mode;
  saveSortMode();
  syncSortUi();
  closeSortMenu();
  renderRows();
}

function onFilterInputKeydown(e) {
  if (e.isComposing) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    e.stopPropagation();
    addToFilterHistory(filterInputEl.value);
    return;
  }
  const res = resolveHistoryNav({
    key: e.key,
    value: filterInputEl.value,
    caret: filterInputEl.value.length,
    history: filterHistory,
    index: filterHistoryIndex,
  });
  if (!res.handled) return;
  e.preventDefault();
  e.stopPropagation();
  filterHistoryIndex = res.index;
  filterInputEl.value = res.value || '';
  filterInputEl.selectionStart = filterInputEl.selectionEnd = filterInputEl.value.length;
  updateFilterClearVisibility();
  cancelFilterRender();
  renderRows();
}

function renderLoadingState() {
  if (!listEl) return;
  listEl.innerHTML = '';
  if (countEl) countEl.textContent = '';
  if (deletedToggleEl) deletedToggleEl.style.display = 'none';
  renderEmptyState(t('sessionArtifacts.loading'));
}

function renderRows() {
  if (!listEl) return;
  const entries = Array.isArray(currentEntries) ? currentEntries : [];
  const active = entries.filter(e => !isHiddenArtifact(e));
  const deleted = entries.filter(e => isHiddenArtifact(e));

  if (titleEl) titleEl.textContent = t('sessionArtifacts.title');
  if (countEl) countEl.textContent = `(${active.length})`;
  // 校验前的刷新保留上一份已校验列表；首次打开/切会话时列表区显示加载态，计数暂空
  if (countEl && active.length === 0 && currentEntries.length === 0) countEl.textContent = '';
  if (deletedToggleEl) {
    if (deleted.length > 0) {
      deletedToggleEl.style.display = '';
      deletedToggleEl.textContent = t('sessionArtifacts.deletedToggle', { count: deleted.length });
      deletedToggleEl.classList.toggle('active', showDeleted);
      deletedToggleEl.setAttribute('aria-pressed', showDeleted ? 'true' : 'false');
    } else {
      deletedToggleEl.style.display = 'none';
      showDeleted = false;
    }
  }

  listEl.innerHTML = '';
  if (active.length === 0 && deleted.length === 0) {
    renderEmptyState(t('sessionArtifacts.empty'), t('sessionArtifacts.emptyHint'));
    return;
  }

  const query = (filterInputEl?.value || '').trim().toLowerCase();
  let visible = showDeleted ? entries : active;
  if (query) {
    visible = visible.filter((e) => {
      const text = `${e.fileName || ''}\n${e.path || ''}`.toLowerCase();
      return text.includes(query);
    });
  }
  visible = [...visible].sort((a, b) => {
    const aHidden = isHiddenArtifact(a);
    const bHidden = isHiddenArtifact(b);
    if (aHidden !== bHidden) return aHidden ? 1 : -1;
    switch (sortMode) {
      case 'updatedAsc':
        return (a.timestamp || 0) - (b.timestamp || 0);
      case 'nameAsc':
        return String(a.fileName || '').localeCompare(String(b.fileName || ''), undefined, { numeric: true, sensitivity: 'base' });
      case 'nameDesc':
        return String(b.fileName || '').localeCompare(String(a.fileName || ''), undefined, { numeric: true, sensitivity: 'base' });
      case 'countDesc':
        return (b.count || 0) - (a.count || 0) || (b.timestamp || 0) - (a.timestamp || 0);
      case 'updatedDesc':
      default:
        return (b.timestamp || 0) - (a.timestamp || 0);
    }
  });
  if (visible.length === 0) {
    renderEmptyState(t('sessionArtifacts.noMatch'));
    return;
  }
  for (const entry of visible) {
    listEl.appendChild(buildRow(entry));
  }
}

/**
 * 异步校验文件真实存在性（不存在的标记 missing，归入「已删除」）。
 * 日志层已删除（deleted）的不再校验；其余（含上次校验 missing 的）每次都重新校验，
 * 文件被恢复后可以自动恢复为可用状态，而不是永久停留在「已删除」。
 * @returns {Promise<{applied: boolean, changed: boolean}>} applied=false 表示等待期间缓存已切到别的会话/数据，结果作废
 */
async function validateEntries(entries, key) {
  const out = { applied: true, changed: false };
  const probe = entries.filter(e => !e.deleted).map(e => ({ ...e }));
  if (probe.length === 0) {
    if (cache.key === key) cache.validated = true;
    return out;
  }
  try {
    await filterInvalidArtifacts(probe);
  } catch {
    // 校验失败（如 Agent 离线）降级保留当前列表；仍标记已完成，避免后续重复校验
    if (cache.key === key) cache.validated = true;
    return out;
  }
  if (cache.key !== key) {
    out.applied = false;
    return out;
  }
  const validPaths = new Set(probe.map(e => e.path));
  for (const entry of entries) {
    if (entry.deleted) continue;
    const missing = !validPaths.has(entry.path);
    if (Boolean(entry.missing) !== missing) {
      entry.missing = missing;
      out.changed = true;
    }
  }
  cache.validated = true;
  return out;
}

function setRefreshing(on) {
  if (drawerEl) drawerEl.classList.toggle('is-refreshing', Boolean(on));
  if (refreshBtnEl) {
    refreshBtnEl.disabled = Boolean(on);
    refreshBtnEl.setAttribute('aria-busy', on ? 'true' : 'false');
  }
}

function clearRefreshSpinner() {
  refreshSpinnerUntil = 0;
  if (refreshSpinnerTimer) {
    clearTimeout(refreshSpinnerTimer);
    refreshSpinnerTimer = null;
  }
  setRefreshing(false);
}

/** 旋转反馈与渲染令牌解耦：等在途刷新全部收尾且满足最短展示时长后再收起 */
function scheduleRefreshSpinnerClear() {
  if (!refreshSpinnerUntil) return;
  if (refreshSpinnerTimer) clearTimeout(refreshSpinnerTimer);
  const wait = Math.max(0, refreshSpinnerUntil - Date.now());
  refreshSpinnerTimer = setTimeout(() => {
    refreshSpinnerTimer = null;
    if (refreshInFlight > 0) return;
    refreshSpinnerUntil = 0;
    setRefreshing(false);
  }, wait);
}

/**
 * 刷新面板：先用缓存/最新聚合立即渲染，再异步校验文件真实存在性（不存在的降级为已删除行）。
 * 徽标等存在性校验完成后再更新，避免未校验时把不存在的文件也计入导致计数先大后小跳变
 */
async function refreshPanel({ force = false, validate = true } = {}) {
  const token = ++renderToken;
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
  refreshInFlight++;
  if (force) {
    refreshSpinnerUntil = Date.now() + REFRESH_FEEDBACK_MS;
    setRefreshing(true);
  }
  try {
    let entries = [];
    try {
      entries = getSessionArtifacts({ force });
    } catch (err) {
      logger.warn('[SessionArtifacts] collect failed:', err?.message || err);
      showToast(t('sessionArtifacts.loadFailed'), 'error');
      return;
    }
    const key = cache.key;
    const needsValidation = validate && entries.length > 0 && !cache.validated;
    if (!needsValidation) {
      if (cache.key === key) cache.validated = true;
      currentEntries = entries;
      renderedKey = key;
      renderRows();
      updateBadgeDom(entries);
      return;
    }
    // 存在未校验的新聚合结果：先等待校验完成再一次性渲染列表与计数。
    // 同会话刷新（如点刷新按钮）保留当前已校验列表，避免先变大后变小的跳动；
    // 首次打开/切换会话没有可保留内容时先显示加载态。
    if (renderedKey !== key) {
      currentEntries = [];
      renderedKey = '';
      renderLoadingState();
    }
    const { applied } = await validateEntries(entries, key);
    if (!applied || token !== renderToken || !isOpen) return;
    currentEntries = entries;
    renderedKey = key;
    renderRows();
    updateBadgeDom(entries);
  } finally {
    refreshInFlight--;
    if (refreshSpinnerUntil) scheduleRefreshSpinnerClear();
  }
}

// ==================== 打开 / 关闭 ====================

function syncEntryButtonState() {
  const btn = document.getElementById('chatSessionBarFiles');
  if (btn) btn.classList.toggle('active', isOpen);
}

export function openSessionArtifactsPanel() {
  if (!ensureDrawer()) return;
  // 抽屉与查找条都停在对话区右上角，打开抽屉时先收起查找条避免互相遮挡
  closeSessionFind();
  bindResizeObserver();
  isOpen = true;
  showDeleted = false;
  if (isPanelFullscreen(drawerEl)) {
    exitPanelFullscreen(drawerEl);
    syncFullscreenBtn();
  }
  drawerEl.classList.add('show');
  drawerEl.setAttribute('aria-hidden', 'false');
  drawerEl.removeAttribute('inert');
  syncEntryButtonState();
  positionDrawer();
  syncDrawerUnderWorkspace();
  cancelFilterRender();
  filterInputEl.value = '';
  filterHistoryIndex = -1;
  updateFilterClearVisibility();
  filterInputEl.focus();
  void refreshPanel({ force: false, validate: true });
}

export function closeSessionArtifactsPanel() {
  if (!drawerEl) return;
  if (isOpen && filterInputEl) addToFilterHistory(filterInputEl.value);
  isOpen = false;
  renderToken++;
  cancelFilterRender();
  closeSortMenu();
  clearRefreshSpinner();
  if (isPanelFullscreen(drawerEl)) {
    exitPanelFullscreen(drawerEl);
    syncFullscreenBtn();
  }
  // 关闭前先把焦点移出抽屉：否则给仍含焦点元素的容器设 aria-hidden 会被浏览器拦截并报错
  if (drawerEl.contains(document.activeElement)) {
    const entryBtn = document.getElementById('chatSessionBarFiles');
    if (entryBtn && entryBtn.getClientRects().length > 0) entryBtn.focus();
    else if (typeof document.activeElement?.blur === 'function') document.activeElement.blur();
  }
  drawerEl.classList.remove('show', 'under-workspace');
  drawerEl.setAttribute('aria-hidden', 'true');
  drawerEl.setAttribute('inert', '');
  syncEntryButtonState();
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
  if (workspacePanelObserver) {
    workspacePanelObserver.disconnect();
    workspacePanelObserver = null;
  }
}

export function isSessionArtifactsPanelOpen() {
  return isOpen;
}

// ==================== 事件与初始化 ====================

/** 生成中/结束后刷新徽标；缓存失效时在防抖回调里重算，面板开着时一并重绘 */
function scheduleRefresh() {
  if (refreshTimer) return;
  refreshTimer = setTimeout(async () => {
    refreshTimer = null;
    if (isOpen) {
      void refreshPanel({ force: false, validate: true });
      return;
    }
    let entries = [];
    try {
      entries = getSessionArtifacts();
    } catch {
      return;
    }
    const key = cache.key;
    if (cache.validated) {
      // 校验还没完成时重复触发的刷新不再重复请求，直接使用已校验结果
      if (cache.key === key) updateBadgeDom(entries);
      return;
    }
    if (entries.length > 0) {
      const { applied } = await validateEntries(entries, key);
      if (!applied || cache.key !== key) return;
      // 校验期间面板被打开或又切了会话：交给对应刷新路径，避免用旧快照覆盖
      if (isOpen) return;
    } else if (cache.key === key) {
      cache.validated = true;
    }
    updateBadgeDom(entries);
  }, REFRESH_DEBOUNCE_MS);
}

export function initSessionArtifactsPanel() {
  if (inited || typeof document === 'undefined') return;
  inited = true;
  ensureDrawer();

  document.addEventListener('session-switched', () => {
    syncSessionFilesBadge();
    if (isOpen) {
      showDeleted = false;
      cancelFilterRender();
      if (filterInputEl) filterInputEl.value = '';
      filterHistoryIndex = -1;
      updateFilterClearVisibility();
      void refreshPanel({ force: false, validate: true });
    }
  });
  document.addEventListener('generation-ended', scheduleRefresh);
  document.addEventListener('generating-state-changed', scheduleRefresh);
  document.addEventListener('session-archived', scheduleRefresh);
  document.addEventListener('session-deleted', (e) => {
    const id = e?.detail?.sessionId || e?.detail?.id;
    if (id) inactiveCountCache.delete(id);
    else inactiveCountCache.clear();
    scheduleRefresh();
  });
  // 查找条打开时让位（与 openSessionArtifactsPanel 里收起查找条对称）
  document.addEventListener('session-find-opened', () => {
    if (isOpen) closeSessionArtifactsPanel();
  });

  document.addEventListener('click', (e) => {
    if (sortWrapEl && !sortWrapEl.contains(e.target)) closeSortMenu();
  });

  document.addEventListener('keydown', (e) => {
    // 尊重更高优先级快捷键（如录音中 Esc 取消录音）已消费的 Esc
    if (e.key === 'Escape' && isOpen && !e.defaultPrevented) {
      if (sortMenuEl && sortMenuEl.classList.contains('open')) {
        e.preventDefault();
        closeSortMenu();
        return;
      }
      e.preventDefault();
      // 全屏态下 Esc 先退出全屏，保留抽屉；普通态下再关闭抽屉
      if (drawerEl && isPanelFullscreen(drawerEl)) exitDrawerFullscreen();
      else closeSessionArtifactsPanel();
    }
  });
  window.addEventListener('resize', () => {
    if (isOpen) positionDrawer();
  });
}
