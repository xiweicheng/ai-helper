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
import { showToast, focusMessageInView, runAfterPaint } from './utils.js';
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
  clearSessionMessages,
  isSessionArchivable,
  loadArchivedSessions,
  restoreSession,
  deleteArchivedSession,
  loadFavoriteSessions,
  setSessionFavorite,
  trashSession,
  loadTrashedSessions,
  restoreTrashedSession,
  deleteTrashedSession,
  purgeExpiredTrash,
  TRASH_RETENTION_DAYS
} from './session-manager.js';
import { getQueuedCount, getRecent } from './queue-store.js';
import { getSession } from '../storage/db.js';
import { listCustomQaSessions, deleteCustomQaSession } from '../storage/custom-qa-store.js';
import { generateSessionTitle, buildConversationDigest } from './session-title-generator.js';
import logger from '../shared/logger.js';
import { t, registerTranslations, getLanguage } from '../shared/i18n.js';

registerTranslations('zh', {
  session: {
    newSession: '新会话',
    closeSession: '删除会话',
    delete: '删除',
    taskCompleted: '任务已完成',
    noMatch: '未找到匹配的会话',
    rename: '重命名',
    duplicate: '复制会话',
    projectAssets: '项目配置',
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
    archiveEntryTitle: '查看收藏、归档、自定义问答与回收站',
    archivePanelTitle: '收纳箱',
    favorite: '收藏会话',
    unfavorite: '取消收藏',
    favoriteOnlyTitle: '只看收藏的会话',
    favoriteOnlyEmpty: '暂无收藏的会话',
    favoriteOnlyNoMatch: '未找到匹配的收藏会话',
    favorited: '已收藏会话「{title}」',
    unfavorited: '已取消收藏「{title}」',
    storageTabFavorite: '收藏',
    favoriteSearchPlaceholder: '搜索收藏会话...',
    favoriteEmpty: '暂无收藏会话',
    favoriteNoMatch: '未找到匹配的收藏会话',
    favoriteHint: '收藏只是标记，会话仍留在会话列表里',
    favoritedAt: '收藏于 {time}',
    storageTabCustomQa: '自定义问答',
    customQaSearchPlaceholder: '搜索自定义问答...',
    customQaEmpty: '暂无自定义问答',
    customQaNoMatch: '未找到匹配的自定义问答',
    customQaHint: '关闭的自定义问答会留存在这里，可重新打开继续问答',
    customQaUpdatedAt: '更新于 {time}',
    customQaTurnCount: '{count} 轮',
    customQaParent: '来自「{title}」',
    customQaOpenFailed: '自定义问答记录已不存在',
    customQaDeleteTitle: '删除自定义问答',
    customQaDeleteMessage: '确定要删除自定义问答「{title}」吗？删除后无法恢复。',
    customQaDeleted: '已删除自定义问答「{title}」',
    customQaDeleteFailed: '删除自定义问答失败，请重试',
    moreActions: '更多操作',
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
    clearSession: '清空会话',
    confirmClearSessionTitle: '清空会话',
    confirmClearSessionMessage: '确定要清空会话「{title}」的消息吗？\n会话本身会保留，但会话内的历史消息将被清除。',
    clearBusyRunning: '该会话任务还在执行，完成后再清空',
    clearedSession: '已清空会话「{title}」',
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
    projectAssets: 'Project config',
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
    archiveEntryTitle: 'View favorites, archived sessions, custom Q&A and trash',
    archivePanelTitle: 'Storage',
    favorite: 'Favorite session',
    unfavorite: 'Remove from favorites',
    favoriteOnlyTitle: 'Show favorited sessions only',
    favoriteOnlyEmpty: 'No favorite sessions yet',
    favoriteOnlyNoMatch: 'No matching favorite sessions',
    favorited: 'Session "{title}" added to favorites',
    unfavorited: 'Session "{title}" removed from favorites',
    storageTabFavorite: 'Favorites',
    favoriteSearchPlaceholder: 'Search favorite sessions...',
    favoriteEmpty: 'No favorite sessions',
    favoriteNoMatch: 'No matching favorite sessions',
    favoriteHint: 'Favoriting only marks a session — it stays in the session list',
    favoritedAt: 'Favorited {time}',
    storageTabCustomQa: 'Q&A',
    customQaSearchPlaceholder: 'Search custom Q&A...',
    customQaEmpty: 'No custom Q&A yet',
    customQaNoMatch: 'No matching custom Q&A',
    customQaHint: 'Closed custom Q&A popups are kept here and can be reopened to continue',
    customQaUpdatedAt: 'Updated {time}',
    customQaTurnCount: '{count} turns',
    customQaParent: 'From "{title}"',
    customQaOpenFailed: 'This custom Q&A record no longer exists',
    customQaDeleteTitle: 'Delete custom Q&A',
    customQaDeleteMessage: 'Delete custom Q&A "{title}"? This cannot be undone.',
    customQaDeleted: 'Custom Q&A "{title}" deleted',
    customQaDeleteFailed: 'Failed to delete custom Q&A, please try again',
    moreActions: 'More actions',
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
    clearSession: 'Clear session',
    confirmClearSessionTitle: 'Clear session',
    confirmClearSessionMessage: 'Clear messages in session "{title}"?\nThe session itself will be kept, but its history will be removed.',
    clearBusyRunning: 'This session is still running. Clear it when it finishes',
    clearedSession: 'Session "{title}" cleared',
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

/**
 * 「只看收藏」过滤开关：左栏与全屏列表共用同一状态。
 * 两处是同一批会话的两个视图，共用一份状态才不会出现"左栏开着过滤、列表却是全量"。
 */
let favoriteOnlyFilter = false;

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
export function formatSessionTime(isoString, { grouped = false } = {}) {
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
      if (await isSessionEmpty(session)) {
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
      await handleMiddleClickDeleteSession(session.id);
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
  const previousMessageHistory = state.messageHistory;
  await saveCurrentSession();
  const newSession = await createSession();
  state.activeSessionId = newSession.id;
  state.messageHistory = [];
  // 新会话无压缩记录
  state.activeCompaction = null;
  // 新会话未绑定目录：必须显式清空，否则会把上一个会话的绑定带进新会话
  hydrateSessionWorkdir(newSession);
  document.dispatchEvent(new CustomEvent('session-switched', {
    detail: { sessionId: newSession.id, previousSessionId, previousMessageHistory }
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
  let customQa;
  try {
    [archived, trashed, customQa] = await Promise.all([
      loadArchivedSessions(),
      loadTrashedSessions(),
      listCustomQaSessions(),
    ]);
  } catch {
    return;
  }
  if (token !== archivedCountToken) return;
  // 收纳箱里只要有归档、回收站或自定义问答条目，就必须给三点按钮留入口。
  // 自定义问答由浮层自动留存、不经过收纳箱，漏算会让窄屏下没有入口点进收纳箱。
  archivedCountForMoreBtn = archived.length + trashed.length + customQa.length;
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

  // 「只看收藏」是跨视图的持久开关：打开面板时也要按它过滤，否则列表会闪回全量
  const baseSessions = favoriteOnlyFilter
    ? sessionsData.list.filter((s) => !!s.favoritedAt)
    : sessionsData.list;
  dropdownState.filteredSessions = sortByUpdatedAt([...baseSessions]);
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
  // 行内「更多」菜单挂在 body 上，面板收起时不会跟着消失，必须显式收起
  closeSessionRowMenu();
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
  const keyword = document.getElementById('sessionDropdownSearch')?.value || '';
  renderSessionListView({
    listEl: document.getElementById('sessionDropdownList'),
    filteredSessions: dropdownState.filteredSessions,
    highlightIndex: dropdownState.highlightIndex,
    onSelect: (sessionId) => handleDropdownSelectSession(sessionId),
    ignoreCollapsed: !!keyword.trim(),
    // 切会话列表与左栏一致：标题下带最近提问，方便认出最近聊的是什么
    showLastQuestion: true,
    emptyText: emptyListText(keyword),
  });
}

/**
 * 空列表文案：收藏过滤下没有结果时要说清"是没收藏"还是"收藏里没匹配上"，
 * 否则用户会误以为搜索坏了。
 */
function emptyListText(keyword = '') {
  if (!favoriteOnlyFilter) return '';
  return keyword.trim() ? t('session.favoriteOnlyNoMatch') : t('session.favoriteOnlyEmpty');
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
 * @param {boolean} [options.showLastQuestion=false] - 是否在标题下显示最近一次提问（仅左栏）
 * @param {boolean} [options.middleClickDelete=false] - 是否支持鼠标中键直接删除会话（左栏）
 * @param {string} [options.emptyText=''] - 空列表文案（收藏过滤态与普通搜索的空态语义不同）
 */
function renderSessionListView({ listEl, filteredSessions, highlightIndex, onSelect, grouped = true, draggable = false, ignoreCollapsed = false, showLastQuestion = false, middleClickDelete = false, emptyText = '' }) {
  if (!listEl) return;

  // 列表重绘会丢弃菜单所依附的行：先收起行内「更多」菜单，避免浮空菜单指向已不存在的行
  closeSessionRowMenu();
  listEl.innerHTML = '';

  if (filteredSessions.length === 0) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'session-dropdown-empty';
    emptyEl.textContent = emptyText || t('session.noMatch');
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
    const item = createSessionListItem(session, { index, highlightIndex, onSelect, grouped, showLastQuestion, middleClickDelete });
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
 * 会话列表行：图标 + 标题 + 状态徽标 + 时间 + 行操作（收藏/更多/关闭）。
 * 点选整行的行为由 onSelect 决定：全屏列表切走并关闭自身，左栏切走但常驻不收起。
 * 重命名 / 分叉 / 归档收进「更多」菜单：行内按钮只留 3 个，窄栏下不挤占标题。
 * 行操作后的刷新：数据变化最终都会走 renderSessionTabs → refreshSidebarView 同步左栏，
 * 这里顺带刷新全屏列表的过滤态即可（面板隐藏时调用无副作用）。
 */
function createSessionListItem(session, { index, highlightIndex, onSelect, grouped = false, showLastQuestion = false, middleClickDelete = false }) {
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
  // 已收藏标记：叠在图标槽右下角的迷你星标（绝对定位，不占布局）。
  // 曾经放在标题与时间之间，会让收藏行的时间列整体左移一个图标位，列表看着参差不齐。
  if (session.favoritedAt) {
    const favMark = document.createElement('span');
    favMark.className = 'session-dropdown-item-fav';
    favMark.title = t('session.favoritedAt', { time: formatSessionTime(session.favoritedAt) });
    favMark.innerHTML = favoriteStarSvg(true, 9);
    iconSpan.appendChild(favMark);
  }
  item.appendChild(iconSpan);

  // 标题
  const titleSpan = document.createElement('span');
  titleSpan.className = 'session-dropdown-item-title';
  const titleText = session.title || t('session.newSession');
  titleSpan.textContent = titleText;
  titleSpan.title = titleText;
  if (showLastQuestion) {
    // 左栏：标题 + 最近一次提问副标题，两行都从摘要字段取，不读会话历史
    const main = document.createElement('div');
    main.className = 'session-dropdown-item-main';
    main.appendChild(titleSpan);
    const lastQuestion = typeof session.lastUserMessage === 'string' ? session.lastUserMessage.trim() : '';
    // 只有一轮问答时会话名就是这条提问本身，仍照常展示（用户明确要求不做去重）
    if (lastQuestion) {
      const subtitle = document.createElement('span');
      subtitle.className = 'session-dropdown-item-subtitle';
      subtitle.textContent = lastQuestion;
      subtitle.title = lastQuestion;
      main.appendChild(subtitle);
    }
    item.appendChild(main);
  } else {
    item.appendChild(titleSpan);
  }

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

  // 操作按钮容器：收藏 + 更多 + 关闭。
  // 重命名 / 分叉 / 归档收进「更多」菜单 —— 行内按钮控制在 3 个，
  // 窄栏（200px）下才不会把标题挤成一小截。
  const actionsWrapper = document.createElement('span');
  actionsWrapper.className = 'session-dropdown-item-actions';

  // 收藏 / 取消收藏
  const isFavorited = !!session.favoritedAt;
  const favoriteBtn = document.createElement('span');
  favoriteBtn.className = 'session-dropdown-item-favorite' + (isFavorited ? ' active' : '');
  favoriteBtn.title = isFavorited ? t('session.unfavorite') : t('session.favorite');
  favoriteBtn.innerHTML = favoriteStarSvg(isFavorited);
  favoriteBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    e.preventDefault();
    await toggleFavoriteFlow(session);
  });
  actionsWrapper.appendChild(favoriteBtn);

  // 更多：低频操作收进菜单（重命名 / 分叉 / 归档）
  const moreBtn = document.createElement('span');
  moreBtn.className = 'session-dropdown-item-more';
  moreBtn.title = t('session.moreActions');
  moreBtn.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><circle cx="12" cy="5" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="12" cy="19" r="1.7"/></svg>';
  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    toggleSessionRowMenu(moreBtn, () => sessionRowMenuItems(session));
  });
  actionsWrapper.appendChild(moreBtn);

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

  // 鼠标中键直接删除会话（与横向标签栏同一套手感和语义）
  if (middleClickDelete) {
    item.addEventListener('mousedown', async (e) => {
      if (e.button !== 1) return;
      e.preventDefault();
      e.stopPropagation();
      await handleMiddleClickDeleteSession(session.id);
    });
  }

  return item;
}

// ==================== 收藏与行内「更多」菜单 ====================

/**
 * 星标图标：filled=true 为已收藏（实心）
 * @param {boolean} filled
 * @param {number} [size=12] 图标边长（行内按钮 12，菜单项 14）
 */
function favoriteStarSvg(filled, size = 12) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
}

/** 行内「更多」菜单的图标（与右键菜单同一套） */
const ROW_MENU_ICONS = {
  rename: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
  duplicate: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M6 8.5v7"/><path d="M18 8.5c0 4-6 3.5-6 3.5"/></svg>',
  archive: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>',
  clear: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>',
  project: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
  delete: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
};

/** 收藏状态变化后刷新两个会话列表（各自保留搜索词与收藏过滤态） */
function refreshSessionLists() {
  filterDropdownSessions(document.getElementById('sessionDropdownSearch')?.value || '');
  filterSidebarSessions(document.getElementById('sessionSidebarSearch')?.value || '');
}

/**
 * 开关「只看收藏」过滤。
 * 两个视图共用一份状态，两个开关按钮的选中态同步刷新。
 * @param {boolean} enabled
 */
function setFavoriteOnlyFilter(enabled) {
  favoriteOnlyFilter = !!enabled;
  document.querySelectorAll('.session-dropdown-search-fav').forEach((btn) => {
    btn.classList.toggle('active', favoriteOnlyFilter);
    btn.setAttribute('aria-pressed', favoriteOnlyFilter ? 'true' : 'false');
    btn.title = t('session.favoriteOnlyTitle');
  });
  refreshSessionLists();
}

/**
 * 收藏 / 取消收藏（会话列表行按钮与收藏 Tab 共用）。
 * 只改标记位：会话仍留在会话列表原位置，不重排、不移动。
 * @param {Object} session 行对应的会话（摘要即可）
 * @param {{favorited?: boolean}} [options] 省略时按当前状态取反
 */
export async function toggleFavoriteFlow(session, { favorited } = {}) {
  const sessionId = session?.id;
  if (!sessionId) return;
  const next = favorited === undefined ? !session.favoritedAt : !!favorited;
  const ok = await setSessionFavorite(sessionId, next);
  if (!ok) {
    showToast(t('session.operationFailed', { message: 'favorite' }), 'error');
    return;
  }
  // 就地同步内存态：两个列表都读同一份 state.sessions，不必回库重读
  const target = (state.sessions || []).find((s) => s.id === sessionId);
  if (target) {
    if (next) target.favoritedAt = new Date().toISOString();
    else delete target.favoritedAt;
  }
  const title = session.title || target?.title || t('session.newSession');
  refreshSessionLists();
  document.dispatchEvent(new CustomEvent('session-favorite-changed', { detail: { sessionId, favorited: next } }));
  showToast(
    next ? t('session.favorited', { title }) : t('session.unfavorited', { title }),
    'info'
  );
}

/** 会话列表行「更多」菜单项：重命名 / 分叉 / 项目配置 / 归档 */
function sessionRowMenuItems(session) {
  return [
    {
      label: t('session.rename'),
      icon: ROW_MENU_ICONS.rename,
      run: () => showRenameModal(session),
    },
    {
      label: t('session.duplicate'),
      icon: ROW_MENU_ICONS.duplicate,
      run: async () => {
        await handleDuplicateSession(session.id);
        const sessionsData = await loadSessions({ withActiveHistory: false });
        state.sessions = sessionsData.list;
        state.activeSessionId = sessionsData.activeSessionId;
        refreshSessionLists();
      },
    },
    {
      // 项目资产（.ai-helper）：按该会话的工作目录打开，和当前活跃会话无关
      label: t('session.projectAssets'),
      icon: ROW_MENU_ICONS.project,
      run: async () => {
        const { openProjectPanel } = await import('./project-panel.js');
        await openProjectPanel({ sessionId: session.id });
      },
    },
    {
      label: t('session.archive'),
      icon: ROW_MENU_ICONS.archive,
      className: 'session-row-menu-archive',
      run: async () => {
        await archiveSessionFlow(session.id);
        refreshSessionLists();
      },
    },
    {
      label: t('session.clearSession'),
      icon: ROW_MENU_ICONS.clear,
      className: 'session-row-menu-clear',
      run: async () => {
        await clearSessionFlow(session.id, session);
      },
    },
  ];
}

/** 当前打开的行内「更多」菜单（同一时刻只允许一个） */
let rowMenuEl = null;
let rowMenuAnchor = null;
let rowMenuDetach = null;

/** 收起行内「更多」菜单（可重复调用） */
function closeSessionRowMenu() {
  if (rowMenuDetach) {
    rowMenuDetach();
    rowMenuDetach = null;
  }
  if (rowMenuEl) {
    rowMenuEl.remove();
    rowMenuEl = null;
  }
  if (rowMenuAnchor) {
    rowMenuAnchor.classList.remove('menu-open');
    rowMenuAnchor = null;
  }
}

/**
 * 展开 / 收起会话行的「更多」菜单。
 * 菜单挂在 body 上（列表容器有 overflow 裁切），右缘对齐触发按钮；
 * 底部空间不足时向上翻，避免在小面板里被截断。
 * @param {HTMLElement} anchor 触发按钮
 * @param {() => Array<{label: string, icon?: string, className?: string, danger?: boolean, run: Function}>} buildItems
 */
function toggleSessionRowMenu(anchor, buildItems) {
  if (rowMenuEl && rowMenuAnchor === anchor) {
    closeSessionRowMenu();
    return;
  }
  closeSessionRowMenu();

  const menu = document.createElement('div');
  menu.className = 'session-context-menu session-row-menu';
  buildItems().forEach(({ label, icon = '', className = '', danger = false, run }) => {
    const item = createMenuItem(label, icon, async () => {
      closeSessionRowMenu();
      await run();
    }, [className, danger ? 'danger' : ''].filter(Boolean).join(' '));
    menu.appendChild(item);
  });
  document.body.appendChild(menu);

  const rect = anchor.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const left = Math.max(8, Math.min(rect.right - menuRect.width, window.innerWidth - menuRect.width - 8));
  const below = rect.bottom + 4;
  const flipUp = below + menuRect.height > window.innerHeight - 8 && rect.top - menuRect.height - 4 > 8;
  menu.style.left = `${left}px`;
  menu.style.top = `${flipUp ? rect.top - menuRect.height - 4 : below}px`;

  anchor.classList.add('menu-open');
  rowMenuEl = menu;
  rowMenuAnchor = anchor;

  const onDocClick = (e) => {
    if (!menu.contains(e.target)) closeSessionRowMenu();
  };
  const onKeydown = (e) => {
    if (e.key === 'Escape') closeSessionRowMenu();
  };
  // 捕获阶段监听，且延到本次点击之后再挂：否则打开菜单的这次点击会立刻把它关掉
  setTimeout(() => {
    if (!rowMenuEl) return;
    document.addEventListener('click', onDocClick, true);
    document.addEventListener('keydown', onKeydown, true);
  }, 0);
  rowMenuDetach = () => {
    document.removeEventListener('click', onDocClick, true);
    document.removeEventListener('keydown', onKeydown, true);
  };
}

function filterDropdownSessions(searchText) {
  const allSessions = state.sessions || [];
  // 收藏过滤先于关键词：两者是叠加关系，不是二选一
  const base = favoriteOnlyFilter
    ? allSessions.filter((s) => !!s.favoritedAt)
    : allSessions;
  let filtered;
  if (!searchText.trim()) {
    filtered = [...base];
  } else {
    const lower = searchText.trim().toLowerCase();
    filtered = base.filter(s =>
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
  await deleteSession(sessionId, { nextActiveId: pickNeighborSessionId(sessionId) });
  return count;
}

/**
 * 把会话移入回收站并统计被一并丢弃的队列条数。
 * 顺手触发一次过期清理：用户每次执行删除都会顺带扫掉超过 30 天的旧条目，
 * 不必等后台闹钟，也不依赖面板长期开着。
 */
async function moveSessionToTrashCountingJobs(sessionId) {
  const count = getQueuedCount(sessionId) + getRecent(sessionId).length;
  await trashSession(sessionId, { nextActiveId: pickNeighborSessionId(sessionId) });
  void purgeExpiredTrash();
  return count;
}

/**
 * 会话离开列表后应「就近选中」的会话 id：按左栏当前展示顺序取紧邻项。
 * 优先取下方邻居 —— 列表上移补位后选中行仍停在原位，列表不会跳动；
 * 没有下方则取上方邻居；找不到相邻项返回 null。
 * @param {string} removedId
 * @returns {string|null}
 */
function pickNeighborSessionId(removedId) {
  const all = state.sessions || [];
  const sidebarEl = document.getElementById('sessionSidebar');
  const sidebarExpanded = !!sidebarEl?.classList.contains('expanded');
  let ordered = null;
  if (sidebarExpanded) {
    const displayed = sidebarState.filteredSessions;
    if (displayed?.some((s) => s.id === removedId)) ordered = displayed;
    if (!ordered) {
      // 左栏展开但过滤结果不含该项时，按左栏同一套排序口径重建展示顺序
      ordered = sidebarState.sortMode === SIDEBAR_SORT_RECENT
        ? sortByUpdatedAt([...all])
        : [...all].reverse();
    }
  } else {
    // 左栏未展开时用户看到的是顶部横向标签栏：与 state.sessions 的展示顺序保持一致
    ordered = [...all];
  }
  const index = ordered.findIndex((s) => s.id === removedId);
  if (index === -1) return null;
  const next = ordered[index + 1];
  if (next) return next.id;
  const prev = ordered[index - 1];
  return prev ? prev.id : null;
}

/**
 * 空会话判断：当前会话看内存历史，其它会话看摘要里的 messageCount。
 * 空会话删除不弹确认、不进回收站（没有可恢复的内容）。
 */
async function isSessionEmpty(session) {
  if (!session) return true;
  const msgCount = session.id === state.activeSessionId
    ? (state.messageHistory?.length || 0)
    : (session.messageCount ?? session.messageHistory?.length ?? 0);
  let empty = msgCount === 0;
  if (empty) {
    // 摘要/内存可能尚未回填，物理删除前必须以正文复核；读取失败时走可恢复的回收站路径。
    try {
      const persisted = await getSession(session.id);
      empty = Boolean(persisted && (persisted.messageHistory?.length || 0) === 0);
    } catch (error) {
      empty = false;
      logger.warn('[SessionUI] 空会话复核失败，阻止物理删除:', session.id, error);
    }
  }
  return empty;
}

function notifyDroppedJobs(count) {
  if (count <= 0) return;
  showToast(t('queue.sessionDropped', { count }), 'info', 3000);
}

/**
 * 鼠标中键直接删除会话：空会话物理删除、有内容进回收站（无确认），
 * 横向标签栏与左侧会话列表共用同一套语义。
 * @param {string} sessionId
 */
async function handleMiddleClickDeleteSession(sessionId) {
  const session = (state.sessions || []).find(s => s.id === sessionId);
  if (!session) return;
  notifyDroppedJobs((await isSessionEmpty(session))
    ? await deleteSessionCountingJobs(session.id)
    : await moveSessionToTrashCountingJobs(session.id));
  await reloadAfterDelete();
  // 全屏会话列表处于打开态时同步刷新过滤结果（左栏由 renderSessionTabs 尾部的 refreshSidebarView 刷新）
  filterDropdownSessions(document.getElementById('sessionDropdownSearch')?.value || '');
}

async function handleDropdownCloseSession(sessionId) {
  // 找到会话标题用于确认弹窗
  const allSessions = state.sessions || [];
  const session = allSessions.find(s => s.id === sessionId);
  if (!session) return;

  // 空会话直接物理删除，无需弹框确认
  const empty = await isSessionEmpty(session);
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

/**
 * 删除会话（会话切换浮层的行操作入口）
 * 与标签栏关闭按钮同一套语义：空会话无回收价值直接物理删除，有内容进回收站并二次确认
 * @param {{id: string, title?: string, messageCount?: number}|null} session
 */
export async function deleteSessionFlow(session) {
  if (!session?.id) return;
  if (await isSessionEmpty(session)) {
    notifyDroppedJobs(await deleteSessionCountingJobs(session.id));
    await reloadAfterDelete();
    return;
  }
  showDeleteModal(session, async () => {
    await reloadAfterDelete();
  });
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
    droppedTotal += (await isSessionEmpty(session))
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
    droppedTotal += (await isSessionEmpty(session))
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

  // 「只看收藏」开关：与左栏那个共用一份状态
  const favBtn = document.getElementById('sessionDropdownSearchFav');
  if (favBtn) {
    const newFavBtn = favBtn.cloneNode(true);
    favBtn.parentNode.replaceChild(newFavBtn, favBtn);
    newFavBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setFavoriteOnlyFilter(!favoriteOnlyFilter);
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
  const keyword = document.getElementById('sessionSidebarSearch')?.value || '';
  // 搜索中不开放拖拽：列表只是全量的子集，落点顺序与真实 order 对不上，
  // 拖赢的结果会让另一批会话位置莫名变化，所以宁可先禁用（只看收藏同理）
  const hasSearch = !!keyword.trim() || favoriteOnlyFilter;
  // 整表重绘会把滚动位置打回顶部（删除/重命名后的刷新尤其明显）：
  // 先记住再还原，用户浏览到哪就停在哪
  const prevScrollTop = listEl ? listEl.scrollTop : 0;
  renderSessionListView({
    listEl,
    filteredSessions: sidebarState.filteredSessions,
    highlightIndex: sidebarState.highlightIndex,
    onSelect: (sessionId) => handleSidebarSelectSession(sessionId),
    grouped: isRecent,
    draggable: !isRecent && !hasSearch,
    ignoreCollapsed: !!keyword.trim(),
    // 左栏带「最近提问」副标题，方便在凌乱的会话名之间认出最近聊的是什么
    showLastQuestion: true,
    // 与横向标签栏一致：鼠标中键直接删除会话
    middleClickDelete: true,
    emptyText: emptyListText(keyword),
  });
  if (listEl && prevScrollTop > 0) listEl.scrollTop = prevScrollTop;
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
  // 收藏过滤与关键词叠加；过滤结果参与拖拽禁用判断
  const base = favoriteOnlyFilter
    ? allSessions.filter((s) => !!s.favoritedAt)
    : allSessions;
  let filtered;
  if (!searchText.trim()) {
    filtered = [...base];
  } else {
    const lower = searchText.trim().toLowerCase();
    filtered = base.filter(s =>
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
  const favBtn = document.getElementById('sessionSidebarSearchFav');
  if (favBtn) {
    favBtn.addEventListener('click', () => setFavoriteOnlyFilter(!favoriteOnlyFilter));
  }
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

  // 最近提问：横向标签放不下第二行，收进悬停浮层展示（完整标题下面）
  const questionEl = document.createElement('span');
  questionEl.className = 'session-tab-hover-question';
  questionEl.hidden = true;

  const mainEl = document.createElement('div');
  mainEl.className = 'session-tab-hover-main';
  mainEl.append(titleEl, questionEl);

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

  tabHoverEl.appendChild(mainEl);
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
  const questionEl = tabHoverEl.querySelector('.session-tab-hover-question');
  if (questionEl) {
    const lastQuestion = typeof session.lastUserMessage === 'string' ? session.lastUserMessage.trim() : '';
    questionEl.textContent = lastQuestion;
    questionEl.hidden = !lastQuestion;
  }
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

function showCustomConfirm(message, title, confirmText) {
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

    // 弹窗被多种确认复用（删除 / 清空回收站 / 彻底删除 / 清空会话），标题与按钮文案必须跟着调用方走
    if (titleEl && title) titleEl.textContent = title;
    messageEl.textContent = message;
    // 未指定时恢复默认文案，避免上一次调用改过的按钮文案残留
    if (confirmBtn) confirmBtn.textContent = confirmText || t('session.delete');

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
    // 自动聚焦确认按钮，支持 Enter 键直接确认
    requestAnimationFrame(() => confirmBtn.focus());
  });
}

// ==================== 收纳箱（收藏 + 归档区 + 回收站） ====================
//
// 收藏 = 打 favoritedAt（会话仍留在列表里）；归档 = 打 archivedAt，永久保留、随时恢复；
// 回收站 = 打 deletedAt，保留 30 天后自动清理。
// 三者都是「会话的一个集合视图」，共用一个面板的 Tab，避免底部入口越堆越多。

/** 当前 Tab：'favorite' | 'archive' | 'customqa' | 'trash' */
let storageTab = 'archive';
/** 归档面板列表缓存（仅用于计数徽标与测试断言） */
let archivedListCache = [];
/** 回收站列表缓存 */
let trashedListCache = [];
/** 收藏列表缓存 */
let favoriteListCache = [];
/** 收纳箱搜索词（各 Tab 共用输入框） */
let archiveSearchText = '';
/** 收纳箱搜索防抖：逐键重读摘要并全量重渲染太频繁，停止输入后再过滤 */
const ARCHIVE_SEARCH_DEBOUNCE_MS = 180;
let archiveSearchTimer = null;
/** 收纳箱面板与入口是否已绑事件（renderSessionTabs 反复调用，只能绑一次） */
let archivePanelInited = false;

/**
 * 归档一个会话（唯一入口：标签右键菜单、会话列表行操作都走这里）。
 * 当前会话被归档后必须切走 —— 标签栏与会话列表都已过滤归档会话，
 * 停在归档会话上等于把用户困在一个列表里看不见的会话上。
 */
export async function archiveSessionFlow(sessionId) {
  if (!sessionId) return;
  const check = isSessionArchivable(sessionId);
  if (!check.ok) {
    if (check.reason === 'running') showToast(t('session.archiveBusyRunning'), 'warning');
    else if (check.reason === 'queued') showToast(t('session.archiveBusyQueued'), 'warning');
    return;
  }

  const wasActive = sessionId === state.activeSessionId;
  // 归档前先按列表展示顺序算好就近邻居：归档后该会话从列表消失，定位不到原位置了
  const nextActiveId = wasActive ? pickNeighborSessionId(sessionId) : null;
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
    await switchAwayFromArchived(sessionId, nextActiveId);
  } else {
    const sessionsData = await loadSessions();
    state.sessions = sessionsData.list;
    renderSessionTabs(sessionsData);
  }

  await refreshArchiveEntryCount();
  showToast(t('session.archived'), 'info');
}

/**
 * 清空会话（唯一入口：标签右键菜单、会话列表行「更多」菜单）。
 * 只清消息、保留会话本身；当前会话需要同步清空 DOM 与内存态，非当前会话只清库并刷新列表。
 */
export async function clearSessionFlow(sessionId, session = null) {
  const sid = sessionId || session?.id;
  if (!sid) return;
  const target = session || (state.sessions || []).find((s) => s.id === sid) || { id: sid };
  if (await isSessionEmpty(target)) return;
  // 任务执行中消息还会持续写回，清空会与之冲突
  if (state.generatingSessionIds.has(sid) || state.pendingCallApiSessionIds.has(sid)) {
    showToast(t('session.clearBusyRunning'), 'warning');
    return;
  }
  const title = target.title || t('session.newSession');
  const ok = await showCustomConfirm(
    t('session.confirmClearSessionMessage', { title }),
    t('session.confirmClearSessionTitle'),
    t('common.clear')
  );
  if (!ok) return;

  if (sid === state.activeSessionId) {
    if (Array.isArray(state.messageHistory) && state.messageHistory.length > 0) {
      const { clearChatHistory } = await import('./chat-manager.js');
      const cleared = await clearChatHistory();
      if (!cleared) {
        showToast(t('session.operationFailed', { message: 'not cleared' }), 'error');
        return;
      }
    } else {
      // 内存历史为空但库里仍有消息的极端状态：按库清理，避免提示“已清空”却实际未清
      const res = await clearSessionMessages(sid);
      if (!res?.ok) {
        showToast(t('session.operationFailed', { message: res?.reason || 'unknown' }), 'error');
        return;
      }
      const sessionsData = await loadSessions();
      state.sessions = sessionsData.list;
      renderSessionTabs(sessionsData);
      refreshSessionLists();
    }
    showToast(t('session.clearedSession', { title }), 'info');
    return;
  }

  const res = await clearSessionMessages(sid);
  if (!res?.ok) {
    if (res?.reason !== 'empty') {
      showToast(t('session.operationFailed', { message: res?.reason || 'unknown' }), 'error');
    }
    return;
  }
  const sessionsData = await loadSessions();
  state.sessions = sessionsData.list;
  renderSessionTabs(sessionsData);
  refreshSessionLists();
  showToast(t('session.clearedSession', { title }), 'info');
}

/**
 * 归档掉当前会话后把面板切到就近邻居（没有可用邻居时退到最近更新的一个）；
 * 一个都没有就新建一个空会话。
 * 不复用 newSession()：那条路径会先 saveCurrentSession()，把内存态写回刚归档的会话。
 */
async function switchAwayFromArchived(archivedId, nextActiveId = null) {
  // 这里只要摘要：list 仅用于确认邻居 / 兜底挑一个会话，目标会话的完整历史
  // 由 handleSessionSwitch 内部读取。别顺手赋给 state.sessions —— 摘要没有
  // messageHistory，会顶掉完整记录（archiveSessionFlow 的非当前会话分支才需要完整读）。
  const sessionsData = await loadSessions({ withActiveHistory: false });
  const remaining = sessionsData.list.filter((s) => s.id !== archivedId);
  if (remaining.length > 0) {
    const target = remaining.find((s) => s.id === nextActiveId)
      || sortByUpdatedAt([...remaining])[0];
    await handleSessionSwitch(target.id);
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
  let customQa = [];
  try {
    [archived, trashed, customQa] = await Promise.all([
      loadArchivedSessions(),
      loadTrashedSessions(),
      listCustomQaSessions(),
    ]);
  } catch (e) {
    logger.warn('[SessionManager] refresh storage entry failed:', e?.message || e);
    return;
  }
  archivedListCache = archived;
  trashedListCache = trashed;
  // 归档 / 回收站 / 自定义问答条目数变化会改变三点按钮的显隐条件（溢出 ∥ 有归档 ∥ 有删除 ∥ 有留存问答）
  archivedCountForMoreBtn = archived.length + trashed.length + customQa.length;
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
  cancelArchiveSearchRender();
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

/** 切换「收藏 / 归档 / 自定义问答 / 回收站」Tab，并同步搜索框占位、空态与底部提示 */
function setStorageTab(tab) {
  storageTab = tab === 'trash'
    ? 'trash'
    : (tab === 'favorite' ? 'favorite' : (tab === 'customqa' ? 'customqa' : 'archive'));
  const isTrash = storageTab === 'trash';
  const isFavorite = storageTab === 'favorite';
  const isCustomQa = storageTab === 'customqa';

  // 四个 Tab 的激活态统一按 storageTab 对齐，避免逐个条件判断写漏
  const tabButtons = {
    favorite: document.getElementById('sessionStorageTabFavorite'),
    archive: document.getElementById('sessionStorageTabArchive'),
    customqa: document.getElementById('sessionStorageTabCustomQa'),
    trash: document.getElementById('sessionStorageTabTrash'),
  };

  const searchInput = document.getElementById('sessionArchiveSearch');
  if (searchInput) {
    searchInput.placeholder = isFavorite
      ? t('session.favoriteSearchPlaceholder')
      : (isTrash
        ? t('session.trashSearchPlaceholder')
        : (isCustomQa ? t('session.customQaSearchPlaceholder') : t('session.archiveSearchPlaceholder')));
  }

  const hintEl = document.getElementById('sessionStorageHint');
  if (hintEl) {
    hintEl.textContent = isFavorite
      ? t('session.favoriteHint')
      : (isTrash
        ? t('session.trashHint', { days: TRASH_RETENTION_DAYS })
        : (isCustomQa ? t('session.customQaHint') : t('session.archiveHint')));
  }
  Object.entries(tabButtons).forEach(([key, btn]) => btn?.classList.toggle('active', storageTab === key));

  const clearBtn = document.getElementById('sessionTrashClearBtn');
  if (clearBtn) clearBtn.style.display = isTrash ? 'inline-flex' : 'none';
}

function closeArchivePanel() {
  closeSessionRowMenu();
  cancelArchiveSearchRender();
  const panel = document.getElementById('sessionArchivePanel');
  if (panel) panel.classList.remove('show');
}

function updateArchiveSearchClear() {
  const clearBtn = document.getElementById('sessionArchiveSearchClear');
  if (clearBtn) clearBtn.style.display = archiveSearchText ? 'flex' : 'none';
}

/** 输入防抖后再过滤渲染，避免逐键读库与重渲染 */
function scheduleArchiveSearchRender() {
  if (archiveSearchTimer) clearTimeout(archiveSearchTimer);
  archiveSearchTimer = setTimeout(() => {
    archiveSearchTimer = null;
    void renderArchiveList();
  }, ARCHIVE_SEARCH_DEBOUNCE_MS);
}

/** 取消待执行的搜索渲染（直接重渲染前调用，避免同一轮输入被渲染两次） */
function cancelArchiveSearchRender() {
  if (archiveSearchTimer) {
    clearTimeout(archiveSearchTimer);
    archiveSearchTimer = null;
  }
}

/**
 * 会话（收藏 / 归档 / 回收站）检索匹配：标题 + 最近一次用户提问。
 * 两个字段都在会话摘要里，不用读消息正文。
 */
function matchSessionKeyword(session, keyword) {
  if (!keyword) return true;
  return `${session.title || ''}\n${session.lastUserMessage || ''}`.toLowerCase().includes(keyword);
}

/** 自定义问答检索匹配：标题 + 来源会话标题 + 最近提问 */
function matchCustomQaKeyword(record, keyword) {
  if (!keyword) return true;
  return `${record.title || ''}\n${record.parentSessionTitle || ''}\n${record.lastQuestion || ''}`
    .toLowerCase()
    .includes(keyword);
}

/**
 * 把命中关键词的片段包进 <mark>（用文本节点构建，避免 innerHTML 注入）。
 * keyword 需已转小写；没有命中时退化为纯文本。
 */
function setSessionSearchHighlight(el, text, keyword) {
  el.textContent = '';
  const source = typeof text === 'string' ? text : '';
  const needle = (keyword || '').trim().toLowerCase();
  if (!needle) {
    el.textContent = source;
    return;
  }
  const lower = source.toLowerCase();
  let from = 0;
  let idx = lower.indexOf(needle, from);
  if (idx === -1) {
    el.textContent = source;
    return;
  }
  while (idx !== -1) {
    if (idx > from) el.appendChild(document.createTextNode(source.slice(from, idx)));
    const mark = document.createElement('mark');
    mark.className = 'session-search-hit';
    mark.textContent = source.slice(idx, idx + needle.length);
    el.appendChild(mark);
    from = idx + needle.length;
    idx = lower.indexOf(needle, from);
  }
  if (from < source.length) el.appendChild(document.createTextNode(source.slice(from)));
}

/** 按当前 Tab 渲染收纳箱列表（输入框搜索各 Tab 共用） */
async function renderArchiveList() {
  // 直接重渲染（Tab 切换 / 外部事件刷新）会覆盖待执行的防抖渲染，先取消避免重复渲染
  cancelArchiveSearchRender();
  const listIds = {
    favorite: 'sessionFavoritesList',
    archive: 'sessionArchiveList',
    customqa: 'sessionCustomQaList',
    trash: 'sessionTrashList',
  };
  Object.entries(listIds).forEach(([key, id]) => {
    const el = document.getElementById(id);
    if (el) el.style.display = storageTab === key ? '' : 'none';
  });
  if (storageTab === 'trash') return renderTrashList();
  if (storageTab === 'favorite') return renderFavoriteList();
  if (storageTab === 'customqa') return renderCustomQaList();
  return renderArchivedList();
}

/**
 * 渲染收藏列表（按收藏时间倒序，平铺不分组）。
 * 收藏的会话仍在会话列表里，这里只是同一批会话的另一个入口。
 */
async function renderFavoriteList() {
  const listEl = document.getElementById('sessionFavoritesList');
  if (!listEl) return;
  const all = await loadFavoriteSessions();
  favoriteListCache = all;

  const keyword = archiveSearchText.trim().toLowerCase();
  const filtered = keyword
    ? all.filter((s) => matchSessionKeyword(s, keyword))
    : all;

  listEl.innerHTML = '';

  if (filtered.length === 0) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'session-dropdown-empty';
    emptyEl.textContent = keyword ? t('session.favoriteNoMatch') : t('session.favoriteEmpty');
    listEl.appendChild(emptyEl);
    return;
  }

  filtered.forEach((session) => listEl.appendChild(createFavoriteItem(session, keyword)));
}

/**
 * 收纳箱列表行：标题 + 最近提问副标题。
 * 数据来自摘要字段（会话 lastUserMessage / 自定义问答 lastQuestion），不读正文；
 * 没有最近提问时保持单行标题，布局与改造前一致。
 */
function appendTitleWithLastQuestion(item, titleSpan, rawQuestion, keyword = '') {
  const question = typeof rawQuestion === 'string' ? rawQuestion.trim() : '';
  if (!question) {
    item.appendChild(titleSpan);
    return;
  }
  const main = document.createElement('div');
  main.className = 'session-dropdown-item-main';
  main.appendChild(titleSpan);
  const subtitle = document.createElement('span');
  subtitle.className = 'session-dropdown-item-subtitle';
  setSessionSearchHighlight(subtitle, question, keyword);
  subtitle.title = question;
  main.appendChild(subtitle);
  item.appendChild(main);
  // 原生 tooltip 补上最近提问：被省略号截断时 hover 仍能看全
  item.title = item.title ? `${item.title}\n${question}` : question;
}

/** 收藏行：点行 = 进入会话；右侧两个按钮 = 取消收藏 / 更多（归档、删除） */
function createFavoriteItem(session, keyword = '') {
  const item = document.createElement('div');
  item.className = 'session-dropdown-item session-archive-item';
  item.dataset.sessionId = session.id;
  item.title = session.title || t('session.newSession');

  const iconSpan = document.createElement('span');
  iconSpan.className = 'session-dropdown-item-icon session-favorite-item-icon';
  iconSpan.innerHTML = favoriteStarSvg(true);
  item.appendChild(iconSpan);

  const titleSpan = document.createElement('span');
  titleSpan.className = 'session-dropdown-item-title';
  setSessionSearchHighlight(titleSpan, session.title || t('session.newSession'), keyword);
  appendTitleWithLastQuestion(item, titleSpan, session.lastUserMessage, keyword);

  const timeSpan = document.createElement('span');
  timeSpan.className = 'session-dropdown-item-time';
  timeSpan.textContent = t('session.favoritedAt', { time: formatSessionTime(session.favoritedAt) });
  item.appendChild(timeSpan);

  const actionsWrapper = document.createElement('span');
  actionsWrapper.className = 'session-dropdown-item-actions';

  const unfavoriteBtn = document.createElement('span');
  unfavoriteBtn.className = 'session-dropdown-item-unfavorite';
  unfavoriteBtn.title = t('session.unfavorite');
  unfavoriteBtn.innerHTML = favoriteStarSvg(true);
  unfavoriteBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    await toggleFavoriteFlow(session, { favorited: false });
  });
  actionsWrapper.appendChild(unfavoriteBtn);

  // 与主列表一致：低频操作（归档 / 删除）收进「更多」菜单
  const moreBtn = document.createElement('span');
  moreBtn.className = 'session-dropdown-item-more';
  moreBtn.title = t('session.moreActions');
  moreBtn.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><circle cx="12" cy="5" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="12" cy="19" r="1.7"/></svg>';
  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleSessionRowMenu(moreBtn, () => favoriteRowMenuItems(session));
  });
  actionsWrapper.appendChild(moreBtn);

  item.appendChild(actionsWrapper);

  item.addEventListener('click', async () => {
    closeArchivePanel();
    if (session.id === state.activeSessionId) return;
    await handleSessionSwitch(session.id);
  });
  return item;
}

/** 收藏 Tab 行「更多」菜单项：归档 / 移入回收站 */
function favoriteRowMenuItems(session) {
  return [
    {
      label: t('session.archive'),
      icon: ROW_MENU_ICONS.archive,
      run: () => archiveSessionFlow(session.id),
    },
    {
      label: t('session.closeSession'),
      icon: ROW_MENU_ICONS.delete,
      danger: true,
      run: () => deleteSessionFlow(session),
    },
  ];
}

/** 渲染自定义问答列表（按最近更新时间倒序，平铺不分组；只读摘要） */
async function renderCustomQaList() {
  const listEl = document.getElementById('sessionCustomQaList');
  if (!listEl) return;
  const all = await listCustomQaSessions();

  const keyword = archiveSearchText.trim().toLowerCase();
  const filtered = keyword
    ? all.filter((s) => matchCustomQaKeyword(s, keyword))
    : all;

  listEl.innerHTML = '';

  if (filtered.length === 0) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'session-dropdown-empty';
    emptyEl.textContent = keyword ? t('session.customQaNoMatch') : t('session.customQaEmpty');
    listEl.appendChild(emptyEl);
    return;
  }

  filtered.forEach((record) => listEl.appendChild(createCustomQaItem(record, keyword)));
}

/** 自定义问答行：点行 = 重新打开浮层继续问答；右侧按钮 = 删除记录 */
function createCustomQaItem(record, keyword = '') {
  const item = document.createElement('div');
  item.className = 'session-dropdown-item session-archive-item session-customqa-item';
  item.dataset.customQaId = record.id;
  const parentLine = record.parentSessionTitle
    ? `\n${t('session.customQaParent', { title: record.parentSessionTitle })}`
    : '';
  item.title = `${record.title || ''}${parentLine}`;

  const iconSpan = document.createElement('span');
  iconSpan.className = 'session-dropdown-item-icon';
  iconSpan.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>';
  item.appendChild(iconSpan);

  const titleSpan = document.createElement('span');
  titleSpan.className = 'session-dropdown-item-title';
  setSessionSearchHighlight(titleSpan, record.title || t('session.newSession'), keyword);
  appendTitleWithLastQuestion(item, titleSpan, record.lastQuestion, keyword);

  const timeSpan = document.createElement('span');
  timeSpan.className = 'session-dropdown-item-time';
  timeSpan.textContent = `${t('session.customQaTurnCount', { count: record.turnCount || 0 })} · ${
    t('session.customQaUpdatedAt', { time: formatSessionTime(record.updatedAt) })}`;
  item.appendChild(timeSpan);

  const actionsWrapper = document.createElement('span');
  actionsWrapper.className = 'session-dropdown-item-actions';

  const deleteBtn = document.createElement('span');
  deleteBtn.className = 'session-dropdown-item-delete';
  deleteBtn.title = t('session.deleteForever');
  deleteBtn.innerHTML = '&#10005;';
  deleteBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    await deleteCustomQaFlow(record);
  });
  actionsWrapper.appendChild(deleteBtn);

  item.appendChild(actionsWrapper);

  item.addEventListener('click', async () => {
    closeArchivePanel();
    try {
      const { openPersistedCustomAskPopup } = await import('./selection-answer-popup.js');
      const instance = await openPersistedCustomAskPopup(record.id);
      if (!instance) showToast(t('session.customQaOpenFailed'), 'warning');
    } catch (e) {
      logger.warn('[SessionManager] open custom qa failed:', e?.message || e);
      showToast(t('session.customQaOpenFailed'), 'warning');
    }
  });
  return item;
}

/** 删除一条自定义问答记录（二次确认，删除后不可恢复） */
async function deleteCustomQaFlow(record) {
  const title = record.title || t('session.newSession');
  const confirmed = await showCustomConfirm(
    t('session.customQaDeleteMessage', { title }),
    t('session.customQaDeleteTitle')
  );
  if (!confirmed) return;
  const ok = await deleteCustomQaSession(record.id);
  await renderArchiveList();
  if (!ok) {
    showToast(t('session.customQaDeleteFailed'), 'error');
    return;
  }
  showToast(t('session.customQaDeleted', { title }), 'success');
}

/** 渲染归档列表（按归档时间分组，复用会话列表的时间分组键） */
async function renderArchivedList() {
  const listEl = document.getElementById('sessionArchiveList');
  if (!listEl) return;
  const all = await loadArchivedSessions();
  archivedListCache = all;

  const keyword = archiveSearchText.trim().toLowerCase();
  const filtered = keyword
    ? all.filter((s) => matchSessionKeyword(s, keyword))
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
    listEl.appendChild(createArchivedItem(session, keyword));
  });
}

/** 归档行：点行 = 恢复并进入会话；右侧两个按钮 = 恢复 / 彻底删除 */
function createArchivedItem(session, keyword = '') {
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
  setSessionSearchHighlight(titleSpan, session.title || t('session.newSession'), keyword);
  appendTitleWithLastQuestion(item, titleSpan, session.lastUserMessage, keyword);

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
    ? all.filter((s) => matchSessionKeyword(s, keyword))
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

  filtered.forEach((session) => listEl.appendChild(createTrashedItem(session, keyword)));
}

/** 回收站行：点行 = 恢复并进入会话；右侧两个按钮 = 恢复 / 彻底删除 */
function createTrashedItem(session, keyword = '') {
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
  setSessionSearchHighlight(titleSpan, session.title || t('session.newSession'), keyword);
  appendTitleWithLastQuestion(item, titleSpan, session.lastUserMessage, keyword);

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

  // 「收藏 / 归档 / 回收站」三个 Tab
  const favoriteTabBtn = document.getElementById('sessionStorageTabFavorite');
  const archiveTabBtn = document.getElementById('sessionStorageTabArchive');
  const trashTabBtn = document.getElementById('sessionStorageTabTrash');
  // 切换 Tab 时保留搜索词：方便同一个关键词依次在四个列表里查看命中的条目
  if (favoriteTabBtn) {
    favoriteTabBtn.addEventListener('click', () => {
      if (storageTab === 'favorite') return;
      setStorageTab('favorite');
      void renderArchiveList();
    });
  }
  if (archiveTabBtn) {
    archiveTabBtn.addEventListener('click', () => {
      if (storageTab === 'archive') return;
      setStorageTab('archive');
      void renderArchiveList();
    });
  }
  if (trashTabBtn) {
    trashTabBtn.addEventListener('click', () => {
      if (storageTab === 'trash') return;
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
      scheduleArchiveSearchRender();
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
      cancelArchiveSearchRender();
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
  // 收藏状态在别处变化（会话列表行按钮）时，收藏 Tab 开着就同步刷新
  document.addEventListener('session-favorite-changed', () => {
    if (panel.classList.contains('show') && storageTab === 'favorite') void renderArchiveList();
  });

  // 「自定义问答」Tab：低频入口放在监听绑定之后，避免拉长返回/搜索相关代码的阅读距离
  const customQaTabBtn = document.getElementById('sessionStorageTabCustomQa');
  if (customQaTabBtn) {
    customQaTabBtn.addEventListener('click', () => {
      if (storageTab === 'customqa') return;
      setStorageTab('customqa');
      void renderArchiveList();
    });
  }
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
  // 切换前的历史引用：供 session-switched 给「离开的会话」写 DOM 缓存时取历史指纹
  // （switchToSession 之后 state.messageHistory 已属于目标会话，不能再拿来判断离开会话）
  const previousMessageHistory = state.messageHistory;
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

  // 恢复当前 Agent 的工具限定列表、技能列表与 MCP 服务排除列表
  state.activeAgentToolIds = agent ? agent.toolIds : null;
  state.activeAgentSkillIds = agent ? (agent.skillIds ?? null) : null;
  state.activeAgentMcpExcludedServerIds = agent ? (agent.mcpExcludedServerIds ?? null) : null;

  document.dispatchEvent(new CustomEvent('session-switched', {
    // 要定位到具体消息时必须跳过内建的「150ms 恢复上次滚动位置」，
    // 否则我们刚滚过去的位置会在下一拍被它拽回去（收藏/搜索也是这么做的）
    detail: {
      sessionId,
      previousSessionId,
      previousMessageHistory,
      ...(focusMessageId ? { skipScrollRestore: true } : {}),
    }
  }));

  // 用户已切回该会话查看，清除"完成待查看"标记
  clearSessionCompleted(sessionId);

  // 复用上方 Promise.all 已取的 sessionsData，避免 renderSessionTabs 内部重复全量读库
  renderSessionTabs(sessionsData);
  updateUIControls();
  renderAgentSelector();
  
  // 刷新收藏面板（会话切换后更新收藏列表和按钮状态）：
  // 排到首屏绘制之后再做，且执行前校验会话没再变（旧会话的结果不能刷到新会话上；
  // 真的又切了，那一次切换会自己再安排一轮刷新）
  try {
    const { refreshBookmarkPanel, updateBookmarkButtons } = await import('./bookmark-panel.js');
    runAfterPaint(() => {
      if (state.activeSessionId !== sessionId) return;
      refreshBookmarkPanel();
      // 延迟更新按钮状态，确保 DOM 已渲染
      setTimeout(() => {
        if (state.activeSessionId !== sessionId) return;
        updateBookmarkButtons();
      }, 100);
    });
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

/** AI 生成会话标题的单次超时：慢网关下也不能让弹窗一直转圈 */
const AI_TITLE_TIMEOUT_MS = 20000;

/**
 * 显示会话重命名弹窗
 */
function showRenameModal(session) {
  const modal = document.getElementById('sessionRenameModal');
  const input = document.getElementById('sessionRenameInput');
  const aiBtn = document.getElementById('sessionRenameAiBtn');
  const confirmBtn = document.getElementById('sessionRenameConfirmBtn');
  const cancelBtn = document.getElementById('sessionRenameCancelBtn');
  const closeBtn = document.getElementById('sessionRenameCloseBtn');

  if (!modal || !input) return;

  input.value = session.title;

  // AI 生成标题：每次点击都重新请求，不满意可反复点
  let aiAbort = null;
  let aiToken = 0;
  const stopAi = () => {
    aiToken += 1;
    if (aiAbort) {
      try { aiAbort.abort(); } catch { /* 已结束 */ }
      aiAbort = null;
    }
    if (aiBtn) {
      aiBtn.classList.remove('loading');
      aiBtn.disabled = false;
    }
  };

  const onGenerateTitle = async () => {
    if (!aiBtn || aiBtn.classList.contains('loading')) return;
    const token = ++aiToken;
    const controller = new AbortController();
    aiAbort = controller;
    aiBtn.classList.add('loading');
    aiBtn.disabled = true;
    const timeoutId = setTimeout(() => {
      try { controller.abort(); } catch { /* 已结束 */ }
    }, AI_TITLE_TIMEOUT_MS);

    try {
      // 当前会话直接读内存历史，其它会话读库（列表摘要里没有消息）
      const record = session.id === state.activeSessionId
        ? { messageHistory: state.messageHistory, model: state.currentModel }
        : await getSession(session.id);
      const history = record?.messageHistory || [];
      const digest = buildConversationDigest(history);
      if (!digest) {
        showToast(t('session.aiTitleEmpty'), 'info');
        return;
      }
      // 跟随最后一轮用户消息实际使用的模型/厂商，与该会话的对话保持一致
      let usedModel = '';
      let usedProviderId = '';
      for (let i = history.length - 1; i >= 0; i--) {
        const entry = history[i];
        if (entry?.role !== 'user') continue;
        usedModel = entry.usedModel || '';
        usedProviderId = entry.usedProviderId || '';
        break;
      }
      const title = await generateSessionTitle({
        digest,
        // 已经生成过一次时，避免再给一个一模一样的建议
        avoid: input.value.trim(),
        // 标题跟随界面语言：中文界面出中文标题，英文界面出英文标题
        language: getLanguage(),
        model: usedModel || record?.model || state.currentModel,
        providerProfileId: usedProviderId,
        sessionId: session.id || '',
        signal: controller.signal,
      });
      if (token !== aiToken) return;
      if (!title) {
        showToast(t('session.aiTitleFailed'), 'error');
        return;
      }
      input.value = title;
      input.focus();
    } catch (err) {
      logger.debug('[SessionUI] generate title failed:', err?.message || err);
      if (token === aiToken) showToast(t('session.aiTitleFailed'), 'error');
    } finally {
      clearTimeout(timeoutId);
      if (aiAbort === controller) aiAbort = null;
      if (token === aiToken && aiBtn) {
        aiBtn.classList.remove('loading');
        aiBtn.disabled = false;
      }
    }
  };

  const cleanup = () => {
    modal.classList.remove('show');
    stopAi();
    confirmBtn.removeEventListener('click', onConfirm);
    cancelBtn.removeEventListener('click', onCancel);
    closeBtn.removeEventListener('click', onCancel);
    aiBtn?.removeEventListener('click', onGenerateTitle);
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
  aiBtn?.addEventListener('click', onGenerateTitle);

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

  // 收藏 / 取消收藏（与会话列表行内星标同一套语义：只切标记位，不移动会话）
  const favorited = !!session.favoritedAt;
  const favoriteItem = createMenuItem(
    favorited ? t('session.unfavorite') : t('session.favorite'),
    favoriteStarSvg(favorited, 14),
    async () => {
      menu.remove();
      await toggleFavoriteFlow(session);
    }
  );
  menu.appendChild(favoriteItem);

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

  // 项目资产（.ai-helper）：按该会话的工作目录打开，和当前活跃会话无关
  const projectItem = createMenuItem(t('session.projectAssets'), '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>', async () => {
    menu.remove();
    const { openProjectPanel } = await import('./project-panel.js');
    await openProjectPanel({ sessionId: session.id });
  });
  menu.appendChild(projectItem);

  // 归档会话（可逆：归档后从标签栏/会话列表消失，但消息与目录绑定全留着）
  const archiveItem = createMenuItem(t('session.archive'), '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>', async () => {
    menu.remove();
    await archiveSessionFlow(session.id);
  });
  menu.appendChild(archiveItem);

  // 清空会话（只清消息、保留会话本身）
  const clearItem = createMenuItem(t('session.clearSession'), ROW_MENU_ICONS.clear, async () => {
    menu.remove();
    await clearSessionFlow(session.id, session);
  });
  menu.appendChild(clearItem);

  // 删除会话（有内容进回收站保留 30 天；空会话无回收价值，直接物理删除）
  const deleteItem = createMenuItem(t('session.closeSession'), '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>', async () => {
    menu.remove();
    // 空会话直接删除，无需弹框确认
    if (await isSessionEmpty(session)) {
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
  const previousMessageHistory = state.messageHistory;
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
    state.activeAgentSkillIds = agent ? (agent.skillIds ?? null) : null;
    state.activeAgentMcpExcludedServerIds = agent ? (agent.mcpExcludedServerIds ?? null) : null;
  } else {
    state.activeAgentToolIds = null;
    state.activeAgentSkillIds = null;
    state.activeAgentMcpExcludedServerIds = null;
  }

  document.dispatchEvent(new CustomEvent('session-switched', {
    detail: { sessionId: state.activeSessionId, previousSessionId, previousMessageHistory }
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
  await deleteSessionFlow(session);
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
