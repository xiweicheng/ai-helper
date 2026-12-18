// session-manager-ui.js - 会话标签栏 UI 组件
// 本模块不与 chat-manager.js 产生循环依赖，通过 DOM 事件通知上层

import state from './state.js';
import { restoreChatScroll } from './scroll-memory.js';
import { openSessionFind } from './session-find.js';
import {
  openSessionArtifactsPanel,
  closeSessionArtifactsPanel,
  isSessionArtifactsPanelOpen,
  syncSessionFilesBadge,
  getActiveSessionArtifactsCount,
  fetchSessionArtifactsCount,
} from './session-artifacts-panel.js';
import { BUILTIN_TOOLS } from './constants.js';
import { renderAgentSelector } from './agent-manager.js';
import { getAgent } from './agent-store.js';
import { renderToolsPopupList, updateCategoryBadges, updateToolsPopupTitle, updateToolsToggleState, applyRagToolIntroduction, getValidToolIdUniverse } from './tool-panel.js';
import { showToast, focusMessageInView } from './utils.js';
import { normalizeCompaction } from '../shared/context-usage.js';
import {
  createSession,
  switchToSession,
  deleteSession,
  renameSession,
  loadSessions,
  saveCurrentSession,
  reorderSessions,
  duplicateSession,
  clearSessionCompleted,
  hydrateSessionWorkdir,
  archiveSession,
  isSessionArchivable,
  loadArchivedSessions,
  restoreSession,
  deleteArchivedSession,
  trashSession,
  loadTrashedSessions,
  restoreTrashedSession,
  deleteTrashedSession,
  purgeExpiredTrash,
  TRASH_RETENTION_DAYS
} from './session-manager.js';
import { getQueuedCount, getRecent } from './queue-store.js';
import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';

registerTranslations('zh', {
  session: {
    newSession: '新会话',
    closeSession: '删除会话',
    delete: '删除',
    taskCompleted: '任务已完成',
    noMatch: '未找到匹配的会话',
    rename: '重命名',
    duplicate: '复制会话',
    confirmCloseMessageWithTitle: '确定要删除会话 "{title}" 吗？\n会话将移入回收站，保留 {days} 天，可在「收纳箱 → 回收站」中恢复。',
    confirmCloseAllMessage: '确定要删除所有 {count} 个会话吗？\n会话将移入回收站，保留 {days} 天，到期后自动清理。',
    confirmCloseAllTitle: '删除全部会话',
    forkedFrom: '已从 "{title}" 分叉',
    forkedSession: '已复制会话 "{title}"',
    operationFailed: '操作失败：{message}',
    sessionListTitle: '会话列表',
    closeGroupAll: '全部删除',
    confirmCloseGroupMessage: '确定要删除“{group}”下的 {count} 个会话吗？\n会话将移入回收站，保留 {days} 天，到期后自动清理。',
    today: '今天',
    yesterday: '昨天',
    last7Days: '近 7 天',
    earlier: '更早',
    todayFormat: '{hour}:{minute}',
    yesterdayFormat: '昨天 {hour}:{minute}',
    daysAgo: '{count} 天前',
    archive: '归档会话',
    archiveEntry: '收纳箱',
    archiveEntryTitle: '查看归档与回收站',
    archivePanelTitle: '收纳箱',
    archiveSearchPlaceholder: '搜索归档会话...',
    archiveEmpty: '暂无归档会话',
    archiveNoMatch: '未找到匹配的归档会话',
    archiveHint: '归档只是移出视野，随时可以恢复',
    storageTabArchive: '归档',
    storageTabTrash: '回收站',
    trashSearchPlaceholder: '搜索已删除会话...',
    trashEmpty: '回收站是空的',
    trashNoMatch: '未找到匹配的会话',
    trashHint: '删除的会话保留 {days} 天，到期自动清理',
    trashDeletedAt: '删除于 {time}',
    trashRemaining: '{days} 天后清理',
    trashExpiringToday: '今天到期',
    trashRestored: '已恢复会话「{title}」',
    trashDeleted: '已彻底删除会话「{title}」',
    trashClear: '清空回收站',
    confirmClearTrashTitle: '清空回收站',
    confirmClearTrashMessage: '回收站中的 {count} 个会话将被彻底删除，消息与执行记录都无法恢复。确定继续吗？',
    trashCleared: '已清空回收站',
    archiveBusyRunning: '该会话任务还在执行，完成后再归档',
    archiveBusyQueued: '该会话还有排队任务，先清空队列再归档',
    archived: '已归档到归档区',
    archivedRestored: '已恢复会话「{title}」',
    archivedAt: '归档于 {time}',
    restore: '恢复',
    restoreTitle: '恢复到会话列表',
    deleteForever: '彻底删除',
    confirmDeleteForeverTitle: '彻底删除会话',
    confirmDeleteForeverMessage: '「{title}」将被彻底删除，消息与执行记录都无法恢复。确定继续吗？',
    archiveDeleted: '已彻底删除会话「{title}」',
    backToSessionList: '返回会话列表',
    expandSidebar: '展开会话列表',
    collapseSidebar: '收起会话列表',
    searchSessions: '搜索会话',
    sortModeTitle: '会话排序',
    sortManual: '手动排序（拖拽调整，与标签栏一致）',
    sortRecent: '最近更新优先（按时间倒序，带时间分组）',
    findInSessionTitle: '在当前会话中查找 (Alt+Shift+F)',
    sessionFilesTitle: '会话文件产物',
  },
});
registerTranslations('en', {
  session: {
    newSession: 'New Session',
    closeSession: 'Delete Session',
    delete: 'Delete',
    taskCompleted: 'Task completed',
    noMatch: 'No matching sessions found',
    rename: 'Rename',
    duplicate: 'Duplicate',
    confirmCloseMessageWithTitle: 'Delete session "{title}"?\nIt will be moved to Trash and kept for {days} days. You can restore it from Storage → Trash.',
    confirmCloseAllMessage: 'Delete all {count} sessions?\nThey will be moved to Trash and kept for {days} days.',
    confirmCloseAllTitle: 'Delete All Sessions',
    forkedFrom: 'Forked from "{title}"',
    forkedSession: 'Duplicated session "{title}"',
    operationFailed: 'Operation failed: {message}',
    sessionListTitle: 'Sessions',
    closeGroupAll: 'Delete all',
    confirmCloseGroupMessage: 'Delete {count} sessions in "{group}"?\nThey will be moved to Trash and kept for {days} days.',
    today: 'Today',
    yesterday: 'Yesterday',
    last7Days: 'Last 7 days',
    earlier: 'Earlier',
    todayFormat: '{hour}:{minute}',
    yesterdayFormat: 'Yesterday {hour}:{minute}',
    daysAgo: '{count}d ago',
    archive: 'Archive session',
    archiveEntry: 'Storage',
    archiveEntryTitle: 'View archived sessions and trash',
    archivePanelTitle: 'Storage',
    archiveSearchPlaceholder: 'Search archived sessions...',
    archiveEmpty: 'No archived sessions',
    archiveNoMatch: 'No archived sessions found',
    archiveHint: 'Archiving only hides a session — you can restore it anytime',
    storageTabArchive: 'Archived',
    storageTabTrash: 'Trash',
    trashSearchPlaceholder: 'Search deleted sessions...',
    trashEmpty: 'Trash is empty',
    trashNoMatch: 'No matching sessions',
    trashHint: 'Deleted sessions are kept for {days} days, then removed automatically',
    trashDeletedAt: 'Deleted {time}',
    trashRemaining: '{days} days left',
    trashExpiringToday: 'Clears today',
    trashRestored: 'Session "{title}" restored',
    trashDeleted: 'Session "{title}" permanently deleted',
    trashClear: 'Empty trash',
    confirmClearTrashTitle: 'Empty trash',
    confirmClearTrashMessage: 'All {count} sessions in Trash will be permanently deleted. This cannot be undone. Continue?',
    trashCleared: 'Trash emptied',
    archiveBusyRunning: 'This session is still running. Archive it when it finishes',
    archiveBusyQueued: 'This session still has queued tasks. Clear the queue first',
    archived: 'Moved to archive',
    archivedRestored: 'Session "{title}" restored',
    archivedAt: 'Archived {time}',
    restore: 'Restore',
    restoreTitle: 'Restore to session list',
    deleteForever: 'Delete permanently',
    confirmDeleteForeverTitle: 'Delete session permanently',
    confirmDeleteForeverMessage: '"{title}" will be permanently deleted. Messages and execution logs cannot be recovered. Continue?',
    archiveDeleted: 'Session "{title}" permanently deleted',
    backToSessionList: 'Back to sessions',
    expandSidebar: 'Expand session list',
    collapseSidebar: 'Collapse session list',
    searchSessions: 'Search sessions',
    sortModeTitle: 'Session order',
    sortManual: 'Manual order (drag to arrange, same as tabs)',
    sortRecent: 'Most recent first (time order with day groups)',
    findInSessionTitle: 'Find in current session (Alt+Shift+F)',
    sessionFilesTitle: 'Session files',
  },
});

// ==================== 下拉面板状态 ====================
let dropdownState = {
  visible: false,
  highlightIndex: -1,
  filteredSessions: [],
};

// ==================== 拖拽状态 ====================
let dragState = {
  draggedId: null,
  sourceType: null, // 'tab' | 'dropdown'
};

// ==================== 时间分组折叠状态 ====================
const STORAGE_GROUP_COLLAPSED = 'sessionGroupCollapsed';
let collapsedGroups = new Set();
let collapsedGroupsPromise = null;

function loadCollapsedGroups() {
  if (!collapsedGroupsPromise) {
    collapsedGroupsPromise = (async () => {
      try {
        const saved = await chrome.storage.local.get([STORAGE_GROUP_COLLAPSED]);
        const arr = saved[STORAGE_GROUP_COLLAPSED];
        if (Array.isArray(arr)) collapsedGroups = new Set(arr.filter(v => typeof v === 'string'));
      } catch { /* 读取失败默认全部展开 */ }
    })();
  }
  return collapsedGroupsPromise;
}

function persistCollapsedGroups() {
  try {
    chrome.storage.local.set({ [STORAGE_GROUP_COLLAPSED]: [...collapsedGroups] }).catch(() => {});
  } catch { /* 持久化失败不影响本次展示 */ }
}

function toggleGroupCollapsed(groupKey) {
  if (collapsedGroups.has(groupKey)) collapsedGroups.delete(groupKey);
  else collapsedGroups.add(groupKey);
  persistCollapsedGroups();
  filterSidebarSessions(document.getElementById('sessionSidebarSearch')?.value || '');
  if (dropdownState.visible) {
    filterDropdownSessions(document.getElementById('sessionDropdownSearch')?.value || '');
  }
}

/** 列表当前可见会话：折叠分组内的行不渲染，也不参与键盘导航 */
function getVisibleSessions(sessions, grouped) {
  if (!grouped || collapsedGroups.size === 0) return sessions;
  return sessions.filter(s => !collapsedGroups.has(getTimeGroupKey(s.updatedAt)));
}

/**
 * 将会话 updatedAt 格式化为友好的时间标签
 * 今天 → "HH:mm"（不加「今天」二字，默认就是今天），昨天 → "昨天 HH:mm"（分组模式下只显示时间），7天内 → "X天前"，更早 → 日期
 */
function formatSessionTime(isoString, { grouped = false } = {}) {
  if (!isoString) return '';
  const date = new Date(isoString);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const timestamp = date.getTime();
  const timeText = t('session.todayFormat', {
    hour: String(date.getHours()).padStart(2, '0'),
    minute: String(date.getMinutes()).padStart(2, '0'),
  });

  if (timestamp >= todayStart) return timeText;

  const yesterdayStart = todayStart - 86400000;
  if (timestamp >= yesterdayStart) {
    // 分组标题已说明是“昨天”，条目内只保留时间，避免重复
    return grouped ? timeText : t('session.yesterdayFormat', {
      hour: String(date.getHours()).padStart(2, '0'),
      minute: String(date.getMinutes()).padStart(2, '0'),
    });
  }

  const daysAgo = Math.floor((todayStart - timestamp) / 86400000);
  if (daysAgo <= 7) {
    return t('session.daysAgo', { count: daysAgo });
  }

  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}/${date.getDate()}`;
  }

  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}

/**
 * 按 updatedAt 降序排序会话列表（最新的在前）
 */
function sortByUpdatedAt(sessions) {
  return sessions.sort((a, b) => {
    const ta = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
    const tb = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
    return tb - ta;
  });
}

/**
 * 获取会话所属的时间分组键
 */
function getTimeGroupKey(isoString) {
  if (!isoString) return 'earlier';
  const date = new Date(isoString);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const timestamp = date.getTime();

  if (timestamp >= todayStart) return 'today';
  if (timestamp >= todayStart - 86400000) return 'yesterday';
  if (Math.floor((todayStart - timestamp) / 86400000) <= 7) return 'last7Days';
  return 'earlier';
}

/**
 * 渲染会话标签栏（纯标签栏，不涉及消息区域）
 * @param {Object} [prefetchedData] - 已预取的 loadSessions() 结果（{list, activeSessionId}），
 *   传入时跳过内部全量读（热路径去重复读）；不传时行为与原来一致
 */
export async function renderSessionTabs(prefetchedData = null) {
  // 列表只需要摘要：高频重绘不读激活会话的大历史（历史由 switchToSession / loadChatHistory 负责）
  const sessionsData = prefetchedData || await loadSessions({ withActiveHistory: false });
  state.sessions = sessionsData.list;
  state.activeSessionId = sessionsData.activeSessionId;

  const tabsContainer = document.getElementById('sessionTabs');
  const scrollContainer = document.getElementById('sessionTabsScroll');
  const actionsContainer = document.getElementById('sessionTabsActions');
  if (!tabsContainer || !scrollContainer || !actionsContainer) return;

  // 标签即将重建，悬停浮层锚点已失效，先收起
  hideTabHoverCard();
  // 横向滚动后浮层位置不再跟随标签，滚动即收起（同函数引用重复绑定无副作用）
  scrollContainer.addEventListener('scroll', hideTabHoverCard, { passive: true });

  // 先隐藏容器（清除上次的内联 opacity，让 CSS opacity:0 生效），避免重渲染时用户看到中间态
  scrollContainer.style.opacity = '';
  scrollContainer.innerHTML = '';
  syncChatSessionBar();

  sessionsData.list.forEach(session => {
    const tab = document.createElement('div');
    tab.className = 'session-tab';
    tab.dataset.sessionId = session.id;

    if (session.id === state.activeSessionId) {
      tab.classList.add('active');
    }

    // 完整标题交给自定义悬停浮层展示，不再用原生 title 提示（避免双提示）
    tab.addEventListener('mouseenter', () => scheduleTabHoverShow(tab, session));
    tab.addEventListener('mouseleave', scheduleTabHoverHide);
    tab.addEventListener('mousedown', hideTabHoverCard);

    const titleSpan = document.createElement('span');
    titleSpan.className = 'session-tab-title';
    titleSpan.textContent = session.title || t('session.newSession');
    tab.appendChild(titleSpan);

    // 关闭按钮（hover 时显示）
    const closeBtn = document.createElement('span');
    closeBtn.className = 'session-tab-close';
    closeBtn.innerHTML = '&#10005;';
    closeBtn.title = t('session.closeSession');
    closeBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      // 空会话没有回收价值：直接物理删除，不弹确认也不占回收站
      if (isSessionEmpty(session)) {
        notifyDroppedJobs(await deleteSessionCountingJobs(session.id));
        await reloadAfterDelete();
        return;
      }
      showDeleteModal(session, async () => {
        await reloadAfterDelete();
      });
    });
    tab.appendChild(closeBtn);

    if (session.isGenerating || state.generatingSessionIds.has(session.id)) {
      const indicator = document.createElement('span');
      indicator.className = 'session-tab-indicator';
      tab.appendChild(indicator);
    } else if (state.completedSessionIds.has(session.id) && session.id !== state.activeSessionId) {
      // 后台任务已完成、等待用户查看的会话：显示静态完成标记（区别于生成中的脉动圆点）
      const completedIndicator = document.createElement('span');
      completedIndicator.className = 'session-tab-completed-indicator';
      completedIndicator.title = t('session.taskCompleted');
      tab.appendChild(completedIndicator);
    }

    // 有排队任务的会话（队列是会话维度的，切走也能继续接力）：显示条数徽标
    const queuedCount = getQueuedCount(session.id);
    if (queuedCount > 0) {
      const queueBadge = document.createElement('span');
      queueBadge.className = 'session-tab-queue-badge';
      queueBadge.textContent = String(queuedCount > 99 ? '99+' : queuedCount);
      queueBadge.title = t('queue.badgeTitle', { count: queuedCount });
      tab.appendChild(queueBadge);
    }

    tab.addEventListener('click', async (e) => {
      e.preventDefault();
      if (session.id === state.activeSessionId) return;
      // 切换进行中忽略连点：避免并发 switchToSession 竞态
      if (isSwitching) return;
      isSwitching = true;
      // 乐观高亮：点击立即反馈（<1 帧），renderSessionTabs 重建后自然纠正
      scrollContainer.querySelectorAll('.session-tab.active').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      try {
        await handleSessionSwitch(session.id);
      } finally {
        isSwitching = false;
        if (state.activeSessionId !== session.id) {
          // 切换失败/异常（如目标会话不存在）：用内存数据恢复高亮，避免错误高亮残留
          renderSessionTabs({ list: state.sessions, activeSessionId: state.activeSessionId });
        }
      }
    });

    tab.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      hideTabHoverCard();
      showTabContextMenu(e, session);
    });

    // 中键点击直接删除会话（保持原有的“无确认”手感：有内容进回收站，空会话物理删除）
    tab.addEventListener('mousedown', async (e) => {
      if (e.button !== 1) return;
      e.preventDefault();
      e.stopPropagation();
      notifyDroppedJobs(isSessionEmpty(session)
        ? await deleteSessionCountingJobs(session.id)
        : await moveSessionToTrashCountingJobs(session.id));
      await reloadAfterDelete();
    });

    // 拖拽排序支持
    tab.draggable = true;
    tab.addEventListener('dragstart', (e) => {
      hideTabHoverCard();
      handleTabDragStart(e, session.id);
    });
    tab.addEventListener('dragover', (e) => handleTabDragOver(e));
    tab.addEventListener('dragleave', (e) => handleTabDragLeave(e));
    tab.addEventListener('drop', (e) => handleTabDrop(e, session.id));
    tab.addEventListener('dragend', (e) => handleTabDragEnd(e));

    scrollContainer.appendChild(tab);
  });

  // 绑定更多按钮事件
  bindMoreButton();
  // 绑定新建按钮（+ 已在 HTML 中）
  bindAddButton();
  // 绑定下拉面板事件
  bindDropdownEvents();
  // 绑定归档面板与「归档区」入口（幂等：renderSessionTabs 会被反复调用）
  initArchivePanel();

  // 鼠标滚轮水平滚动支持
  bindWheelScroll(scrollContainer);

  // 检测溢出并显示/隐藏更多按钮（含异步补查归档会话：有归档时即使不溢出也要露出入口）
  checkOverflow(scrollContainer);
  void refreshMoreBtnArchivedState(scrollContainer);
  // 滚动到当前活跃标签
  scrollToActiveTab(scrollContainer);
  // 左栏展开时同步刷新其列表（保留搜索过滤态）
  refreshSidebarView();
  // 首次渲染时完成左栏初始化（幂等）
  void initSessionSidebar();
}

// ==================== 更多按钮 ====================

function bindMoreButton() {
  const moreBtn = document.getElementById('sessionTabsMore');
  if (!moreBtn) return;
  // 移除旧监听器（防止重复绑定）
  const newMoreBtn = moreBtn.cloneNode(true);
  moreBtn.parentNode.replaceChild(newMoreBtn, moreBtn);
  newMoreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    // 宽屏 toggle 左侧纵向栏；窄屏打开全屏会话列表（兜底视图）
    toggleSidebarOrOverlay();
  });
}

// ==================== 新建按钮 ====================

/** 新建会话（高层：保存当前 → 创建 → 切换 → 刷新 Tab） */
export async function newSession() {
  const previousSessionId = state.activeSessionId;
  await saveCurrentSession();
  const newSession = await createSession();
  state.activeSessionId = newSession.id;
  state.messageHistory = [];
  // 新会话无压缩记录
  state.activeCompaction = null;
  // 新会话未绑定目录：必须显式清空，否则会把上一个会话的绑定带进新会话
  hydrateSessionWorkdir(newSession);
  document.dispatchEvent(new CustomEvent('session-switched', {
    detail: { sessionId: newSession.id, previousSessionId }
  }));
  renderSessionTabs();
}

function bindAddButton() {
  const addBtn = document.getElementById('sessionTabsAdd');
  if (!addBtn) return;
  const newAddBtn = addBtn.cloneNode(true);
  addBtn.parentNode.replaceChild(newAddBtn, addBtn);
  newAddBtn.addEventListener('click', () => newSession());
}

// ==================== 溢出检测 ====================

/**
 * 归档会话条数缓存：归档区只挂在三点按钮的下拉面板里，三点按钮是归档会话的
 * 唯一入口。只有标签溢出才显示三点会让「全部放得下 + 有归档」的组合没有入口，
 * 所以显隐条件是：溢出 ∥ 有归档。
 */
let archivedCountForMoreBtn = 0;
let archivedCountToken = 0;

function checkOverflow(scrollContainer) {
  const moreBtn = document.getElementById('sessionTabsMore');
  if (!moreBtn) return;
  // 宽屏：图标轨常显，» 即会话列表切换入口（归档入口也在 rail 底部），⋯ 与其重复，恒隐藏；
  // 窄屏：rail 整条隐藏，⋯ 按溢出/归档数显隐，作全屏兜底列表的入口
  if (!isSidebarNarrow()) {
    moreBtn.style.display = 'none';
    return;
  }
  const overflow = scrollContainer.scrollWidth > scrollContainer.clientWidth;
  moreBtn.style.display = (overflow || archivedCountForMoreBtn > 0) ? 'flex' : 'none';
}

/**
 * 异步刷新归档计数并重算三点按钮显隐（在 renderSessionTabs 尾部 fire-and-forget）。
 * 带请求令牌防竞态：只影响按钮显隐，不阻塞/不影响标签渲染。
 */
async function refreshMoreBtnArchivedState(scrollContainer) {
  const token = ++archivedCountToken;
  let archived;
  let trashed;
  try {
    [archived, trashed] = await Promise.all([loadArchivedSessions(), loadTrashedSessions()]);
  } catch {
    return;
  }
  if (token !== archivedCountToken) return;
  // 收纳箱里只要有归档或回收站条目，就必须给三点按钮留入口
  archivedCountForMoreBtn = archived.length + trashed.length;
  checkOverflow(scrollContainer);
}

// ResizeObserver 监听滚动容器尺寸变化
let overflowObserver = null;

function setupOverflowObserver() {
  if (overflowObserver) return;
  const scrollContainer = document.getElementById('sessionTabsScroll');
  if (!scrollContainer) return;
  overflowObserver = new ResizeObserver(() => {
    // 使用 requestAnimationFrame 避免 ResizeObserver loop 错误
    requestAnimationFrame(() => {
      checkOverflow(scrollContainer);
    });
  });
  overflowObserver.observe(scrollContainer);
}

// ==================== 活跃标签滚动 ====================

function scrollToActiveTab(scrollContainer) {
  const activeTab = scrollContainer.querySelector('.session-tab.active');
  if (activeTab) {
    // 同步设置 scrollLeft：DOM 操作与滚动定位之间无异步间隙，浏览器不会在中间绘制
    const tabLeft = activeTab.offsetLeft;
    const tabWidth = activeTab.offsetWidth;
    const containerWidth = scrollContainer.clientWidth;
    scrollContainer.scrollLeft = tabLeft - (containerWidth - tabWidth) / 2;
  }
  // 渲染 + 定位均已完成，显示容器（内联样式覆盖 CSS 的 opacity:0）
  scrollContainer.style.opacity = '1';
}

// ==================== 标签栏拖拽排序 ====================

function handleTabDragStart(e, sessionId) {
  dragState.draggedId = sessionId;
  dragState.sourceType = 'tab';
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', sessionId);
  e.currentTarget.classList.add('dragging');
}

function handleTabDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  e.currentTarget.classList.add('drag-over');
}

function handleTabDragLeave(e) {
  e.currentTarget.classList.remove('drag-over');
}

async function handleTabDrop(e, targetId) {
  e.preventDefault();
  e.currentTarget.classList.remove('drag-over');
  const draggedId = dragState.draggedId;
  if (!draggedId || draggedId === targetId) return;

  const sessions = state.sessions || [];
  const draggedIndex = sessions.findIndex(s => s.id === draggedId);
  const targetIndex = sessions.findIndex(s => s.id === targetId);
  if (draggedIndex === -1 || targetIndex === -1) return;

  // 移动并持久化
  const reordered = [...sessions];
  const [moved] = reordered.splice(draggedIndex, 1);
  reordered.splice(targetIndex, 0, moved);

  state.sessions = reordered;
  await reorderSessions(reordered.map(s => s.id));
  renderSessionTabs();
}

function handleTabDragEnd(e) {
  e.currentTarget.classList.remove('dragging');
  document.querySelectorAll('.session-tab.drag-over').forEach(el => el.classList.remove('drag-over'));
  dragState.draggedId = null;
  dragState.sourceType = null;
}

// ==================== 下拉面板 ====================

function toggleDropdown() {
  if (dropdownState.visible) {
    closeDropdown();
  } else {
    openDropdown();
  }
}

async function openDropdown() {
  const moreBtn = document.getElementById('sessionTabsMore');
  const dropdown = document.getElementById('sessionDropdown');
  if (!moreBtn || !dropdown) return;

  // 重新加载最新会话列表
  await loadCollapsedGroups();
  const sessionsData = await loadSessions();
  state.sessions = sessionsData.list;
  state.activeSessionId = sessionsData.activeSessionId;

  dropdownState.filteredSessions = sortByUpdatedAt([...sessionsData.list]);
  dropdownState.highlightIndex = -1;
  dropdownState.visible = true;

  // 归档区入口的条数徽标只在本面板里可见，打开时刷一次就够（不必跟着每次标签栏重渲染读库）
  void refreshArchiveEntryCount();

  renderDropdownList();
  dropdown.classList.add('show');

  // 绑定关闭按钮
  const closeBtn = document.getElementById('sessionDropdownCloseBtn');
  if (closeBtn) {
    closeBtn.onclick = () => closeDropdown();
  }

  // 恢复搜索文本 + 绑定搜索框事件
  const searchInput = document.getElementById('sessionDropdownSearch');
  const clearBtn = document.getElementById('sessionDropdownSearchClear');
  if (searchInput) {
    searchInput.value = dropdownState.lastSearchText || '';
    updateSearchClearVisibility();
    // 恢复搜索过滤状态
    if (dropdownState.lastSearchText) {
      filterDropdownSessions(dropdownState.lastSearchText);
    }
    setTimeout(() => searchInput.focus(), 50);

    // 搜索输入事件：实时过滤
    searchInput.oninput = () => {
      dropdownState.lastSearchText = searchInput.value;
      updateSearchClearVisibility();
      filterDropdownSessions(searchInput.value);
    };

    // 搜索框键盘事件：上下键导航列表，Enter 选中，Escape 关闭
    searchInput.onkeydown = (e) => {
      handleDropdownKeydown(e);
    };
  }

  // 清理按钮
  if (clearBtn) {
    clearBtn.onclick = () => {
      if (searchInput) {
        searchInput.value = '';
        dropdownState.lastSearchText = '';
        updateSearchClearVisibility();
        filterDropdownSessions('');
        searchInput.focus();
      }
    };
  }

  // 更新更多按钮样式
  moreBtn.classList.add('active');
}

function closeDropdown() {
  const moreBtn = document.getElementById('sessionTabsMore');
  const dropdown = document.getElementById('sessionDropdown');
  if (dropdown) {
    dropdown.classList.remove('show');
  }
  if (moreBtn) {
    moreBtn.classList.remove('active');
  }
  // 保留搜索文本，下次打开时恢复
  const searchInput = document.getElementById('sessionDropdownSearch');
  if (searchInput) {
    dropdownState.lastSearchText = searchInput.value;
    searchInput.oninput = null;
    searchInput.onkeydown = null;
  }
  const clearBtn = document.getElementById('sessionDropdownSearchClear');
  if (clearBtn) clearBtn.onclick = null;
  dropdownState.visible = false;
  dropdownState.highlightIndex = -1;
  dropdownState.filteredSessions = [];
}

/** 更新搜索清理按钮的可见性 */
function updateSearchClearVisibility() {
  const searchInput = document.getElementById('sessionDropdownSearch');
  const clearBtn = document.getElementById('sessionDropdownSearchClear');
  if (clearBtn && searchInput) {
    clearBtn.style.display = searchInput.value ? 'flex' : 'none';
  }
}

function renderDropdownList() {
  renderSessionListView({
    listEl: document.getElementById('sessionDropdownList'),
    filteredSessions: dropdownState.filteredSessions,
    highlightIndex: dropdownState.highlightIndex,
    onSelect: (sessionId) => handleDropdownSelectSession(sessionId),
    ignoreCollapsed: !!(document.getElementById('sessionDropdownSearch')?.value || '').trim(),
  });
}

/** 时间分组标题：折叠开关 + 分组名与数量 + 分组批量关闭 */
function createGroupHeader(groupKey, groupLabel, count, { ignoreCollapsed = false } = {}) {
  const header = document.createElement('div');
  header.className = 'session-dropdown-group-header';
  // 搜索态忽略折叠并直接展示匹配项，标题必须同步显示为展开态，避免状态与可见列表冲突
  const collapsed = !ignoreCollapsed && collapsedGroups.has(groupKey);
  if (collapsed) header.classList.add('collapsed');

  const toggleBtn = document.createElement('button');
  toggleBtn.className = 'session-dropdown-group-toggle';
  toggleBtn.setAttribute('aria-expanded', String(!collapsed));
  toggleBtn.innerHTML = '<svg class="session-dropdown-group-chevron" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg><span></span>';
  toggleBtn.querySelector('span').textContent = `${groupLabel} (${count})`;
  header.appendChild(toggleBtn);
  // 整行均可点击折叠，标题行上的关闭按钮自行阻止冒泡；搜索态列表不受折叠影响，不绑定折叠切换
  if (!ignoreCollapsed) header.onclick = () => toggleGroupCollapsed(groupKey);

  if (count > 0) {
    const closeBtn = document.createElement('button');
    closeBtn.className = 'session-dropdown-group-close';
    closeBtn.textContent = t('session.closeGroupAll');
    closeBtn.onclick = (e) => {
      e.stopPropagation();
      handleGroupCloseAll(groupKey, groupLabel);
    };
    header.appendChild(closeBtn);
  }
  return header;
}

/**
 * 会话列表通用渲染：全屏覆盖列表（sessionDropdown）与左侧纵向栏（sessionSidebar）共用。
 * 行操作（重命名/复制/归档/关闭）两处完全一致，差异只在点选行为与容器。
 * @param {boolean} [options.grouped=true] - 是否渲染「今天/昨天」时间分组标题（含折叠与分组批量关闭）
 * @param {boolean} [options.draggable=false] - 是否允许拖拽调整顺序（仅左栏的「手动排序」模式）
 * @param {boolean} [options.ignoreCollapsed=false] - 搜索时忽略折叠态，直接展示匹配项
 */
function renderSessionListView({ listEl, filteredSessions, highlightIndex, onSelect, grouped = true, draggable = false, ignoreCollapsed = false }) {
  if (!listEl) return;

  listEl.innerHTML = '';

  if (filteredSessions.length === 0) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'session-dropdown-empty';
    emptyEl.textContent = t('session.noMatch');
    listEl.appendChild(emptyEl);
    return;
  }

  const groupLabels = {
    today: t('session.today'),
    yesterday: t('session.yesterday'),
    last7Days: t('session.last7Days'),
    earlier: t('session.earlier'),
  };

  // 预计算每个分组的会话数量
  const groupCounts = {};
  if (grouped) {
    filteredSessions.forEach(s => {
      const g = getTimeGroupKey(s.updatedAt);
      groupCounts[g] = (groupCounts[g] || 0) + 1;
    });
  }

  let lastGroup = null;
  let itemIndex = 0;

  filteredSessions.forEach((session) => {
    // 时间分组标题 + 分组关闭按钮（仅分组视图；手动顺序里没有时间边界，不能分组）
    if (grouped) {
      const group = getTimeGroupKey(session.updatedAt);
      if (group !== lastGroup) {
        lastGroup = group;
        listEl.appendChild(createGroupHeader(group, groupLabels[group] || group, groupCounts[group] || 0, { ignoreCollapsed }));
      }
      if (!ignoreCollapsed && collapsedGroups.has(group)) return;
    }

    const index = itemIndex++;
    const item = createSessionListItem(session, { index, highlightIndex, onSelect, grouped });
    if (draggable) bindListDrag(item, session.id);
    listEl.appendChild(item);
  });
}

/** 左栏拖拽排序的源会话 id（独立于标签栏 dragState，避免两处拖拽互相污染） */
let sidebarDragId = null;

/**
 * 给左栏会话行挂拖拽排序（仅「手动排序」且未搜索时启用）。
 * 落点后改的是 state.sessions 的同一份顺序，并持久化 order —— 与标签栏完全同步。
 */
function bindListDrag(item, sessionId) {
  item.draggable = true;
  item.classList.add('draggable');

  item.addEventListener('dragstart', (e) => {
    sidebarDragId = sessionId;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', sessionId);
    item.classList.add('dragging');
  });

  item.addEventListener('dragover', (e) => {
    if (!sidebarDragId || sidebarDragId === sessionId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    item.classList.add('drag-over');
  });

  item.addEventListener('dragleave', () => item.classList.remove('drag-over'));

  item.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    item.classList.remove('drag-over');
    void handleSidebarDrop(sidebarDragId, sessionId);
  });

  item.addEventListener('dragend', () => {
    item.classList.remove('dragging');
    document.querySelectorAll('.session-dropdown-item.drag-over')
      .forEach(el => el.classList.remove('drag-over'));
    sidebarDragId = null;
  });
}

/** 左栏拖拽落点：移动后持久化，再整体重渲染（标签栏同源刷新，左栏由 refreshSidebarView 跟随） */
async function handleSidebarDrop(draggedId, targetId) {
  const movedId = draggedId;
  sidebarDragId = null;
  if (!movedId || movedId === targetId) return;

  const sessions = state.sessions || [];
  const draggedIndex = sessions.findIndex(s => s.id === movedId);
  const targetIndex = sessions.findIndex(s => s.id === targetId);
  if (draggedIndex === -1 || targetIndex === -1) return;

  const reordered = [...sessions];
  const [moved] = reordered.splice(draggedIndex, 1);
  reordered.splice(targetIndex, 0, moved);

  state.sessions = reordered;
  await reorderSessions(reordered.map(s => s.id));
  await renderSessionTabs();
}

/**
 * 会话列表行：图标 + 标题 + 状态徽标 + 时间 + 行操作（重命名/复制/归档/关闭）。
 * 点选整行的行为由 onSelect 决定：全屏列表切走并关闭自身，左栏切走但常驻不收起。
 * 行操作后的刷新：数据变化最终都会走 renderSessionTabs → refreshSidebarView 同步左栏，
 * 这里顺带刷新全屏列表的过滤态即可（面板隐藏时调用无副作用）。
 */
function createSessionListItem(session, { index, highlightIndex, onSelect, grouped = false }) {
  const item = document.createElement('div');
  item.className = 'session-dropdown-item';
  item.dataset.sessionId = session.id;
  item.dataset.index = index;

  if (session.id === state.activeSessionId) {
    item.classList.add('active');
  }
  if (index === highlightIndex) {
    item.classList.add('highlighted');
  }

  // 状态优先级：执行中 > 已完成待查看 > 默认图标。
  // 两者都占用图标槽，出现状态时顶替默认图标，不会同时展示
  const isRunning = session.isGenerating || state.generatingSessionIds.has(session.id);
  const isCompletedPending = state.completedSessionIds.has(session.id) && session.id !== state.activeSessionId
    && !isRunning;

  // 会话图标槽：固定 13×13 占位。执行中时槽内换成脉动圆点，
  // 由它顶替原图标的位置——标题起点不变，状态消失后图标原地回来，文字不会左右跳
  const iconSpan = document.createElement('span');
  iconSpan.className = 'session-dropdown-item-icon';
  if (isRunning) {
    const runningDot = document.createElement('span');
    runningDot.className = 'session-dropdown-item-running';
    iconSpan.appendChild(runningDot);
  } else if (isCompletedPending) {
    // 后台任务已完成、等待查看：静态完成圆点顶替默认图标
    const completedDot = document.createElement('span');
    completedDot.className = 'session-dropdown-item-completed';
    completedDot.title = t('session.taskCompleted');
    iconSpan.appendChild(completedDot);
  } else {
    iconSpan.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  }

  // 有排队任务的会话：数量角标叠在图标右上角。绝对定位不参与布局，
  // 图标位置和标题起点不会因队列状态变化而左右移动
  const queuedCount = getQueuedCount(session.id);
  if (queuedCount > 0) {
    const queueDot = document.createElement('span');
    queueDot.className = 'session-dropdown-item-queue';
    queueDot.textContent = queuedCount > 9 ? '9+' : String(queuedCount);
    queueDot.title = t('queue.badgeTitle', { count: queuedCount });
    iconSpan.appendChild(queueDot);
  }
  item.appendChild(iconSpan);

  // 标题
  const titleSpan = document.createElement('span');
  titleSpan.className = 'session-dropdown-item-title';
  titleSpan.textContent = session.title || t('session.newSession');
  titleSpan.title = session.title || t('session.newSession');
  item.appendChild(titleSpan);

  // 当前会话打勾标记
  if (session.id === state.activeSessionId) {
    const checkSpan = document.createElement('span');
    checkSpan.className = 'session-dropdown-item-check';
    checkSpan.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
    item.appendChild(checkSpan);
  }

  // 时间标签（绝对定位右侧，hover 时淡出让位给操作按钮）
  const timeSpan = document.createElement('span');
  timeSpan.className = 'session-dropdown-item-time';
  timeSpan.textContent = formatSessionTime(session.updatedAt, { grouped });
  item.appendChild(timeSpan);

  // 操作按钮容器（重命名 + 分叉 + 归档 + 关闭）
  const actionsWrapper = document.createElement('span');
  actionsWrapper.className = 'session-dropdown-item-actions';

  // 重命名按钮
  const renameBtn = document.createElement('span');
  renameBtn.className = 'session-dropdown-item-rename';
  renameBtn.title = t('session.rename');
  renameBtn.innerHTML = `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`;
  renameBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    showRenameModal(session);
  });
  actionsWrapper.appendChild(renameBtn);

  // 会话分叉按钮
  const duplicateBtn = document.createElement('span');
  duplicateBtn.className = 'session-dropdown-item-duplicate';
  duplicateBtn.title = t('session.duplicate');
  duplicateBtn.innerHTML = `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M6 8.5v7"/><path d="M18 8.5c0 4-6 3.5-6 3.5"/></svg>`;
  duplicateBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    e.preventDefault();
    await handleDuplicateSession(session.id);
    // 刷新列表
    const sessionsData = await loadSessions({ withActiveHistory: false });
    state.sessions = sessionsData.list;
    state.activeSessionId = sessionsData.activeSessionId;
    filterDropdownSessions(document.getElementById('sessionDropdownSearch')?.value || '');
  });
  actionsWrapper.appendChild(duplicateBtn);

  // 归档按钮（移出视野、随时可恢复；执行中/排队中的会话会被拦下并提示）
  const archiveBtn = document.createElement('span');
  archiveBtn.className = 'session-dropdown-item-archive';
  archiveBtn.title = t('session.archive');
  archiveBtn.innerHTML = `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>`;
  archiveBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    e.preventDefault();
    await archiveSessionFlow(session.id);
    filterDropdownSessions(document.getElementById('sessionDropdownSearch')?.value || '');
  });
  actionsWrapper.appendChild(archiveBtn);

  // 关闭按钮
  const closeBtn = document.createElement('span');
  closeBtn.className = 'session-dropdown-item-close';
  closeBtn.innerHTML = '&#10005;';
  closeBtn.title = t('session.closeSession');
  closeBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    e.preventDefault();
    await handleDropdownCloseSession(session.id);
  });
  actionsWrapper.appendChild(closeBtn);

  item.appendChild(actionsWrapper);

  // 点击切换会话
  item.addEventListener('click', async (e) => {
    e.preventDefault();
    await onSelect(session.id);
  });

  return item;
}

function filterDropdownSessions(searchText) {
  const allSessions = state.sessions || [];
  let filtered;
  if (!searchText.trim()) {
    filtered = [...allSessions];
  } else {
    const lower = searchText.trim().toLowerCase();
    filtered = allSessions.filter(s =>
      (s.title || t('session.newSession')).toLowerCase().includes(lower)
    );
  }
  dropdownState.filteredSessions = sortByUpdatedAt(filtered);
  dropdownState.highlightIndex = -1;
  renderDropdownList();
}

async function handleDropdownSelectSession(sessionId) {
  closeDropdown();
  if (sessionId === state.activeSessionId) return;
  await handleSessionSwitch(sessionId);
}

/**
 * 删除会话并统计被一并丢弃的队列 / 归档条数。
 * 队列条目随会话一起删除（与消息历史同语义），但必须是"说过"的删除：
 * 调用方拿到条数后用 notifyDroppedJobs 如实告知用户。
 */
async function deleteSessionCountingJobs(sessionId) {
  const count = getQueuedCount(sessionId) + getRecent(sessionId).length;
  await deleteSession(sessionId);
  return count;
}

/**
 * 把会话移入回收站并统计被一并丢弃的队列条数。
 * 顺手触发一次过期清理：用户每次执行删除都会顺带扫掉超过 30 天的旧条目，
 * 不必等后台闹钟，也不依赖面板长期开着。
 */
async function moveSessionToTrashCountingJobs(sessionId) {
  const count = getQueuedCount(sessionId) + getRecent(sessionId).length;
  await trashSession(sessionId);
  void purgeExpiredTrash();
  return count;
}

/**
 * 空会话判断：当前会话看内存历史，其它会话看摘要里的 messageCount。
 * 空会话删除不弹确认、不进回收站（没有可恢复的内容）。
 */
function isSessionEmpty(session) {
  if (!session) return true;
  const msgCount = session.id === state.activeSessionId
    ? (state.messageHistory?.length || 0)
    : (session.messageCount ?? session.messageHistory?.length ?? 0);
  return msgCount === 0;
}

function notifyDroppedJobs(count) {
  if (count <= 0) return;
  showToast(t('queue.sessionDropped', { count }), 'info', 3000);
}

async function handleDropdownCloseSession(sessionId) {
  // 找到会话标题用于确认弹窗
  const allSessions = state.sessions || [];
  const session = allSessions.find(s => s.id === sessionId);
  if (!session) return;

  // 空会话直接物理删除，无需弹框确认
  const empty = isSessionEmpty(session);
  if (!empty) {
    const confirmed = await showCustomConfirm(
      t('session.confirmCloseMessageWithTitle', { title: session.title, days: TRASH_RETENTION_DAYS }),
      t('session.closeSession')
    );
    if (!confirmed) return;
  }

  notifyDroppedJobs(empty
    ? await deleteSessionCountingJobs(sessionId)
    : await moveSessionToTrashCountingJobs(sessionId));
  await reloadAfterDelete();
  // 刷新下拉列表（重新过滤 + 排序）
  filterDropdownSessions(document.getElementById('sessionDropdownSearch')?.value || '');
}

async function handleCloseAllSessions() {
  const sessions = state.sessions || [];
  if (sessions.length === 0) return;

  const confirmed = await showCustomConfirm(
    t('session.confirmCloseAllMessage', { count: sessions.length, days: TRASH_RETENTION_DAYS }),
    t('session.confirmCloseAllTitle')
  );
  if (!confirmed) return;

  // 逐个删除所有会话：空会话物理删，有内容的进回收站
  let droppedTotal = 0;
  for (const session of sessions) {
    droppedTotal += isSessionEmpty(session)
      ? await deleteSessionCountingJobs(session.id)
      : await moveSessionToTrashCountingJobs(session.id);
  }
  notifyDroppedJobs(droppedTotal);
  await reloadAfterDelete();
  // 刷新下拉列表
  filterDropdownSessions(document.getElementById('sessionDropdownSearch')?.value || '');
}

/** 关闭指定分组的会话 */
async function handleGroupCloseAll(groupKey, groupLabel) {
  const allSessions = state.sessions || [];
  const groupSessions = allSessions.filter(s => getTimeGroupKey(s.updatedAt) === groupKey);
  if (groupSessions.length === 0) return;

  const confirmed = await showCustomConfirm(
    t('session.confirmCloseGroupMessage', { group: groupLabel, count: groupSessions.length, days: TRASH_RETENTION_DAYS }),
    t('session.closeSession')
  );
  if (!confirmed) return;

  let droppedTotal = 0;
  for (const session of groupSessions) {
    droppedTotal += isSessionEmpty(session)
      ? await deleteSessionCountingJobs(session.id)
      : await moveSessionToTrashCountingJobs(session.id);
  }
  notifyDroppedJobs(droppedTotal);
  await reloadAfterDelete();
  // 刷新下拉列表
  filterDropdownSessions(document.getElementById('sessionDropdownSearch')?.value || '');
}

function bindDropdownEvents() {
  const closeAllBtn = document.getElementById('sessionDropdownCloseAll');
  const dropdown = document.getElementById('sessionDropdown');

  if (!dropdown) return;

  // 搜索框事件在 openDropdown 中动态绑定（支持历史导航和清理按钮）

  // 关闭全部按钮
  if (closeAllBtn) {
    const newCloseAll = closeAllBtn.cloneNode(true);
    closeAllBtn.parentNode.replaceChild(newCloseAll, closeAllBtn);
    newCloseAll.addEventListener('click', async (e) => {
      e.stopPropagation();
      await handleCloseAllSessions();
    });
  }

  // 防止面板内部点击关闭
  dropdown.addEventListener('click', (e) => {
    e.stopPropagation();
  });
}

function handleDropdownKeydown(e) {
  if (!dropdownState.visible) return;

  const searching = !!(document.getElementById('sessionDropdownSearch')?.value || '').trim();
  const list = getVisibleSessions(dropdownState.filteredSessions, !searching);
  const len = list.length;
  if (len === 0) {
    if (e.key === 'Escape') closeDropdown();
    return;
  }

  switch (e.key) {
    case 'ArrowDown':
      e.preventDefault();
      dropdownState.highlightIndex = Math.min(dropdownState.highlightIndex + 1, len - 1);
      renderDropdownList();
      scrollHighlightedIntoView(document.getElementById('sessionDropdownList'));
      break;
    case 'ArrowUp':
      e.preventDefault();
      dropdownState.highlightIndex = Math.max(dropdownState.highlightIndex - 1, 0);
      renderDropdownList();
      scrollHighlightedIntoView(document.getElementById('sessionDropdownList'));
      break;
    case 'Enter':
      e.preventDefault();
      if (dropdownState.highlightIndex >= 0 && dropdownState.highlightIndex < len) {
        const session = list[dropdownState.highlightIndex];
        handleDropdownSelectSession(session.id);
      }
      break;
    case 'Escape':
      e.preventDefault();
      closeDropdown();
      break;
  }
}

function scrollHighlightedIntoView(containerEl) {
  // 左栏与全屏列表都复用 session-dropdown-item，必须限定容器避免滚错列表
  const root = containerEl || document;
  const highlighted = root.querySelector('.session-dropdown-item.highlighted');
  if (highlighted) {
    highlighted.scrollIntoView({ block: 'nearest' });
  }
}

// ==================== 左侧纵向会话栏 ====================
//
// 与横向 session-tabs 并存：标签栏做快速切换，左栏做全量管理器（搜索/归档/批量关闭）。
// 三态呈现：
//   宽屏收起 → 不占位（仅标签栏左端一个切换图标）；宽屏展开 → 200-480px 可拖拽面板（持久化偏好）；
//   窄屏（mainRow < SIDEBAR_MIN_TOTAL_W）→ 切换图标与面板一起隐藏，⋯ 回退打开全屏覆盖列表（兜底视图）。

/** 左栏最小 200px + 对话区至少 360px，低于此总宽不允许停靠 */
const SIDEBAR_MIN_TOTAL_W = 560;
const SIDEBAR_MIN_W = 200;
const SIDEBAR_MAX_W = 480;
const CHAT_MIN_W = 360; // 对话区至少保留的宽度（窄屏阈值 560 = 左栏最小 200 + 对话区 360）
const SIDEBAR_DEFAULT_W = 240;
const STORAGE_SIDEBAR_EXPANDED = 'sessionSidebarExpanded';
const STORAGE_SIDEBAR_WIDTH = 'sessionSidebarWidth';
const STORAGE_SIDEBAR_SORT = 'sessionSidebarSortMode';

/**
 * 左栏排序规则（互斥的两套视图，同时只生效一套）：
 *   manual（默认）→ 直接用 state.sessions 的顺序，与标签栏同一份 order；可拖拽调整、不分组
 *   recent       → 按 updatedAt 倒序；渲染「今天/昨天」分组与分组批量关闭；禁用拖拽
 * 分组与拖拽天然冲突（手动顺序里没有时间边界），所以二者按模式切换而非叠加。
 */
const SIDEBAR_SORT_MANUAL = 'manual';
const SIDEBAR_SORT_RECENT = 'recent';

const sidebarState = {
  expanded: false,        // 持久化偏好：是否停靠展开
  width: SIDEBAR_DEFAULT_W,
  sortMode: SIDEBAR_SORT_MANUAL, // 持久化偏好：排序规则
  narrow: false,          // 当前 mainRow 宽度不足以停靠（整条隐藏）
  pendingRestore: false,  // 展开中被挤窄临时隐藏，宽度恢复后自动重新展开（不清除偏好）
  highlightIndex: -1,
  filteredSessions: [],
  inited: false,
  lastActiveId: null,     // 上次渲染时的激活会话，用于判断是否需要滚动联动
};

function clampSidebarWidth(w) {
  // 硬上限之外再叠动态上限：不能把对话区挤到 360 以下（面板整体偏窄时生效）
  const mainRow = document.getElementById('mainRow');
  const dynamicMax = mainRow ? Math.max(SIDEBAR_MIN_W, mainRow.clientWidth - CHAT_MIN_W) : SIDEBAR_MAX_W;
  return Math.max(SIDEBAR_MIN_W, Math.min(w, SIDEBAR_MAX_W, dynamicMax));
}

/** 实时判定：mainRow 宽度是否已不足以停靠左栏 */
function isSidebarNarrow() {
  const mainRow = document.getElementById('mainRow');
  return mainRow ? mainRow.clientWidth < SIDEBAR_MIN_TOTAL_W : true;
}

/** 按 narrow/expanded 偏好刷新左栏呈现（窄屏整条隐藏；收起态不占位，只留切换图标） */
function applySidebarState() {
  const el = document.getElementById('sessionSidebar');
  if (!el) return;
  sidebarState.narrow = isSidebarNarrow();
  el.classList.toggle('sidebar-hidden', sidebarState.narrow);
  el.classList.toggle('expanded', !sidebarState.narrow && sidebarState.expanded);
  el.style.setProperty('--session-sidebar-width', `${sidebarState.width}px`);
  updateSidebarOffsetVar();

  // 标签栏左端的展开图标与面板头部的收起图标互斥：窄屏或已展开时都不显示
  const toggleBtn = document.getElementById('sessionSidebarToggle');
  if (toggleBtn) {
    toggleBtn.classList.toggle('sidebar-hidden', sidebarState.narrow || sidebarState.expanded);
  }

  // 两种会话列表不并存：左栏展开时整条横向标签栏让位；收起/窄屏回退时恢复。
  // 标签栏曾以 display:none 渲染，宽度为 0，重见天日时偏移量全失效 —— 重新把激活标签滚回可视区。
  // 同一条件下用「当前会话标题栏」顶替标签栏的位置：对话区顶部始终只有一根横条。
  const hideTabs = !sidebarState.narrow && sidebarState.expanded;
  if (hideTabs) hideTabHoverCard();
  const tabsEl = document.getElementById('sessionTabs');
  if (tabsEl) {
    tabsEl.classList.toggle('tabs-hidden', hideTabs);
    if (!hideTabs) {
      const scrollContainer = document.getElementById('sessionTabsScroll');
      if (scrollContainer) scrollToActiveTab(scrollContainer);
    }
  }
  const barEl = document.getElementById('chatSessionBar');
  if (barEl) barEl.classList.toggle('show', hideTabs);
  syncChatSessionBar();
}

/** 同步当前会话标题栏的标题（仅左栏展开时可见；标签栏模式隐藏但保持一致） */
function syncChatSessionBar() {
  const titleEl = document.getElementById('chatSessionBarTitle');
  if (!titleEl) return;
  const active = (state.sessions || []).find(s => s.id === state.activeSessionId);
  const title = active?.title || t('session.newSession');
  titleEl.textContent = title;
  titleEl.title = title;
  syncSessionFilesBadge();
}

/** 执行中会话停靠条（.session-dock 固定在视口左缘）为左栏让位：收起/隐藏 0 / 展开面板宽度 */
function updateSidebarOffsetVar() {
  const offset = (!sidebarState.narrow && sidebarState.expanded) ? sidebarState.width : 0;
  document.body.style.setProperty('--session-sidebar-offset', `${offset}px`);
}

async function persistSidebarState() {
  try {
    await chrome.storage.local.set({
      [STORAGE_SIDEBAR_EXPANDED]: sidebarState.expanded,
      [STORAGE_SIDEBAR_WIDTH]: sidebarState.width,
      [STORAGE_SIDEBAR_SORT]: sidebarState.sortMode,
    });
  } catch { /* 持久化失败不影响本次展示 */ }
}

function expandSidebar() {
  if (isSidebarNarrow()) return; // 窄屏不允许停靠
  sidebarState.expanded = true;
  applySidebarState();
  void persistSidebarState();
  refreshSidebarView();
}

function collapseSidebar() {
  sidebarState.expanded = false;
  applySidebarState();
  void persistSidebarState();
}

/** ⋯ 按钮入口：宽屏 toggle 左栏；窄屏打开全屏会话列表（兜底视图） */
function toggleSidebarOrOverlay() {
  if (isSidebarNarrow()) {
    toggleDropdown();
    return;
  }
  if (sidebarState.expanded) collapseSidebar();
  else expandSidebar();
}

function renderSidebarList() {
  const listEl = document.getElementById('sessionSidebarList');
  const isRecent = sidebarState.sortMode === SIDEBAR_SORT_RECENT;
  // 搜索中不开放拖拽：列表只是全量的子集，落点顺序与真实 order 对不上，
  // 拖赢的结果会让另一批会话位置莫名变化，所以宁可先禁用
  const hasSearch = !!(document.getElementById('sessionSidebarSearch')?.value || '').trim();
  renderSessionListView({
    listEl,
    filteredSessions: sidebarState.filteredSessions,
    highlightIndex: sidebarState.highlightIndex,
    onSelect: (sessionId) => handleSidebarSelectSession(sessionId),
    grouped: isRecent,
    draggable: !isRecent && !hasSearch,
    ignoreCollapsed: hasSearch,
  });
  // 激活会话联动：激活项变化时滚动进可视区（block:'nearest'，已在可视区则不跳动）；
  // 仅变化时滚一次，用户手动滚动浏览期间不会被标题刷新等重渲染拽回去
  const activeId = state.activeSessionId;
  if (activeId && sidebarState.lastActiveId !== activeId) {
    sidebarState.lastActiveId = activeId;
    listEl?.querySelector('.session-dropdown-item.active')?.scrollIntoView({ block: 'nearest' });
  }
}

function filterSidebarSessions(searchText) {
  const allSessions = state.sessions || [];
  let filtered;
  if (!searchText.trim()) {
    filtered = [...allSessions];
  } else {
    const lower = searchText.trim().toLowerCase();
    filtered = allSessions.filter(s =>
      (s.title || t('session.newSession')).toLowerCase().includes(lower)
    );
  }
  // 手动：只做展示层倒序 —— 顶部标签栏仍是 order 升序（新会话在最右侧），
  // 左栏翻过来把最新的排在最上面，两者共用同一份 order，谁都不改数据。
  // 最近更新：时间倒序，配合分组标题与分组批量关闭
  sidebarState.filteredSessions = sidebarState.sortMode === SIDEBAR_SORT_RECENT
    ? sortByUpdatedAt(filtered)
    : filtered.reverse();
  sidebarState.highlightIndex = -1;
  renderSidebarList();
}

/** 排序按钮的选中态：与 sidebarState.sortMode 保持一致 */
function applySidebarSortButtons() {
  document.querySelectorAll('.session-sidebar-sort-btn').forEach((btn) => {
    const active = btn.dataset.mode === sidebarState.sortMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

/** 切换排序规则：两套视图互斥，切换后重置联动基准并把当前会话滚回可视区 */
function setSidebarSortMode(mode) {
  if (mode !== SIDEBAR_SORT_MANUAL && mode !== SIDEBAR_SORT_RECENT) return;
  if (sidebarState.sortMode === mode) return;
  sidebarState.sortMode = mode;
  applySidebarSortButtons();
  sidebarState.lastActiveId = null;
  filterSidebarSessions(document.getElementById('sessionSidebarSearch')?.value || '');
  void persistSidebarState();
}

/** 左栏展开且可见时按当前搜索词刷新列表（renderSessionTabs 尾部调用） */
function refreshSidebarView() {
  const sidebar = document.getElementById('sessionSidebar');
  if (!sidebar || !sidebar.classList.contains('expanded')) return;
  filterSidebarSessions(document.getElementById('sessionSidebarSearch')?.value || '');
}

/** 左栏点选会话：左栏是常驻管理器，切换后不收起 */
async function handleSidebarSelectSession(sessionId) {
  if (sessionId === state.activeSessionId) return;
  await handleSessionSwitch(sessionId);
}

/** 左栏搜索框键盘导航：上下键移动高亮，Enter 选中，Escape 收起左栏 */
/** 左栏键盘导航目标列表：跳过折叠分组内的会话（搜索时忽略折叠态） */
function sidebarKeyList() {
  const searching = !!(document.getElementById('sessionSidebarSearch')?.value || '').trim();
  return getVisibleSessions(
    sidebarState.filteredSessions,
    sidebarState.sortMode === SIDEBAR_SORT_RECENT && !searching
  );
}

function handleSidebarKeydown(e) {
  const list = sidebarKeyList();
  const len = list.length;
  if (len === 0) {
    if (e.key === 'Escape') collapseSidebar();
    return;
  }

  switch (e.key) {
    case 'ArrowDown':
      e.preventDefault();
      sidebarState.highlightIndex = Math.min(sidebarState.highlightIndex + 1, len - 1);
      renderSidebarList();
      scrollHighlightedIntoView(document.getElementById('sessionSidebarList'));
      break;
    case 'ArrowUp':
      e.preventDefault();
      sidebarState.highlightIndex = Math.max(sidebarState.highlightIndex - 1, 0);
      renderSidebarList();
      scrollHighlightedIntoView(document.getElementById('sessionSidebarList'));
      break;
    case 'Enter':
      e.preventDefault();
      if (sidebarState.highlightIndex >= 0 && sidebarState.highlightIndex < len) {
        handleSidebarSelectSession(list[sidebarState.highlightIndex].id);
      }
      break;
    case 'Escape':
      e.preventDefault();
      collapseSidebar();
      break;
  }
}

function updateSidebarSearchClear() {
  const input = document.getElementById('sessionSidebarSearch');
  const clearBtn = document.getElementById('sessionSidebarSearchClear');
  if (clearBtn && input) {
    clearBtn.style.display = input.value ? 'flex' : 'none';
  }
}

/** 左栏宽度拖拽：把手在面板右缘，向右拖变宽，松手后持久化 */
function setupSidebarGrip() {
  const sidebar = document.getElementById('sessionSidebar');
  const grip = document.getElementById('sessionSidebarGrip');
  if (!sidebar || !grip) return;

  grip.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarState.width;
    sidebar.classList.add('resizing');

    function onMove(ev) {
      const w = clampSidebarWidth(startW + (ev.clientX - startX));
      sidebarState.width = w;
      sidebar.style.setProperty('--session-sidebar-width', `${w}px`);
      // 停靠条让位量跟随面板宽度实时变化
      updateSidebarOffsetVar();
    }
    function onUp() {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      sidebar.classList.remove('resizing');
      void persistSidebarState();
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}

/**
 * 窄屏自动回退：宽度跌破阈值时整条左栏隐藏；展开中的记 pendingRestore（不清除
 * 持久化偏好），宽度恢复后 applySidebarState 会按偏好自动重新展开。
 */
function setupSidebarResizeObserver() {
  const mainRow = document.getElementById('mainRow');
  if (!mainRow || typeof ResizeObserver === 'undefined') return;
  const ro = new ResizeObserver(() => {
    // 使用 requestAnimationFrame 避免 ResizeObserver loop 错误
    requestAnimationFrame(() => {
      const narrow = isSidebarNarrow();
      if (narrow === sidebarState.narrow) return;
      if (narrow && sidebarState.expanded) {
        sidebarState.pendingRestore = true;
      } else if (!narrow && sidebarState.pendingRestore) {
        sidebarState.pendingRestore = false;
      }
      applySidebarState();
      if (!narrow && sidebarState.expanded) refreshSidebarView();
    });
  });
  ro.observe(mainRow);
}

/** 归档面板返回：按宽度决定落点 —— 宽屏展开左栏，窄屏打开全屏会话列表（兜底） */
function returnToSessionListView() {
  if (isSidebarNarrow()) {
    void openDropdown();
  } else {
    expandSidebar();
  }
}

/** 初始化左侧纵向会话栏（幂等：renderSessionTabs 会被反复调用） */
async function initSessionSidebar() {
  if (sidebarState.inited) return;
  const sidebar = document.getElementById('sessionSidebar');
  if (!sidebar) return;
  sidebarState.inited = true;

  // 恢复持久化偏好
  try {
    const saved = await chrome.storage.local.get([STORAGE_SIDEBAR_EXPANDED, STORAGE_SIDEBAR_WIDTH, STORAGE_SIDEBAR_SORT]);
    sidebarState.expanded = saved[STORAGE_SIDEBAR_EXPANDED] === true;
    if (typeof saved[STORAGE_SIDEBAR_WIDTH] === 'number') {
      sidebarState.width = clampSidebarWidth(saved[STORAGE_SIDEBAR_WIDTH]);
    }
    if (saved[STORAGE_SIDEBAR_SORT] === SIDEBAR_SORT_RECENT || saved[STORAGE_SIDEBAR_SORT] === SIDEBAR_SORT_MANUAL) {
      sidebarState.sortMode = saved[STORAGE_SIDEBAR_SORT];
    }
  } catch { /* 读取失败用默认值 */ }
  await loadCollapsedGroups();
  applySidebarSortButtons();

  // 启动即窄屏：挂起展开偏好，等宽度恢复后自动补展开
  if (isSidebarNarrow() && sidebarState.expanded) {
    sidebarState.pendingRestore = true;
  }
  applySidebarState();
  // 首帧渲染可能早于本次 init 完成（那时还没有 .expanded，refreshSidebarView 会直接返回）。
  // 恢复展开偏好后补一次列表渲染，避免首屏左栏空白，直到下一次列表刷新才出现内容。
  refreshSidebarView();

  // 标签栏左端切换图标
  document.getElementById('sessionSidebarToggle')?.addEventListener('click', () => toggleSidebarOrOverlay());
  // 当前会话标题栏右侧的会话内搜索入口
  document.getElementById('chatSessionBarSearch')?.addEventListener('click', () => { openSessionFind(); });
  // 当前会话标题栏右侧的会话文件产物入口（点击切换抽屉开合）
  document.getElementById('chatSessionBarFiles')?.addEventListener('click', () => {
    if (isSessionArtifactsPanelOpen()) closeSessionArtifactsPanel();
    else openSessionArtifactsPanel();
  });

  // 展开面板
  document.getElementById('sessionSidebarAdd')?.addEventListener('click', () => { void newSession(); });
  document.getElementById('sessionSidebarCollapse')?.addEventListener('click', () => collapseSidebar());
  document.querySelectorAll('.session-sidebar-sort-btn').forEach((btn) => {
    btn.addEventListener('click', () => setSidebarSortMode(btn.dataset.mode));
  });
  document.getElementById('sessionSidebarArchiveEntry')?.addEventListener('click', () => { void openArchivePanel(); });
  document.getElementById('sessionSidebarCloseAll')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    await handleCloseAllSessions();
  });

  const searchInput = document.getElementById('sessionSidebarSearch');
  const clearBtn = document.getElementById('sessionSidebarSearchClear');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      updateSidebarSearchClear();
      filterSidebarSessions(searchInput.value);
    });
    searchInput.addEventListener('keydown', (e) => { handleSidebarKeydown(e); });
  }
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      if (!searchInput) return;
      searchInput.value = '';
      updateSidebarSearchClear();
      filterSidebarSessions('');
      searchInput.focus();
    });
  }

  setupSidebarGrip();
  setupSidebarResizeObserver();
  // rail / 面板底部的归档计数徽标与下拉入口同源
  void refreshArchiveEntryCount();
}

// ==================== 标签悬停浮层（完整标题 + 会话内搜索入口） ====================
// 标签栏模式下会话标题受 max-width 截断，悬停展示完整标题并在右侧给出搜索入口；
// 侧边栏展开模式下由常驻的 #chatSessionBar 承担同样职责，两者互斥不叠加。
const TAB_HOVER_SHOW_MS = 260;
const TAB_HOVER_HIDE_MS = 180;
const SEARCH_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
const FILES_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg>';

let tabHoverEl = null;
let tabHoverSessionId = '';
let tabHoverTimer = null;
let tabHoverHideTimer = null;
let tabHoverDocBound = false;

function ensureTabHoverDocBinding() {
  if (tabHoverDocBound) return;
  tabHoverDocBound = true;
  window.addEventListener('resize', hideTabHoverCard);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideTabHoverCard();
  });
  // 当前会话文件产物徽标完成校验后，同步悬停浮层里的计数
  document.addEventListener('session-artifacts-badge-updated', (e) => {
    if (!tabHoverEl || !tabHoverEl.classList.contains('show')) return;
    if (tabHoverSessionId && e.detail?.sessionId === tabHoverSessionId) {
      setTabHoverFilesCount(e.detail.count);
    }
  });
}

function setTabHoverFilesCount(count) {
  if (!tabHoverEl) return;
  const filesBtn = tabHoverEl.querySelector('.session-tab-hover-files');
  const badgeEl = tabHoverEl.querySelector('.session-tab-hover-badge');
  const hasCount = Number.isFinite(count) && count > 0;
  if (badgeEl) {
    badgeEl.textContent = hasCount ? (count > 99 ? '99+' : String(count)) : '';
    badgeEl.style.display = hasCount ? '' : 'none';
  }
  if (filesBtn) {
    const title = hasCount ? t('sessionArtifacts.entryTitleCount', { count }) : t('session.sessionFilesTitle');
    filesBtn.title = title;
    filesBtn.setAttribute('aria-label', title);
  }
}

function refreshTabHoverFilesCount(session) {
  const sid = session?.id;
  if (!sid) return;
  setTabHoverFilesCount(null);
  if (sid === (state.activeSessionId || '')) {
    // 当前会话使用与标题栏徽标同一份已校验计数；未校验时先隐藏，校验完成事件会再同步
    const count = getActiveSessionArtifactsCount();
    if (count != null) setTabHoverFilesCount(count);
    return;
  }
  const stamp = `${session.messageCount ?? ''}:${session.updatedAt || ''}`;
  void fetchSessionArtifactsCount(sid, stamp).then((count) => {
    if (!tabHoverEl || !tabHoverEl.classList.contains('show') || tabHoverSessionId !== sid) return;
    setTabHoverFilesCount(count);
  });
}

function ensureTabHoverCard() {
  if (tabHoverEl || typeof document === 'undefined') return tabHoverEl;
  tabHoverEl = document.createElement('div');
  tabHoverEl.className = 'session-tab-hover-card';

  const titleEl = document.createElement('span');
  titleEl.className = 'session-tab-hover-title';

  const searchBtn = document.createElement('button');
  searchBtn.type = 'button';
  searchBtn.className = 'session-tab-hover-search';
  searchBtn.title = t('session.findInSessionTitle');
  searchBtn.setAttribute('aria-label', t('session.findInSessionTitle'));
  searchBtn.innerHTML = SEARCH_ICON_SVG;
  searchBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const sid = tabHoverSessionId;
    hideTabHoverCard();
    if (sid) void searchInSession(sid);
  });

  const filesBtn = document.createElement('button');
  filesBtn.type = 'button';
  filesBtn.className = 'session-tab-hover-files';
  filesBtn.title = t('session.sessionFilesTitle');
  filesBtn.setAttribute('aria-label', t('session.sessionFilesTitle'));
  filesBtn.innerHTML = `${FILES_ICON_SVG}<span class="chat-session-bar-badge session-tab-hover-badge" style="display:none;"></span>`;
  filesBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const sid = tabHoverSessionId;
    hideTabHoverCard();
    if (sid) void openArtifactsInSession(sid);
  });

  tabHoverEl.appendChild(titleEl);
  tabHoverEl.appendChild(searchBtn);
  tabHoverEl.appendChild(filesBtn);
  tabHoverEl.addEventListener('mouseenter', cancelTabHoverHide);
  tabHoverEl.addEventListener('mouseleave', scheduleTabHoverHide);
  document.body.appendChild(tabHoverEl);
  ensureTabHoverDocBinding();
  return tabHoverEl;
}

function cancelTabHoverHide() {
  if (tabHoverHideTimer) {
    clearTimeout(tabHoverHideTimer);
    tabHoverHideTimer = null;
  }
}

function cancelTabHoverTimers() {
  cancelTabHoverHide();
  if (tabHoverTimer) {
    clearTimeout(tabHoverTimer);
    tabHoverTimer = null;
  }
}

function scheduleTabHoverShow(tab, session) {
  if (!ensureTabHoverCard()) return;
  cancelTabHoverTimers();
  // 悬停意图延迟：快速划过标签不弹出
  tabHoverTimer = setTimeout(() => {
    tabHoverTimer = null;
    showTabHoverCard(tab, session);
  }, TAB_HOVER_SHOW_MS);
}

function scheduleTabHoverHide() {
  if (tabHoverHideTimer) return;
  // 留出鼠标从标签移到浮层（去点搜索按钮）的过渡时间
  tabHoverHideTimer = setTimeout(() => {
    tabHoverHideTimer = null;
    hideTabHoverCard();
  }, TAB_HOVER_HIDE_MS);
}

function showTabHoverCard(tab, session) {
  if (!tabHoverEl || !tab || !session || !tab.isConnected) return;
  tabHoverSessionId = session.id;
  const titleEl = tabHoverEl.querySelector('.session-tab-hover-title');
  if (titleEl) titleEl.textContent = session.title || t('session.newSession');
  if (session.id === state.activeSessionId) syncSessionFilesBadge();
  refreshTabHoverFilesCount(session);
  tabHoverEl.classList.add('show');
  const rect = tab.getBoundingClientRect();
  const cardRect = tabHoverEl.getBoundingClientRect();
  const margin = 8;
  const maxLeft = window.innerWidth - cardRect.width - margin;
  const left = Math.max(margin, Math.min(rect.left, maxLeft));
  let top = rect.bottom + 4;
  if (top + cardRect.height > window.innerHeight - margin) {
    top = Math.max(margin, rect.top - cardRect.height - 4);
  }
  tabHoverEl.style.left = `${Math.round(left)}px`;
  tabHoverEl.style.top = `${Math.round(top)}px`;
}

function hideTabHoverCard() {
  cancelTabHoverTimers();
  if (tabHoverEl) tabHoverEl.classList.remove('show');
  tabHoverSessionId = '';
}

/** 从指定会话的悬停浮层触发会话内查找：非当前会话先切换再打开 */
async function searchInSession(sessionId) {
  if (!sessionId) return;
  if (sessionId !== state.activeSessionId) {
    if (isSwitching) return;
    isSwitching = true;
    try {
      await handleSessionSwitch(sessionId);
    } finally {
      isSwitching = false;
    }
    if (state.activeSessionId !== sessionId) return;
  }
  openSessionFind();
}

/** 从指定会话的悬停浮层触发会话文件产物抽屉：非当前会话先切换再打开 */
async function openArtifactsInSession(sessionId) {
  if (!sessionId) return;
  if (sessionId !== state.activeSessionId) {
    if (isSwitching) return;
    isSwitching = true;
    try {
      await handleSessionSwitch(sessionId);
    } finally {
      isSwitching = false;
    }
    if (state.activeSessionId !== sessionId) return;
  }
  openSessionArtifactsPanel();
}

// ==================== 自定义确认弹窗 ====================

function showCustomConfirm(message, title) {
  return new Promise((resolve) => {
    const modal = document.getElementById('sessionDeleteModal');
    const titleEl = document.getElementById('sessionDeleteTitle');
    const messageEl = document.getElementById('sessionDeleteMessage');
    const confirmBtn = document.getElementById('sessionDeleteConfirmBtn');
    const cancelBtn = document.getElementById('sessionDeleteCancelBtn');
    const closeBtn = document.getElementById('sessionDeleteCloseBtn');

    if (!modal || !messageEl) {
      resolve(false);
      return;
    }

    // 弹窗被多种确认复用（删除 / 清空回收站 / 彻底删除），标题必须跟着调用方走
    if (titleEl && title) titleEl.textContent = title;
    messageEl.textContent = message;

    const cleanup = () => {
      modal.classList.remove('show');
      confirmBtn.removeEventListener('click', onConfirm);
      cancelBtn.removeEventListener('click', onCancel);
      closeBtn.removeEventListener('click', onCancel);
    };

    const onConfirm = () => {
      cleanup();
      resolve(true);
    };

    const onCancel = () => {
      cleanup();
      resolve(false);
    };

    confirmBtn.addEventListener('click', onConfirm);
    cancelBtn.addEventListener('click', onCancel);
    closeBtn.addEventListener('click', onCancel);

    modal.classList.add('show');
  });
}

// ==================== 收纳箱（归档区 + 回收站） ====================
//
// 归档 = 打 archivedAt，永久保留、随时恢复；回收站 = 打 deletedAt，保留 30 天后自动清理。
// 两者都是“移出视野”的会话，共用一个面板的两个 Tab，避免底部入口越堆越多。

/** 当前 Tab：'archive' | 'trash' */
let storageTab = 'archive';
/** 归档面板列表缓存（仅用于计数徽标与测试断言） */
let archivedListCache = [];
/** 回收站列表缓存 */
let trashedListCache = [];
/** 收纳箱搜索词（两个 Tab 共用输入框） */
let archiveSearchText = '';
/** 收纳箱面板与入口是否已绑事件（renderSessionTabs 反复调用，只能绑一次） */
let archivePanelInited = false;

/**
 * 归档一个会话（唯一入口：标签右键菜单、会话列表行操作都走这里）。
 * 当前会话被归档后必须切走 —— 标签栏与会话列表都已过滤归档会话，
 * 停在归档会话上等于把用户困在一个列表里看不见的会话上。
 */
async function archiveSessionFlow(sessionId) {
  if (!sessionId) return;
  const check = isSessionArchivable(sessionId);
  if (!check.ok) {
    if (check.reason === 'running') showToast(t('session.archiveBusyRunning'), 'warning');
    else if (check.reason === 'queued') showToast(t('session.archiveBusyQueued'), 'warning');
    return;
  }

  const wasActive = sessionId === state.activeSessionId;
  const res = await archiveSession(sessionId);
  if (!res?.ok) {
    if (res?.reason === 'running') showToast(t('session.archiveBusyRunning'), 'warning');
    else if (res?.reason === 'queued') showToast(t('session.archiveBusyQueued'), 'warning');
    else showToast(t('session.operationFailed', { message: res?.reason || 'unknown' }), 'error');
    return;
  }

  // 停靠条等外部 UI 同步移除该会话条目
  document.dispatchEvent(new CustomEvent('session-archived', { detail: { sessionId } }));

  if (wasActive) {
    await switchAwayFromArchived(sessionId);
  } else {
    const sessionsData = await loadSessions();
    state.sessions = sessionsData.list;
    renderSessionTabs(sessionsData);
  }

  await refreshArchiveEntryCount();
  showToast(t('session.archived'), 'info');
}

/**
 * 归档掉当前会话后把面板切到剩余会话里最近更新的一个；一个都没有就新建一个空会话。
 * 不复用 newSession()：那条路径会先 saveCurrentSession()，把内存态写回刚归档的会话。
 */
async function switchAwayFromArchived(archivedId) {
  const sessionsData = await loadSessions();
  const remaining = sortByUpdatedAt([...sessionsData.list]).filter((s) => s.id !== archivedId);
  if (remaining.length > 0) {
    await handleSessionSwitch(remaining[0].id);
    return;
  }
  // createSession 内部会把 DB 的 activeSessionId 指向新会话，再用 reloadAfterDelete 水合面板状态
  await createSession();
  await reloadAfterDelete();
}

/** 刷新收纳箱入口计数：文字入口只显示「收纳箱」，不展示数量（数量会随语言切换丢失） */
async function refreshArchiveEntryCount() {
  const labelEls = ['sessionArchiveEntryLabel', 'sessionSidebarArchiveLabel']
    .map((id) => document.getElementById(id));
  if (!labelEls.some(Boolean)) return;
  let archived = [];
  let trashed = [];
  try {
    [archived, trashed] = await Promise.all([loadArchivedSessions(), loadTrashedSessions()]);
  } catch (e) {
    logger.warn('[SessionManager] refresh storage entry failed:', e?.message || e);
    return;
  }
  archivedListCache = archived;
  trashedListCache = trashed;
  // 归档 / 回收站条目数变化会改变三点按钮的显隐条件（溢出 ∥ 有归档 ∥ 有删除）
  archivedCountForMoreBtn = archived.length + trashed.length;
  const scrollContainer = document.getElementById('sessionTabsScroll');
  if (scrollContainer) checkOverflow(scrollContainer);
  const labelText = t('session.archiveEntry');
  labelEls.forEach((el) => { if (el) el.textContent = labelText; });
}

/** 打开收纳箱面板（覆盖在会话列表面板之上） */
async function openArchivePanel() {
  const panel = document.getElementById('sessionArchivePanel');
  if (!panel) return;
  initArchivePanel();
  archiveSearchText = '';
  const searchInput = document.getElementById('sessionArchiveSearch');
  if (searchInput) searchInput.value = '';
  updateArchiveSearchClear();
  setStorageTab(storageTab);
  // 打开面板时顺手清理过期条目（后台闹钟之外的懒清理兜底），清完再渲染
  try { await purgeExpiredTrash(); } catch { /* 清理失败不阻断面板打开 */ }
  await renderArchiveList();
  panel.classList.add('show');
  // 全屏面板不叠两层：会话列表面板先收起，返回时再拉起来
  closeDropdown();
}

/** 切换「归档 / 回收站」Tab，并同步搜索框占位、空态与底部提示 */
function setStorageTab(tab) {
  storageTab = tab === 'trash' ? 'trash' : 'archive';
  const isTrash = storageTab === 'trash';

  const archiveTabBtn = document.getElementById('sessionStorageTabArchive');
  const trashTabBtn = document.getElementById('sessionStorageTabTrash');
  if (archiveTabBtn) archiveTabBtn.classList.toggle('active', !isTrash);
  if (trashTabBtn) trashTabBtn.classList.toggle('active', isTrash);

  const searchInput = document.getElementById('sessionArchiveSearch');
  if (searchInput) {
    searchInput.placeholder = isTrash
      ? t('session.trashSearchPlaceholder')
      : t('session.archiveSearchPlaceholder');
  }

  const hintEl = document.getElementById('sessionStorageHint');
  if (hintEl) {
    hintEl.textContent = isTrash
      ? t('session.trashHint', { days: TRASH_RETENTION_DAYS })
      : t('session.archiveHint');
  }

  const clearBtn = document.getElementById('sessionTrashClearBtn');
  if (clearBtn) clearBtn.style.display = isTrash ? 'inline-flex' : 'none';
}

function closeArchivePanel() {
  const panel = document.getElementById('sessionArchivePanel');
  if (panel) panel.classList.remove('show');
}

function updateArchiveSearchClear() {
  const clearBtn = document.getElementById('sessionArchiveSearchClear');
  if (clearBtn) clearBtn.style.display = archiveSearchText ? 'flex' : 'none';
}

/** 按当前 Tab 渲染收纳箱列表（输入框搜索两个 Tab 共用） */
async function renderArchiveList() {
  const archiveListEl = document.getElementById('sessionArchiveList');
  const trashListEl = document.getElementById('sessionTrashList');
  const isTrash = storageTab === 'trash';
  if (archiveListEl) archiveListEl.style.display = isTrash ? 'none' : '';
  if (trashListEl) trashListEl.style.display = isTrash ? '' : 'none';
  if (isTrash) return renderTrashList();
  return renderArchivedList();
}

/** 渲染归档列表（按归档时间分组，复用会话列表的时间分组键） */
async function renderArchivedList() {
  const listEl = document.getElementById('sessionArchiveList');
  if (!listEl) return;
  const all = await loadArchivedSessions();
  archivedListCache = all;

  const keyword = archiveSearchText.trim().toLowerCase();
  const filtered = keyword
    ? all.filter((s) => (s.title || '').toLowerCase().includes(keyword))
    : all;

  listEl.innerHTML = '';

  if (filtered.length === 0) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'session-dropdown-empty';
    emptyEl.textContent = keyword ? t('session.archiveNoMatch') : t('session.archiveEmpty');
    listEl.appendChild(emptyEl);
    return;
  }

  const groupLabels = {
    today: t('session.today'),
    yesterday: t('session.yesterday'),
    last7Days: t('session.last7Days'),
    earlier: t('session.earlier'),
  };

  let lastGroup = null;
  filtered.forEach((session) => {
    const group = getTimeGroupKey(session.archivedAt);
    if (group !== lastGroup) {
      lastGroup = group;
      const header = document.createElement('div');
      header.className = 'session-dropdown-group-header';
      const label = document.createElement('span');
      label.textContent = groupLabels[group] || group;
      header.appendChild(label);
      listEl.appendChild(header);
    }
    listEl.appendChild(createArchivedItem(session));
  });
}

/** 归档行：点行 = 恢复并进入会话；右侧两个按钮 = 恢复 / 彻底删除 */
function createArchivedItem(session) {
  const item = document.createElement('div');
  item.className = 'session-dropdown-item session-archive-item';
  item.dataset.sessionId = session.id;
  item.title = session.title || t('session.newSession');

  const iconSpan = document.createElement('span');
  iconSpan.className = 'session-dropdown-item-icon';
  iconSpan.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>';
  item.appendChild(iconSpan);

  const titleSpan = document.createElement('span');
  titleSpan.className = 'session-dropdown-item-title';
  titleSpan.textContent = session.title || t('session.newSession');
  item.appendChild(titleSpan);

  const timeSpan = document.createElement('span');
  timeSpan.className = 'session-dropdown-item-time';
  timeSpan.textContent = t('session.archivedAt', { time: formatSessionTime(session.archivedAt) });
  item.appendChild(timeSpan);

  const actionsWrapper = document.createElement('span');
  actionsWrapper.className = 'session-dropdown-item-actions';

  const restoreBtn = document.createElement('span');
  restoreBtn.className = 'session-dropdown-item-restore';
  restoreBtn.title = t('session.restoreTitle');
  restoreBtn.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>';
  restoreBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    await restoreArchivedFlow(session.id);
  });
  actionsWrapper.appendChild(restoreBtn);

  const deleteBtn = document.createElement('span');
  deleteBtn.className = 'session-dropdown-item-delete';
  deleteBtn.title = t('session.deleteForever');
  deleteBtn.innerHTML = '&#10005;';
  deleteBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    await deleteArchivedFlow(session);
  });
  actionsWrapper.appendChild(deleteBtn);

  item.appendChild(actionsWrapper);

  item.addEventListener('click', async () => {
    await restoreArchivedFlow(session.id, { enter: true });
  });
  return item;
}

/** 回收站剩余天数（向上取整到天，最少 0） */
function trashRemainingDays(deletedAt) {
  const ts = new Date(deletedAt || 0).getTime();
  if (!Number.isFinite(ts)) return TRASH_RETENTION_DAYS;
  const elapsed = Math.max(0, Date.now() - ts);
  return Math.max(0, TRASH_RETENTION_DAYS - Math.floor(elapsed / (24 * 60 * 60 * 1000)));
}

/** 渲染回收站列表（按删除时间倒序，直接平铺不分组） */
async function renderTrashList() {
  const listEl = document.getElementById('sessionTrashList');
  if (!listEl) return;
  const all = await loadTrashedSessions();
  trashedListCache = all;

  const keyword = archiveSearchText.trim().toLowerCase();
  const filtered = keyword
    ? all.filter((s) => (s.title || '').toLowerCase().includes(keyword))
    : all;

  listEl.innerHTML = '';

  const clearBtn = document.getElementById('sessionTrashClearBtn');
  if (clearBtn) {
    clearBtn.style.display = 'inline-flex';
    clearBtn.disabled = all.length === 0;
  }

  if (filtered.length === 0) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'session-dropdown-empty';
    emptyEl.textContent = keyword ? t('session.trashNoMatch') : t('session.trashEmpty');
    listEl.appendChild(emptyEl);
    return;
  }

  filtered.forEach((session) => listEl.appendChild(createTrashedItem(session)));
}

/** 回收站行：点行 = 恢复并进入会话；右侧两个按钮 = 恢复 / 彻底删除 */
function createTrashedItem(session) {
  const item = document.createElement('div');
  item.className = 'session-dropdown-item session-archive-item';
  item.dataset.sessionId = session.id;
  item.title = session.title || t('session.newSession');

  const iconSpan = document.createElement('span');
  iconSpan.className = 'session-dropdown-item-icon';
  iconSpan.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
  item.appendChild(iconSpan);

  const titleSpan = document.createElement('span');
  titleSpan.className = 'session-dropdown-item-title';
  titleSpan.textContent = session.title || t('session.newSession');
  item.appendChild(titleSpan);

  const days = trashRemainingDays(session.deletedAt);
  const timeSpan = document.createElement('span');
  timeSpan.className = 'session-dropdown-item-time';
  timeSpan.textContent = `${t('session.trashDeletedAt', { time: formatSessionTime(session.deletedAt) })} · ${
    days <= 0 ? t('session.trashExpiringToday') : t('session.trashRemaining', { days })
  }`;
  item.appendChild(timeSpan);

  const actionsWrapper = document.createElement('span');
  actionsWrapper.className = 'session-dropdown-item-actions';

  const restoreBtn = document.createElement('span');
  restoreBtn.className = 'session-dropdown-item-restore';
  restoreBtn.title = t('session.restoreTitle');
  restoreBtn.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>';
  restoreBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    await restoreTrashedFlow(session.id);
  });
  actionsWrapper.appendChild(restoreBtn);

  const deleteBtn = document.createElement('span');
  deleteBtn.className = 'session-dropdown-item-delete';
  deleteBtn.title = t('session.deleteForever');
  deleteBtn.innerHTML = '&#10005;';
  deleteBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    await deleteTrashedFlow(session);
  });
  actionsWrapper.appendChild(deleteBtn);

  item.appendChild(actionsWrapper);

  item.addEventListener('click', async () => {
    await restoreTrashedFlow(session.id, { enter: true });
  });
  return item;
}

/** 从回收站恢复；enter=true 表示恢复后直接进入该会话 */
async function restoreTrashedFlow(sessionId, { enter = false } = {}) {
  const restored = await restoreTrashedSession(sessionId);
  if (!restored) {
    showToast(t('session.operationFailed', { message: 'not found' }), 'error');
    await renderArchiveList();
    return;
  }
  const sessionsData = await loadSessions();
  state.sessions = sessionsData.list;
  const target = sessionsData.list.find((s) => s.id === sessionId);
  const title = target?.title || t('session.newSession');

  closeArchivePanel();
  await renderArchiveList();
  await refreshArchiveEntryCount();
  // 其它入口（停靠条 / 会话列表）同步一次恢复结果
  document.dispatchEvent(new CustomEvent('session-restored', { detail: { sessionId } }));

  if (enter) {
    await handleSessionSwitch(sessionId);
  } else {
    renderSessionTabs(sessionsData);
  }
  showToast(t('session.trashRestored', { title }), 'success');
}

/** 彻底删除回收站中的单个会话（二次确认） */
async function deleteTrashedFlow(session) {
  const title = session.title || t('session.newSession');
  const confirmed = await showCustomConfirm(
    t('session.confirmDeleteForeverMessage', { title }),
    t('session.confirmDeleteForeverTitle')
  );
  if (!confirmed) return;

  await deleteTrashedSession(session.id);
  await renderArchiveList();
  await refreshArchiveEntryCount();
  document.dispatchEvent(new CustomEvent('session-deleted', { detail: { sessionId: session.id } }));
  showToast(t('session.trashDeleted', { title }), 'success');
}

/** 清空回收站（逐个走彻底删除链路，避免绕过清理） */
async function clearTrashFlow() {
  const list = await loadTrashedSessions();
  if (list.length === 0) return;
  const confirmed = await showCustomConfirm(
    t('session.confirmClearTrashMessage', { count: list.length }),
    t('session.confirmClearTrashTitle')
  );
  if (!confirmed) return;

  for (const session of list) {
    await deleteTrashedSession(session.id);
    document.dispatchEvent(new CustomEvent('session-deleted', { detail: { sessionId: session.id } }));
  }
  await renderArchiveList();
  await refreshArchiveEntryCount();
  showToast(t('session.trashCleared'), 'success');
}

/** 恢复归档会话；enter=true 表示恢复后直接进入该会话 */
async function restoreArchivedFlow(sessionId, { enter = false } = {}) {
  const restored = await restoreSession(sessionId);
  if (!restored) {
    showToast(t('session.operationFailed', { message: 'not found' }), 'error');
    await renderArchiveList();
    return;
  }
  const sessionsData = await loadSessions();
  state.sessions = sessionsData.list;
  const target = sessionsData.list.find((s) => s.id === sessionId);
  const title = target?.title || t('session.newSession');

  closeArchivePanel();
  await renderArchiveList();
  await refreshArchiveEntryCount();

  if (enter) {
    await handleSessionSwitch(sessionId);
  } else {
    renderSessionTabs(sessionsData);
  }
  showToast(t('session.archivedRestored', { title }), 'success');
}

/** 彻底删除归档会话（走与普通删除同一条清理路径，必须二次确认） */
async function deleteArchivedFlow(session) {
  const title = session.title || t('session.newSession');
  const confirmed = await showCustomConfirm(
    t('session.confirmDeleteForeverMessage', { title }),
    t('session.confirmDeleteForeverTitle')
  );
  if (!confirmed) return;

  await deleteArchivedSession(session.id);
  await renderArchiveList();
  await refreshArchiveEntryCount();
  document.dispatchEvent(new CustomEvent('session-deleted', { detail: { sessionId: session.id } }));
  showToast(t('session.archiveDeleted', { title }), 'success');
}

/** 绑定归档面板与入口事件（幂等） */
function initArchivePanel() {
  if (archivePanelInited) return;
  const panel = document.getElementById('sessionArchivePanel');
  const entry = document.getElementById('sessionArchiveEntry');
  if (!panel || !entry) return;
  archivePanelInited = true;

  entry.addEventListener('click', () => { void openArchivePanel(); });

  // 返回会话列表（保留两层之间的连续性，而不是直接关掉全部）
  const backBtn = document.getElementById('sessionArchiveBackBtn');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      closeArchivePanel();
      returnToSessionListView();
    });
  }
  const closeBtn = document.getElementById('sessionArchiveCloseBtn');
  if (closeBtn) closeBtn.addEventListener('click', () => closeArchivePanel());

  // 「归档 / 回收站」两个 Tab
  const archiveTabBtn = document.getElementById('sessionStorageTabArchive');
  const trashTabBtn = document.getElementById('sessionStorageTabTrash');
  if (archiveTabBtn) {
    archiveTabBtn.addEventListener('click', () => {
      if (storageTab === 'archive') return;
      archiveSearchText = '';
      const input = document.getElementById('sessionArchiveSearch');
      if (input) input.value = '';
      updateArchiveSearchClear();
      setStorageTab('archive');
      void renderArchiveList();
    });
  }
  if (trashTabBtn) {
    trashTabBtn.addEventListener('click', () => {
      if (storageTab === 'trash') return;
      archiveSearchText = '';
      const input = document.getElementById('sessionArchiveSearch');
      if (input) input.value = '';
      updateArchiveSearchClear();
      setStorageTab('trash');
      void purgeExpiredTrash()
        .catch(() => {})
        .then(() => renderArchiveList());
    });
  }

  const trashClearBtn = document.getElementById('sessionTrashClearBtn');
  if (trashClearBtn) {
    trashClearBtn.addEventListener('click', () => { void clearTrashFlow(); });
  }

  const searchInput = document.getElementById('sessionArchiveSearch');
  const clearBtn = document.getElementById('sessionArchiveSearchClear');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      archiveSearchText = searchInput.value;
      updateArchiveSearchClear();
      void renderArchiveList();
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeArchivePanel();
        returnToSessionListView();
      }
    });
  }
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      if (!searchInput) return;
      searchInput.value = '';
      archiveSearchText = '';
      updateArchiveSearchClear();
      void renderArchiveList();
      searchInput.focus();
    });
  }

  // 归档 / 删除 / 恢复发生在别处（右键菜单、会话列表行操作）时，面板开着就同步刷新
  document.addEventListener('session-archived', () => {
    if (panel.classList.contains('show')) void renderArchiveList();
  });
  document.addEventListener('session-deleted', () => {
    if (panel.classList.contains('show')) void renderArchiveList();
  });
  document.addEventListener('session-restored', () => {
    if (panel.classList.contains('show')) void renderArchiveList();
  });
}

// ==================== 会话切换 ====================

// 切换进行中标志：防止快速连点并发执行 switchToSession（乐观高亮的配套防护）
let isSwitching = false;

/** 等 DOM 重建完成再定位：与收藏 / 搜索定位同一等待口径 */
const FOCUS_SETTLE_MS = 500;

/**
 * 恢复该会话上次离开时的滚动位置。
 * 只在调用方主动跳过内建恢复（skipScrollRestore）而定位又没成功时使用，
 * 否则视野会停在消息区最顶部，比不定位更突兀。
 */
function restoreSessionScroll(sessionId) {
  restoreChatScroll(sessionId)
    .catch(() => {})
    .finally(() => {
      // 滚动后要同步「滚动到底部」按钮状态，不然徽标停在旧值
      import('./chat-streaming.js')
        .then(({ updateScrollButtonState }) => updateScrollButtonState())
        .catch(() => {});
    });
}

/**
 * 定位到会话里的某一轮用户问题（失败则回落恢复上次滚动位置）。
 * 等期间用户已切走就不要动手，否则会把视野从用户新去的会话上抢回来。
 */
function scheduleMessageFocus(sessionId, messageId) {
  setTimeout(() => {
    if (state.activeSessionId !== sessionId) return;
    if (!focusMessageInView(messageId)) restoreSessionScroll(sessionId);
  }, FOCUS_SETTLE_MS);
}

/**
 * 处理会话切换
 * @param {string} sessionId - 目标会话
 * @param {{focusMessageId?: string|null}} [options] - 带上某条消息的 messageId 时，
 *   开完会话后滚到那条消息并高亮；不传则保持原有行为（恢复该会话上次滚动位置）。
 *   所有现有调用点都不传，行为完全不变。
 */
export async function handleSessionSwitch(sessionId, { focusMessageId = null } = {}) {
  // saveCurrentSession() 已在 switchToSession 内部调用，此处无需重复
  const previousSessionId = state.activeSessionId;
  const result = await switchToSession(sessionId);
  if (!result) return;

  // 并行化：loadSessions + chrome.storage.local 读取 + getAgent 彼此独立
  const agentToolsKey = `agentEnabledTools_${state.activeAgentId || 'default'}`;
  const agentMcpClosedKey = `agentMcpClosedServers_${state.activeAgentId || 'default'}`;
  const [sessionsData, mcpToolsResult, savedResult, agent] = await Promise.all([
    // 目标会话的完整历史已由 switchToSession 读入 state，这里只要列表摘要：
    // 再读一次整条大历史纯属重复 IO（长会话切换的主要卡顿源之一）。
    loadSessions({ withActiveHistory: false }),
    chrome.storage.local.get([agentMcpClosedKey, 'ragTools', 'ragToolsIntroduced']),
    chrome.storage.local.get([agentToolsKey, 'enabledTools']),
    state.activeAgentId ? getAgent(state.activeAgentId) : Promise.resolve(null),
  ]);

  state.sessions = sessionsData.list;
  state.activeSessionId = sessionId;

  // switchToSession 已设置 messageHistory/model/useTools/temperature/topP/activeAgentId
  // 此处只需处理 enabledTools（依赖 chrome.storage）
  const ragTools = mcpToolsResult.ragTools || [];
  // MCP 服务级关闭列表（deny-list：不在列表中 = 开放；新服务默认开放）
  state.mcpClosedServers = mcpToolsResult[agentMcpClosedKey] || [];
  const isAgentSpecific = !!savedResult[agentToolsKey];
  const savedTools = savedResult[agentToolsKey] || savedResult.enabledTools;
  // 空数组是用户的显式配置（全部禁用），不能被当作"未配置"而回落默认启用
  if (isAgentSpecific || (savedTools && savedTools.length > 0)) {
    // 常规工具（内置 + RAG）；MCP 已改为服务级开关，不再参与工具级勾选
    // 有效性全集含 RAG 静态全集：代理离线时知识库工具临时卸载不能丢用户勾选
    const validIds = getValidToolIdUniverse(ragTools);
    const existing = savedTools.filter(id => validIds.has(id));
    if (isAgentSpecific) {
      state.enabledTools = existing;
    } else {
      const added = BUILTIN_TOOLS.filter(t => t.enabled && t.id !== 'web_search' && !existing.includes(t.id)).map(t => t.id);
      state.enabledTools = [...existing, ...added];
    }
    // RAG 知识库工具一次性引入（首次默认启用，之后完全跟随用户勾选）
    const ragIntro = applyRagToolIntroduction(state.enabledTools, ragTools, mcpToolsResult.ragToolsIntroduced);
    state.enabledTools = ragIntro.tools;
    if (state.enabledTools.length !== savedTools.length) {
      chrome.storage.local.set({
        [agentToolsKey]: state.enabledTools,
        ...(ragIntro.migrated ? { ragToolsIntroduced: true } : {})
      });
    }
  } else {
    state.enabledTools = BUILTIN_TOOLS.filter(t => t.enabled && t.id !== 'web_search').map(t => t.id);
    // RAG 知识库工具（若已注册且未引入）：默认并入并固化配置
    const ragIntro = applyRagToolIntroduction(state.enabledTools, ragTools, mcpToolsResult.ragToolsIntroduced);
    state.enabledTools = ragIntro.tools;
    if (ragIntro.migrated) {
      chrome.storage.local.set({ ragToolsIntroduced: true, [agentToolsKey]: state.enabledTools });
    }
  }

  // 恢复当前 Agent 的工具限定列表与 MCP 服务排除列表
  state.activeAgentToolIds = agent ? agent.toolIds : null;
  state.activeAgentMcpExcludedServerIds = agent ? (agent.mcpExcludedServerIds ?? null) : null;

  document.dispatchEvent(new CustomEvent('session-switched', {
    // 要定位到具体消息时必须跳过内建的「150ms 恢复上次滚动位置」，
    // 否则我们刚滚过去的位置会在下一拍被它拽回去（收藏/搜索也是这么做的）
    detail: {
      sessionId,
      previousSessionId,
      ...(focusMessageId ? { skipScrollRestore: true } : {}),
    }
  }));

  // 用户已切回该会话查看，清除"完成待查看"标记
  clearSessionCompleted(sessionId);

  // 复用上方 Promise.all 已取的 sessionsData，避免 renderSessionTabs 内部重复全量读库
  renderSessionTabs(sessionsData);
  updateUIControls();
  renderAgentSelector();
  
  // 刷新收藏面板（会话切换后更新收藏列表和按钮状态）
  try {
    const { refreshBookmarkPanel, updateBookmarkButtons } = await import('./bookmark-panel.js');
    refreshBookmarkPanel();
    // 延迟更新按钮状态，确保 DOM 已渲染
    setTimeout(() => updateBookmarkButtons(), 100);
  } catch (e) {}
  
  // 如果工具弹窗打开，联动刷新
  const toolsPopupOverlay = document.getElementById('toolsPopupOverlay');
  if (toolsPopupOverlay && toolsPopupOverlay.classList.contains('show')) {
    renderToolsPopupList();
    updateCategoryBadges();
    updateToolsPopupTitle();
  }
  // 始终更新工具栏按钮
  updateToolsToggleState();

  if (focusMessageId) scheduleMessageFocus(sessionId, focusMessageId);
}

// ==================== 会话复制（对话分支） ====================

/**
 * 复制指定会话并切换到新会话
 * 用于两个入口：右键菜单、下拉列表项的复制按钮
 * @param {string} sourceSessionId - 源会话 ID
 * @param {string|null} [upToMessageId=null] - 消息级分叉点（含该消息），不传则完整复制
 */
export async function handleDuplicateSession(sourceSessionId, upToMessageId = null) {
  if (!sourceSessionId) return;
  try {
    const newSession = await duplicateSession(sourceSessionId, upToMessageId);
    // 复制完成后切换到新会话（handleSessionSwitch 会处理 state 更新、事件派发、UI 重新渲染）
    await handleSessionSwitch(newSession.id);
    showToast(upToMessageId ? t('session.forkedFrom', { title: newSession.title }) : t('session.forkedSession', { title: newSession.title }), 'success');
  } catch (err) {
    logger.error('[SessionUI] copy/forksession failed:', err);
    showToast(t('session.operationFailed', { message: err.message }), 'error');
  }
}

// ==================== UI 控件更新 ====================

/**
 * 更新 UI 控件（模型选择器等）
 */
function updateUIControls() {
  const modelDisplay = document.querySelector('.model-display');
  if (modelDisplay && state.currentModel) {
    modelDisplay.textContent = state.currentModel;
  }

  const toolsCheckbox = document.getElementById('enableToolsBtn');
  if (toolsCheckbox) {
    toolsCheckbox.checked = state.useTools;
  }

  const tempDisplay = document.getElementById('tempIconValue');
  if (tempDisplay && state.temperature !== undefined) {
    tempDisplay.textContent = state.temperature.toFixed(2);
  }
}

// ==================== 滚轮水平滚动 ====================

const wheelScrollBindings = new WeakSet();

function bindWheelScroll(el) {
  if (wheelScrollBindings.has(el)) return;
  wheelScrollBindings.add(el);

  el.addEventListener('wheel', (e) => {
    // 如果已经可以垂直滚动（内容没溢出），不做处理
    if (el.scrollWidth <= el.clientWidth) return;

    // 将垂直滚轮转换为水平滚动
    e.preventDefault();
    el.scrollLeft += e.deltaY;
  }, { passive: false });
}

// ==================== 自定义弹窗 ====================

/**
 * 显示会话重命名弹窗
 */
function showRenameModal(session) {
  const modal = document.getElementById('sessionRenameModal');
  const input = document.getElementById('sessionRenameInput');
  const confirmBtn = document.getElementById('sessionRenameConfirmBtn');
  const cancelBtn = document.getElementById('sessionRenameCancelBtn');
  const closeBtn = document.getElementById('sessionRenameCloseBtn');

  if (!modal || !input) return;

  input.value = session.title;

  const cleanup = () => {
    modal.classList.remove('show');
    confirmBtn.removeEventListener('click', onConfirm);
    cancelBtn.removeEventListener('click', onCancel);
    closeBtn.removeEventListener('click', onCancel);
  };

  const onConfirm = async () => {
    const newTitle = input.value.trim();
    if (newTitle && newTitle !== session.title) {
      await renameSession(session.id, newTitle);
      renderSessionTabs();
      // 刷新下拉列表
      const sessionsData = await loadSessions();
      state.sessions = sessionsData.list;
      state.activeSessionId = sessionsData.activeSessionId;
      filterDropdownSessions(document.getElementById('sessionDropdownSearch')?.value || '');
    }
    cleanup();
  };

  const onCancel = () => {
    cleanup();
  };

  confirmBtn.addEventListener('click', onConfirm);
  cancelBtn.addEventListener('click', onCancel);
  closeBtn.addEventListener('click', onCancel);

  // 回车键确认
  input.onkeydown = (e) => {
    if (e.key === 'Enter') {
      onConfirm();
    } else if (e.key === 'Escape') {
      onCancel();
    }
  };

  modal.classList.add('show');
  // 模态框显示后再聚焦
  setTimeout(() => {
    input.focus();
    input.select();
  }, 50);
}

/**
 * 显示会话删除确认弹窗
 */
function showDeleteModal(session, onDeleted) {
  const modal = document.getElementById('sessionDeleteModal');
  const titleEl = document.getElementById('sessionDeleteTitle');
  const messageEl = document.getElementById('sessionDeleteMessage');
  const confirmBtn = document.getElementById('sessionDeleteConfirmBtn');
  const cancelBtn = document.getElementById('sessionDeleteCancelBtn');
  const closeBtn = document.getElementById('sessionDeleteCloseBtn');

  if (!modal || !messageEl) return;

  if (titleEl) titleEl.textContent = t('session.confirmCloseTitle');
  messageEl.textContent = t('session.confirmCloseMessageWithTitle', {
    title: session.title,
    days: TRASH_RETENTION_DAYS,
  });

  const cleanup = () => {
    modal.classList.remove('show');
    confirmBtn.removeEventListener('click', onConfirm);
    cancelBtn.removeEventListener('click', onCancel);
    closeBtn.removeEventListener('click', onCancel);
  };

  const onConfirm = async () => {
    // 弹窗只对非空会话弹出，统一进回收站（30 天内可恢复）
    notifyDroppedJobs(await moveSessionToTrashCountingJobs(session.id));
    if (onDeleted) await onDeleted();
    cleanup();
  };

  const onCancel = () => {
    cleanup();
  };

  confirmBtn.addEventListener('click', onConfirm);
  cancelBtn.addEventListener('click', onCancel);
  closeBtn.addEventListener('click', onCancel);

  modal.classList.add('show');
  // 自动聚焦确认按钮，支持 Enter 键直接确认
  requestAnimationFrame(() => confirmBtn.focus());
}

/**
 * 显示右键菜单
 */
function showTabContextMenu(event, session) {
  const existingMenu = document.querySelector('.session-context-menu');
  if (existingMenu) existingMenu.remove();

  const menu = document.createElement('div');
  menu.className = 'session-context-menu';
  menu.style.left = event.clientX + 'px';
  menu.style.top = event.clientY + 'px';

  // 重命名
  const renameItem = createMenuItem(t('session.rename'), '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>', () => {
    menu.remove();
    showRenameModal(session);
  });
  menu.appendChild(renameItem);

  // 会话分叉（完整复制为分支）
  const duplicateItem = createMenuItem(t('session.duplicate'), '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M6 8.5v7"/><path d="M18 8.5c0 4-6 3.5-6 3.5"/></svg>', () => {
    menu.remove();
    handleDuplicateSession(session.id);
  });
  menu.appendChild(duplicateItem);

  // 归档会话（可逆：归档后从标签栏/会话列表消失，但消息与目录绑定全留着）
  const archiveItem = createMenuItem(t('session.archive'), '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>', async () => {
    menu.remove();
    await archiveSessionFlow(session.id);
  });
  menu.appendChild(archiveItem);

  // 删除会话（有内容进回收站保留 30 天；空会话无回收价值，直接物理删除）
  const deleteItem = createMenuItem(t('session.closeSession'), '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>', async () => {
    menu.remove();
    // 空会话直接删除，无需弹框确认
    if (isSessionEmpty(session)) {
      notifyDroppedJobs(await deleteSessionCountingJobs(session.id));
      await reloadAfterDelete();
      return;
    }
    showDeleteModal(session, async () => {
      await reloadAfterDelete();
    });
  }, 'danger');
  menu.appendChild(deleteItem);

  document.body.appendChild(menu);

  const closeMenu = (e) => {
    if (!menu.contains(e.target)) {
      menu.remove();
      document.removeEventListener('click', closeMenu);
    }
  };
  setTimeout(() => document.addEventListener('click', closeMenu), 0);
}

function createMenuItem(label, iconSvg = '', onClick, className = '') {
  const item = document.createElement('div');
  item.className = 'session-context-menu-item ' + className;
  if (iconSvg) {
    item.innerHTML = `${iconSvg}<span>${label}</span>`;
  } else {
    item.textContent = label;
  }
  item.addEventListener('click', onClick);
  return item;
}

// ==================== 删除后状态重载（自动创建新会话） ====================

/**
 * 删除会话后重新加载状态，如果没有活跃会话则自动创建
 */
async function reloadAfterDelete() {
  const previousSessionId = state.activeSessionId;
  let sessionsData = await loadSessions();
  // 如果没有活跃会话了，自动创建一个新会话
  if (!sessionsData.activeSessionId) {
    await createSession();
    sessionsData = await loadSessions();
  }
  state.activeSessionId = sessionsData.activeSessionId;
  state.sessions = sessionsData.list;
  const active = sessionsData.list.find(s => s.id === sessionsData.activeSessionId);
  state.messageHistory = active ? (active.messageHistory || []) : [];
  // 恢复会话级上下文压缩记录（无则置 null；缺锚点的废记录直接丢弃）
  state.activeCompaction = normalizeCompaction(active?.contextCompaction);
  // 恢复新活跃会话的目录绑定（否则后续保存会把绑定抹掉）
  hydrateSessionWorkdir(active);

  // 恢复新活跃会话的 Agent 绑定，避免被关闭会话的 Agent 覆盖
  state.activeAgentId = active ? (active.agentId || null) : null;
  if (state.activeAgentId) {
    const agent = await getAgent(state.activeAgentId);
    state.activeAgentToolIds = agent ? agent.toolIds : null;
    state.activeAgentMcpExcludedServerIds = agent ? (agent.mcpExcludedServerIds ?? null) : null;
  } else {
    state.activeAgentToolIds = null;
    state.activeAgentMcpExcludedServerIds = null;
  }

  document.dispatchEvent(new CustomEvent('session-switched', {
    detail: { sessionId: state.activeSessionId, previousSessionId }
  }));
  renderSessionTabs();
  await renderAgentSelector();
}

/**
 * 删除当前会话（高层：删除 → 重新加载，无活跃会话则自动新建）
 * 供快捷键调用，无需手动刷新 UI。
 */
export async function closeCurrentSession() {
  const sid = state.activeSessionId;
  if (!sid) return;
  const session = state.sessions?.find(s => s.id === sid);
  if (!session) return;
  // 与 Tab 关闭按钮一致：空会话直接物理删除，非空会话弹确认后进回收站
  if (isSessionEmpty(session)) {
    notifyDroppedJobs(await deleteSessionCountingJobs(sid));
    await reloadAfterDelete();
    return;
  }
  showDeleteModal(session, async () => {
    await reloadAfterDelete();
  });
}

// ==================== 初始化 ====================

// 监听生成状态变更，实时更新 Tab 栏指示器
document.addEventListener('generating-state-changed', () => {
  renderSessionTabs();
});

// 在模块加载时设置 ResizeObserver 与左侧纵向会话栏
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    setupOverflowObserver();
    void initSessionSidebar();
  });
} else {
  setupOverflowObserver();
  void initSessionSidebar();
}
