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
import { showToast, focusMessageInView } from './utils.js';
import { closeSessionFind } from './session-find.js';
import logger from '../shared/logger.js';

registerTranslations('zh', {
  sessionArtifacts: {
    title: '会话文件产物',
    entryTitle: '会话文件产物',
    entryTitleCount: '会话文件产物 ({count})',
    filterPlaceholder: '筛选文件名...',
    refresh: '刷新',
    close: '关闭',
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
    refresh: 'Refresh',
    close: 'Close',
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

const ICON_FOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
const ICON_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
const ICON_REFRESH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>';
const ICON_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
const ICON_PREVIEW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const ICON_DOWNLOAD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
const ICON_LOCATE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
const ICON_COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const ICON_JUMP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>';

/** 流式/生成状态事件触发的徽标刷新去抖 */
const REFRESH_DEBOUNCE_MS = 250;

let drawerEl = null;
let titleEl = null;
let countEl = null;
let filterInputEl = null;
let deletedToggleEl = null;
let listEl = null;
let resizeObserver = null;
let workspacePanelObserver = null;
let syncFullscreenBtn = () => {};
let isOpen = false;
let showDeleted = false;
let currentEntries = [];
let renderToken = 0;
let refreshTimer = null;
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
      <span class="session-artifacts-title-icon">${ICON_FOLDER}</span>
      <span class="session-artifacts-title"></span>
      <span class="session-artifacts-count"></span>
      <button class="session-artifacts-icon-btn session-artifacts-refresh" type="button" title="${t('sessionArtifacts.refresh')}" aria-label="${t('sessionArtifacts.refresh')}">${ICON_REFRESH}</button>
      <button class="session-artifacts-icon-btn session-artifacts-close" type="button" title="${t('sessionArtifacts.close')}" aria-label="${t('sessionArtifacts.close')}">${ICON_CLOSE}</button>
    </div>
    <div class="session-artifacts-filter">
      <span class="session-artifacts-filter-icon">${ICON_SEARCH}</span>
      <input class="session-artifacts-filter-input" type="text" placeholder="${t('sessionArtifacts.filterPlaceholder')}" aria-label="${t('sessionArtifacts.filterPlaceholder')}" autocomplete="off" />
      <button class="session-artifacts-deleted-toggle" type="button" aria-pressed="false"></button>
    </div>
    <div class="session-artifacts-list"></div>
  `;
  titleEl = drawerEl.querySelector('.session-artifacts-title');
  countEl = drawerEl.querySelector('.session-artifacts-count');
  filterInputEl = drawerEl.querySelector('.session-artifacts-filter-input');
  deletedToggleEl = drawerEl.querySelector('.session-artifacts-deleted-toggle');
  listEl = drawerEl.querySelector('.session-artifacts-list');

  drawerEl.querySelector('.session-artifacts-close').addEventListener('click', () => closeSessionArtifactsPanel());
  const refreshBtn = drawerEl.querySelector('.session-artifacts-refresh');
  // 全屏按钮复用侧栏浮层的统一实现：同图标、同文案、同 .panel-fullscreen 全屏样式
  const fsBtn = createFullscreenButton('session-artifacts-icon-btn');
  refreshBtn.before(fsBtn);
  syncFullscreenBtn = bindFullscreenButton(fsBtn, drawerEl, {
    onToggle: (on) => {
      if (on) {
        clearDrawerInlinePosition();
        // 全屏会盖住工作目录面板，不能停在较低让位层级
        drawerEl.classList.remove('under-workspace');
        if (workspacePanelObserver) {
          workspacePanelObserver.disconnect();
          workspacePanelObserver = null;
        }
      } else if (isOpen) {
        positionDrawer();
        syncDrawerUnderWorkspace();
      }
    },
  });
  refreshBtn.addEventListener('click', () => {
    void refreshPanel({ force: true, validate: true });
  });
  filterInputEl.addEventListener('input', () => renderRows());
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
    positionDrawer();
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
  icon.innerHTML = ICON_FOLDER;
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

function renderRows() {
  if (!listEl) return;
  const entries = Array.isArray(currentEntries) ? currentEntries : [];
  const active = entries.filter(e => !isHiddenArtifact(e));
  const deleted = entries.filter(e => isHiddenArtifact(e));

  if (titleEl) titleEl.textContent = t('sessionArtifacts.title');
  if (countEl) countEl.textContent = `(${active.length})`;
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
    return (b.timestamp || 0) - (a.timestamp || 0);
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
  let entries = [];
  try {
    entries = getSessionArtifacts({ force });
  } catch (err) {
    logger.warn('[SessionArtifacts] collect failed:', err?.message || err);
    showToast(t('sessionArtifacts.loadFailed'), 'error');
    return;
  }
  const key = cache.key;
  currentEntries = entries;
  renderRows();

  if (!validate || entries.length === 0) {
    if (cache.key === key) cache.validated = true;
    updateBadgeDom(entries);
    return;
  }
  const { applied, changed } = await validateEntries(entries, key);
  if (!applied || token !== renderToken || !isOpen) return;
  if (changed) renderRows();
  updateBadgeDom(entries);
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
  filterInputEl.value = '';
  filterInputEl.focus();
  void refreshPanel({ force: false, validate: true });
}

export function closeSessionArtifactsPanel() {
  if (!drawerEl) return;
  isOpen = false;
  renderToken++;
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
      if (filterInputEl) filterInputEl.value = '';
      void refreshPanel({ force: false, validate: true });
    }
  });
  document.addEventListener('generation-ended', scheduleRefresh);
  document.addEventListener('generating-state-changed', scheduleRefresh);
  document.addEventListener('session-archived', scheduleRefresh);
  document.addEventListener('session-deleted', scheduleRefresh);
  // 查找条打开时让位（与 openSessionArtifactsPanel 里收起查找条对称）
  document.addEventListener('session-find-opened', () => {
    if (isOpen) closeSessionArtifactsPanel();
  });

  document.addEventListener('keydown', (e) => {
    // 尊重更高优先级快捷键（如录音中 Esc 取消录音）已消费的 Esc
    if (e.key === 'Escape' && isOpen && !e.defaultPrevented) {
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
