// session-switcher.js - 类 Alt+Tab 的会话切换器
// Alt+W：切到上一个使用的会话；按住 Alt 连续按 W 循环，Alt+Shift+W 反向；松开 Alt 确认，Esc 取消。
// 只在侧边栏聚焦时生效（页面内快捷键），只改当前激活会话，不动会话列表排序。

import state from './state.js';
import logger from '../shared/logger.js';
import { t } from '../shared/i18n.js';
import {
  handleSessionSwitch,
  newSession,
  handleDuplicateSession,
  archiveSessionFlow,
  deleteSessionFlow,
  formatSessionTime,
} from './session-manager-ui.js';
import { getAgentDefaultWorkdir, getProxyAgentConfig } from '../shared/workdir-scope.js';

const OVERLAY_CLASS = 'session-switcher-overlay';
const MRU_STORAGE_KEY = 'aiHelper.sessionSwitcherMru';

let mru = [];
let isOpen = false;
let ordered = [];
let selectedIndex = 0;
let overlayEl = null;
let listEl = null;
let headingEl = null;
let counterEl = null;
let newBtnEl = null;
let closeBtnEl = null;
let hintEl = null;
let committing = false;
let initialized = false;
// 加载 chrome.storage.local 期间若已有新切换，避免被旧数据覆盖
let mruDirty = false;
// 未绑定工作目录的会话回落到代理默认目录，需要代理 id 与默认目录一起判定
let proxyAgentId = null;
let defaultWorkdir = '';

const chromeStore = typeof chrome !== 'undefined' && chrome.storage?.local
  ? chrome.storage.local
  : null;

function parseMru(value) {
  let arr = value;
  if (typeof value === 'string') {
    try { arr = JSON.parse(value || '[]'); } catch { return []; }
  }
  return Array.isArray(arr) ? arr.filter(id => typeof id === 'string') : [];
}

function persistMruCache() {
  try {
    sessionStorage.setItem(MRU_STORAGE_KEY, JSON.stringify(mru));
  } catch { /* 忽略 */ }
}

function persistMruStore() {
  if (!chromeStore) return;
  try {
    const pending = chromeStore.set({ [MRU_STORAGE_KEY]: mru });
    pending?.catch?.(() => {});
  } catch { /* 忽略 */ }
}

function persistMru() {
  persistMruCache();
  persistMruStore();
}

async function loadMru() {
  // 先同步读窗口内缓存，保证首次打开即可用；再以 chrome.storage.local 为准（跨窗口/重启保留）
  try {
    mru = parseMru(sessionStorage.getItem(MRU_STORAGE_KEY));
  } catch { /* 存储不可用则退回内存序 */ }
  if (!chromeStore) return;
  try {
    const result = await chromeStore.get([MRU_STORAGE_KEY]);
    const stored = parseMru(result?.[MRU_STORAGE_KEY]);
    if (mruDirty) {
      // 加载期间用户已经切过会话：保留更新的内存顺序，把持久化里的旧记录补齐在后面
      mru = [...mru, ...stored.filter(id => !mru.includes(id))];
    } else {
      mru = stored;
    }
    persistMru();
  } catch { /* 读写失败时继续使用缓存顺序 */ }
}

function remember(id) {
  if (!id) return;
  mruDirty = true;
  mru = [id, ...mru.filter(x => x !== id)];
  persistMru();
}

/** 当前会话 + 最近使用顺序 + 其余会话按最近活跃时间（updatedAt）倒序补齐 */
function buildOrderedSessions() {
  const sessions = state.sessions || [];
  const byId = new Map(sessions.map(s => [s.id, s]));

  // 顺手清理 MRU 中已删除 / 归档 / 失效的会话 ID，避免无效数据长期留在存储里
  if (sessions.length > 0) {
    const before = mru.length;
    mru = mru.filter(id => byId.has(id));
    if (mru.length !== before) persistMru();
  }

  const result = [];
  const push = (id) => {
    const session = id ? byId.get(id) : null;
    if (session && !result.some(s => s.id === session.id)) result.push(session);
  };
  push(state.activeSessionId);
  mru.forEach(push);
  // 从未进过 MRU 的会话：按最近活跃时间倒序作为兜底，而非固定按手动列表顺序
  const rest = sessions
    .filter(s => !result.some(r => r.id === s.id))
    .sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime());
  result.push(...rest);
  return result;
}

/**
 * 读取当前代理 id 与代理默认目录：未绑定工作目录的会话靠它回填目录行。
 * 默认目录有 5s 缓存，重复打开浮层不会重复打网络。
 */
async function loadWorkdirDefaults() {
  try {
    const [cfg, workdir] = await Promise.all([getProxyAgentConfig(), getAgentDefaultWorkdir()]);
    const nextAgentId = cfg?.id || null;
    const nextWorkdir = workdir || '';
    const changed = nextAgentId !== proxyAgentId || nextWorkdir !== defaultWorkdir;
    proxyAgentId = nextAgentId;
    defaultWorkdir = nextWorkdir;
    return changed;
  } catch {
    return false;
  }
}

/**
 * 条目展示的目录：显式绑定且绑定时代理就是当前代理才生效，
 * 其余回落到代理默认目录 —— 与 resolveWorkdirForSession 的口径一致，
 * 避免出现「部分条目有目录、部分空白」。
 */
function resolveSessionWorkdir(session) {
  const bound = session?.workdir || '';
  const ownerAgentId = session?.workdirAgentId || '';
  if (bound && ownerAgentId && proxyAgentId && ownerAgentId === proxyAgentId) return bound;
  return defaultWorkdir;
}

/** 默认目录是异步拿到的：打开浮层后补齐此前留空的目录行 */
function updateItemWorkdirs() {
  if (!listEl) return;
  Array.from(listEl.children).forEach((item, index) => {
    const session = ordered[index];
    const meta = item.querySelector('.session-switcher-meta');
    if (!session || !meta) return;
    const text = resolveSessionWorkdir(session);
    meta.textContent = text;
    meta.title = text;
    meta.hidden = !text;
  });
}

function ensureOverlay() {
  if (overlayEl) return;
  overlayEl = document.createElement('div');
  overlayEl.className = OVERLAY_CLASS;

  const card = document.createElement('div');
  card.className = 'session-switcher-card';

  const header = document.createElement('div');
  header.className = 'session-switcher-header';
  headingEl = document.createElement('span');
  headingEl.className = 'session-switcher-heading';
  counterEl = document.createElement('span');
  counterEl.className = 'session-switcher-counter';

  // 顶部“新建会话”入口：切换时没有合适目标可直接新建
  newBtnEl = document.createElement('button');
  newBtnEl.type = 'button';
  newBtnEl.className = 'session-switcher-new';
  newBtnEl.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>';
  const newLabel = document.createElement('span');
  newLabel.className = 'session-switcher-new-label';
  newBtnEl.appendChild(newLabel);
  newBtnEl.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isOpen) return;
    closeOverlay();
    Promise.resolve(newSession()).catch((err) => {
      logger.warn('[SessionSwitcher] create session failed:', err?.message || err);
    });
  });

  // 右上角关闭按钮：等同取消切换，保持当前会话不变
  closeBtnEl = document.createElement('button');
  closeBtnEl.type = 'button';
  closeBtnEl.className = 'session-switcher-close';
  closeBtnEl.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6L6 18M6 6l12 12"/></svg>';
  closeBtnEl.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    cancel();
  });

  const actions = document.createElement('div');
  actions.className = 'session-switcher-actions';
  actions.append(counterEl, newBtnEl, closeBtnEl);
  header.append(headingEl, actions);

  listEl = document.createElement('div');
  listEl.className = 'session-switcher-list';

  const footer = document.createElement('div');
  footer.className = 'session-switcher-footer';
  hintEl = document.createElement('span');
  hintEl.className = 'session-switcher-hint';
  footer.appendChild(hintEl);

  card.append(header, listEl, footer);
  overlayEl.appendChild(card);
  document.body.appendChild(overlayEl);
}

/** 只同步高亮与计数，不重建列表 DOM（避免鼠标悬停 / 键盘循环时闪烁） */
function updateSelection() {
  if (!listEl) return;
  const items = listEl.children;
  for (let i = 0; i < items.length; i++) {
    const selected = i === selectedIndex;
    items[i].classList.toggle('selected', selected);
    if (selected) items[i].scrollIntoView?.({ block: 'nearest' });
  }
  counterEl.textContent = ordered.length ? `${selectedIndex + 1} / ${ordered.length}` : '0 / 0';
}

/**
 * 条目行操作按钮：点击先关浮层再执行，避免动作结果回来时浮层还挂在失效数据上；
 * 同时阻止冒泡，避免顺带触发整行的「切换到该会话」。
 */
function createItemAction({ className, title, icon, danger = false, run }) {
  const btn = document.createElement('span');
  btn.className = `session-switcher-action ${className}${danger ? ' danger' : ''}`;
  btn.title = title;
  btn.setAttribute('role', 'button');
  btn.innerHTML = icon;
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isOpen) return;
    closeOverlay();
    Promise.resolve().then(run).catch((err) => {
      logger.warn('[SessionSwitcher] item action failed:', err?.message || err);
    });
  });
  return btn;
}

function renderOverlay() {
  if (!listEl) return;
  headingEl.textContent = t('session.switcherTitle');
  hintEl.textContent = t('session.switcherHint');
  newBtnEl.querySelector('.session-switcher-new-label').textContent = t('session.newSession');
  closeBtnEl.title = t('session.switcherClose');
  closeBtnEl.setAttribute('aria-label', t('session.switcherClose'));
  listEl.innerHTML = '';

  if (ordered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'session-switcher-empty';
    empty.textContent = t('session.switcherEmpty');
    listEl.appendChild(empty);
    updateSelection();
    return;
  }

  ordered.forEach((session, index) => {
    const item = document.createElement('div');
    item.className = 'session-switcher-item';
    item.dataset.sessionId = session.id;
    if (index === selectedIndex) item.classList.add('selected');

    // 固定图标槽：默认会话图标 / 执行中 / 完成待查看圆点，占位恒定避免文字左右跳动
    const iconSlot = document.createElement('span');
    iconSlot.className = 'session-switcher-icon';
    const isRunning = session.isGenerating || state.generatingSessionIds.has(session.id);
    const isCompleted = !isRunning
      && state.completedSessionIds.has(session.id)
      && session.id !== state.activeSessionId;
    if (isRunning || isCompleted) {
      const dot = document.createElement('span');
      dot.className = `session-switcher-dot${isRunning ? ' running' : ' completed'}`;
      if (isCompleted) dot.title = t('session.taskCompleted');
      iconSlot.appendChild(dot);
    } else {
      iconSlot.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
    }
    item.appendChild(iconSlot);

    const titleWrap = document.createElement('div');
    titleWrap.className = 'session-switcher-title-wrap';
    const title = document.createElement('span');
    title.className = 'session-switcher-title';
    title.textContent = session.title || t('session.newSession');
    title.title = title.textContent;
    titleWrap.appendChild(title);
    // 最近提问：与左栏 / 切会话列表一致，切换时能先确认最近聊的是什么
    const lastQuestion = typeof session.lastUserMessage === 'string' ? session.lastUserMessage.trim() : '';
    if (lastQuestion) {
      const question = document.createElement('span');
      question.className = 'session-switcher-question';
      question.textContent = lastQuestion;
      question.title = lastQuestion;
      titleWrap.appendChild(question);
    }
    // 目录行常驻：绑定值优先，未绑定回落到代理默认目录（异步拿到前先留空）
    const workdirText = resolveSessionWorkdir(session);
    const meta = document.createElement('span');
    meta.className = 'session-switcher-meta';
    meta.textContent = workdirText;
    meta.title = workdirText;
    meta.hidden = !workdirText;
    titleWrap.appendChild(meta);
    item.appendChild(titleWrap);

    if (session.id === state.activeSessionId) {
      const tag = document.createElement('span');
      tag.className = 'session-switcher-tag';
      tag.textContent = t('session.switcherCurrent');
      item.appendChild(tag);
    }

    // 最近活跃时间：悬停时淡出，把右侧空间让给行操作工具条
    const time = document.createElement('span');
    time.className = 'session-switcher-time';
    time.textContent = formatSessionTime(session.updatedAt);
    item.appendChild(time);

    // 行操作工具条（复制 / 归档 / 删除）：绝对定位覆盖在时间上，不参与布局、不产生悬停位移
    const actionBar = document.createElement('div');
    actionBar.className = 'session-switcher-item-actions';
    actionBar.append(
      createItemAction({
        className: 'duplicate',
        title: t('session.duplicate'),
        icon: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M6 8.5v7"/><path d="M18 8.5c0 4-6 3.5-6 3.5"/></svg>',
        run: () => handleDuplicateSession(session.id),
      }),
      createItemAction({
        className: 'archive',
        title: t('session.archive'),
        icon: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>',
        run: () => archiveSessionFlow(session.id),
      }),
      createItemAction({
        className: 'delete',
        title: t('session.closeSession'),
        danger: true,
        icon: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
        run: () => deleteSessionFlow(session),
      })
    );
    item.appendChild(actionBar);
    // 工具条自身的空白区域也不该被当成「切换会话」的点击
    actionBar.addEventListener('click', (e) => e.stopPropagation());

    // 悬停只由 CSS 给 hover 色，不改键盘选中起点；单击直接切换到该项
    item.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isOpen) return;
      void commit(index);
    });

    listEl.appendChild(item);
  });

  updateSelection();
}

function openOverlay(direction) {
  ordered = buildOrderedSessions();
  // 即使只有当前会话（或暂无会话）也允许打开：方便直接点顶部“新建会话”
  ensureOverlay();
  const currentIndex = ordered.findIndex(s => s.id === state.activeSessionId);
  if (currentIndex === -1) {
    selectedIndex = direction > 0 ? 0 : ordered.length - 1;
  } else {
    selectedIndex = (currentIndex + direction + ordered.length) % ordered.length;
  }
  isOpen = true;
  overlayEl.classList.add('show');
  renderOverlay();
  // 默认目录是异步取的（首次打开 / 换过代理）：拿到后补齐此前留空的目录行
  void loadWorkdirDefaults().then((changed) => {
    if (changed && isOpen) updateItemWorkdirs();
  });
  return true;
}

function moveSelection(direction) {
  if (ordered.length === 0) return;
  selectedIndex = (selectedIndex + direction + ordered.length) % ordered.length;
  updateSelection();
}

function closeOverlay() {
  isOpen = false;
  ordered = [];
  selectedIndex = 0;
  if (listEl) listEl.innerHTML = '';
  if (overlayEl) overlayEl.classList.remove('show');
}

function cancel() {
  if (isOpen) closeOverlay();
}

async function commit(targetIndex = selectedIndex) {
  if (!isOpen) return;
  const targetId = ordered[targetIndex]?.id || null;
  closeOverlay();
  if (!targetId || targetId === state.activeSessionId || committing) return;
  committing = true;
  try {
    await handleSessionSwitch(targetId);
  } catch (err) {
    logger.warn('[SessionSwitcher] switch failed:', err?.message || err);
  } finally {
    committing = false;
  }
}

function isTrigger(e) {
  return e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyW';
}

function onKeyDown(e) {
  if (isOpen) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      cancel();
      return;
    }
    if (!e.isComposing && isTrigger(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      moveSelection(e.shiftKey ? -1 : 1);
    }
    return;
  }
  if (e.isComposing || !isTrigger(e)) return;
  if (committing) {
    e.preventDefault();
    e.stopImmediatePropagation();
    return;
  }
  if (!openOverlay(e.shiftKey ? -1 : 1)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}

function onKeyUp(e) {
  if (!isOpen) return;
  // 松开 Alt（或 Alt 已抬起的任意 keyup）→ 确认当前高亮项
  if (e.key === 'Alt' || !e.altKey) {
    e.preventDefault();
    e.stopImmediatePropagation();
    void commit();
  }
}

export function initSessionSwitcher() {
  if (initialized) return;
  initialized = true;
  void loadMru();
  // 提前取代理默认目录：打开浮层时未绑定会话的目录行能直接有值
  void loadWorkdirDefaults();

  // 捕获阶段监听：优先于输入框等目标节点，避免 Esc/Alt+字母 被其他快捷键先消费
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('blur', cancel);

  document.addEventListener('session-switched', (e) => {
    const id = e.detail?.sessionId;
    if (id) remember(id);
    cancel();
  });
  document.addEventListener('session-deleted', (e) => {
    const id = e.detail?.sessionId;
    if (!id) return;
    mruDirty = true;
    mru = mru.filter(x => x !== id);
    persistMru();
  });
}
