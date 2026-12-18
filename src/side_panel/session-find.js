// session-find.js - 会话内查找条（类似浏览器 Ctrl+F：原地高亮 + 计数 + 上/下一个）
// 入口两处且互斥：
//   1. 左侧会话栏展开时，当前会话标题栏（#chatSessionBar）右侧搜索按钮
//   2. 标签栏模式时，会话标签悬停浮层（.session-tab-hover-card）右侧搜索按钮
// 只搜索当前会话消息区（#chatContainer 内的 .message / .message-wrapper），
// 排除按钮、页脚工具栏、思考/状态指示等非正文文本。
import { t, registerTranslations } from '../shared/i18n.js';
import { resolveHistoryNav } from './input-history-nav.js';

registerTranslations('zh', {
  sessionFind: {
    placeholder: '在当前会话中查找...',
    prev: '上一个 (Shift+Enter)',
    next: '下一个 (Enter)',
    close: '关闭 (Esc)',
    clear: '清空输入',
    minChars: '至少 {count} 个字符',
    noResult: '无结果',
  },
});
registerTranslations('en', {
  sessionFind: {
    placeholder: 'Find in current session...',
    prev: 'Previous (Shift+Enter)',
    next: 'Next (Enter)',
    close: 'Close (Esc)',
    clear: 'Clear input',
    minChars: 'At least {count} chars',
    noResult: 'No results',
  },
});

const FIND_HISTORY_KEY = 'sessionFindInputHistory';
const FIND_HISTORY_MAX = 20;
/** 输入检索防抖：逐键全量高亮/重扫消息 DOM 太频繁，停止输入一小段时间后再查 */
const INPUT_SEARCH_DEBOUNCE_MS = 180;
/** 最小检索字符数：单字符匹配面太大、实用价值低，至少 2 个字符才触发检索 */
const MIN_QUERY_LENGTH = 2;
/** 单次同步扫描时间预算，超出后让出主线程继续下一批，避免长会话检索卡死界面 */
const SCAN_CHUNK_BUDGET_MS = 12;

/** 消息流式更新触发重查的防抖间隔（每次 DOM 变动都重扫会打断阅读） */
const OBSERVE_DEBOUNCE_MS = 300;
/** 不属于消息正文、不参与匹配的节点 */
const SKIP_SELECTOR = [
  '.message-footer', '.message-toolbar', '.thinking-indicator', '.stream-status',
  '.export-dropdown', '.session-find-bar', '.session-tab-hover-card',
].join(',');
/** 整棵子树都不参与搜索的标签 */
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'SELECT', 'BUTTON', 'SVG', 'CANVAS', 'TEMPLATE']);

let barEl = null;
let inputEl = null;
let clearEl = null;
let countEl = null;
let matches = [];
let currentIndex = -1;
let observer = null;
let observeTimer = null;
let resizeObserver = null;
let initialized = false;
let findHistory = [];
let findHistoryIndex = -1;
let findHistoryLoaded = false;
let searchDebounceTimer = null;
let scanRunId = 0;
let chunkTimer = null;
let scanning = false;

/** 取消进行中的扫描/定时分批任务（并可选清掉旧高亮/计数） */
function abortScan({ clear = false, blankCount = false } = {}) {
  scanRunId++;
  scanning = false;
  if (chunkTimer) {
    clearTimeout(chunkTimer);
    chunkTimer = null;
  }
  disconnectObserver();
  if (clear) clearHighlights();
  if (blankCount && countEl) {
    countEl.textContent = '';
    countEl.classList.remove('is-empty');
  }
}

function cancelScheduledSearch() {
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = null;
  }
}

function scheduleInputSearch() {
  cancelScheduledSearch();
  searchDebounceTimer = setTimeout(() => {
    searchDebounceTimer = null;
    if (barEl && barEl.classList.contains('show')) runSearch({ resetIndex: true });
  }, INPUT_SEARCH_DEBOUNCE_MS);
}

function loadFindHistory() {
  if (findHistoryLoaded) return;
  findHistoryLoaded = true;
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.get([FIND_HISTORY_KEY], (result) => {
        if (Array.isArray(result?.[FIND_HISTORY_KEY])) findHistory = result[FIND_HISTORY_KEY];
      });
    }
  } catch {
    // 非扩展上下文，忽略
  }
}

function addToFindHistory(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return;
  const idx = findHistory.indexOf(trimmed);
  if (idx !== -1) findHistory.splice(idx, 1);
  findHistory.push(trimmed);
  if (findHistory.length > FIND_HISTORY_MAX) findHistory.shift();
  findHistoryIndex = -1;
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.set({ [FIND_HISTORY_KEY]: findHistory });
    }
  } catch {
    // 非扩展上下文，忽略
  }
}

function updateClearVisibility() {
  // 始终占位，只切换可见性，避免清空按钮显隐导致输入框宽度/位置跳动
  if (clearEl) clearEl.style.visibility = inputEl && inputEl.value ? 'visible' : 'hidden';
}

function ensureBar() {
  if (barEl || typeof document === 'undefined') return barEl;
  barEl = document.createElement('div');
  barEl.className = 'session-find-bar';
  barEl.id = 'sessionFindBar';
  barEl.setAttribute('role', 'search');
  barEl.innerHTML = `
    <input class="session-find-input" id="sessionFindInput" type="text" placeholder="${t('sessionFind.placeholder')}" autocomplete="off" />
    <button class="session-find-clear" id="sessionFindClear" type="button" title="${t('sessionFind.clear')}" aria-label="${t('sessionFind.clear')}" style="visibility:hidden">
      <svg viewBox="0 0 16 16" fill="currentColor"><path d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z"/></svg>
    </button>
    <span class="session-find-count" id="sessionFindCount"></span>
    <button class="session-find-btn" id="sessionFindPrev" type="button" title="${t('sessionFind.prev')}" aria-label="${t('sessionFind.prev')}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>
    </button>
    <button class="session-find-btn" id="sessionFindNext" type="button" title="${t('sessionFind.next')}" aria-label="${t('sessionFind.next')}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
    </button>
    <button class="session-find-btn" id="sessionFindClose" type="button" title="${t('sessionFind.close')}" aria-label="${t('sessionFind.close')}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
    </button>
  `;
  inputEl = barEl.querySelector('.session-find-input');
  clearEl = barEl.querySelector('.session-find-clear');
  countEl = barEl.querySelector('.session-find-count');
  loadFindHistory();

  inputEl.addEventListener('input', () => {
    findHistoryIndex = -1;
    updateClearVisibility();
    const query = inputEl.value.trim();
    cancelScheduledSearch();
    // 立即中止上一轮扫描并清掉旧高亮，防止旧任务继续改 DOM，也避免旧结果残留
    abortScan({ clear: true, blankCount: query.length >= MIN_QUERY_LENGTH });
    if (query.length < MIN_QUERY_LENGTH) {
      // 低于最小字符数无需等待防抖，立即显示提示
      runSearch({ resetIndex: true });
    } else {
      scheduleInputSearch();
    }
  });
  inputEl.addEventListener('keydown', onInputKeydown);
  clearEl.addEventListener('click', () => {
    cancelScheduledSearch();
    inputEl.value = '';
    findHistoryIndex = -1;
    updateClearVisibility();
    runSearch({ resetIndex: true });
    inputEl.focus();
  });
  barEl.querySelector('#sessionFindPrev').addEventListener('click', () => stepMatch(-1));
  barEl.querySelector('#sessionFindNext').addEventListener('click', () => {
    // 正在等待防抖时先立即按当前输入检索，再跳到下一个
    if (searchDebounceTimer) {
      cancelScheduledSearch();
      runSearch({ resetIndex: true });
    }
    stepMatch(1);
  });
  barEl.querySelector('#sessionFindClose').addEventListener('click', () => closeSessionFind());

  document.body.appendChild(barEl);
  return barEl;
}

function onInputKeydown(e) {
  // 输入法组合期间的 Enter 用于上屏，不能当成「下一个」
  if (e.isComposing) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    addToFindHistory(inputEl.value);
    stepMatch(e.shiftKey ? -1 : 1);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closeSessionFind();
  } else {
    // ↑/↓ 翻查找记忆（沿用项目搜索框的统一行为）
    const res = resolveHistoryNav({
      key: e.key,
      value: inputEl.value,
      caret: inputEl.value.length,
      history: findHistory,
      index: findHistoryIndex,
    });
    if (res.handled) {
      e.preventDefault();
      e.stopPropagation();
      findHistoryIndex = res.index;
      inputEl.value = res.value || '';
      inputEl.selectionStart = inputEl.selectionEnd = inputEl.value.length;
      updateClearVisibility();
      cancelScheduledSearch();
      runSearch({ resetIndex: true });
    }
  }
}

/** 固定在聊天区右上角（浏览器查找条位置），侧栏开合/窗口缩放时跟随 */
function positionBar() {
  if (!barEl) return;
  const chat = document.getElementById('chatContainer');
  if (!chat) return;
  const rect = chat.getBoundingClientRect();
  const margin = 10;
  barEl.style.top = `${Math.round(rect.top + margin)}px`;
  barEl.style.right = `${Math.round(Math.max(margin, window.innerWidth - rect.right + margin))}px`;
}

function bindChatResizeObserver() {
  if (resizeObserver || typeof ResizeObserver === 'undefined') return;
  const chat = document.getElementById('chatContainer');
  if (!chat) return;
  resizeObserver = new ResizeObserver(positionBar);
  resizeObserver.observe(chat);
}

/**
 * 隐藏/折叠容器选择器：折叠的工具调用面板、思考过程等整棵子树不参与搜索。
 * 用选择器命中替代对全量 DOM 逐个调用 getComputedStyle：长会话（几十轮、数万节点）
 * 里逐元素计算样式会强制反复样式计算，是检索卡死的主因。
 */
const HIDDEN_SELECTOR = [
  '.tool-call-item:not(.expanded) > .tool-call-body',
  '.tool-call-group:not(.expanded) > .tool-call-group-body',
  '.thinking-process.collapsed .thinking-process-body',
  '.timestamps-hidden .message-time',
  '.hidden',
  '[hidden]',
].join(',');

function isElementHidden(el) {
  if (el.hidden === true) return true;
  if (el.matches && el.matches(HIDDEN_SELECTOR)) return true;
  // 兜底：只对极少见的「带内联样式/类名疑似折叠」元素做计算样式判断，
  // 其余元素不调用 getComputedStyle，避免长会话全量样式计算把主线程卡死
  const className = typeof el.className === 'string' ? el.className : '';
  const suspect = el.hasAttribute('style') || /collaps|invisible|closed/i.test(className);
  if (suspect) {
    if (typeof getComputedStyle === 'function') {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.contentVisibility === 'hidden') return true;
      if (style.maxHeight === '0px') {
        const oy = style.overflowY || style.overflow;
        const ox = style.overflowX || style.overflow;
        if (oy === 'hidden' || oy === 'clip' || ox === 'hidden' || ox === 'clip') return true;
      }
    }
  }
  return false;
}

/**
 * 收集某个消息容器内可搜索的文本节点。
 * 只遍历「文本里确实含有检索词」的消息，不扫描整份会话 DOM；
 * 隐藏容器命中即在元素上 FILTER_REJECT 剪掉整棵子树。
 */
function collectTextNodesInRoot(root) {
  const nodes = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
      const el = node;
      if (SKIP_TAGS.has(el.tagName)) return NodeFilter.FILTER_REJECT;
      if (el.matches && el.matches(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
      if (isElementHidden(el)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_SKIP;
    },
  });
  let node = walker.nextNode();
  while (node) {
    nodes.push(node);
    node = walker.nextNode();
  }
  return nodes;
}

/** 取出消息容器列表，并过滤掉文本完全不含检索词的消息（大小写不敏感） */
function collectCandidateRoots(qLower) {
  const chat = document.getElementById('chatContainer');
  if (!chat) return [];
  const roots = [];
  const candidates = chat.querySelectorAll('.message, .message-wrapper');
  for (const el of candidates) {
    // 跳过被其它消息容器包裹的嵌套节点，避免重复匹配
    if (el.parentElement && el.parentElement.closest('.message, .message-wrapper')) continue;
    if (isElementHidden(el)) continue;
    const text = el.textContent;
    if (!text || !text.toLowerCase().includes(qLower)) continue;
    roots.push(el);
  }
  return roots;
}

/** 把单个文本节点里的所有匹配包成 <mark>，按文档顺序推入 matches */
function highlightNode(node, query, qLower = query.toLowerCase()) {
  const text = node.nodeValue;
  const lower = text.toLowerCase();
  const q = qLower;
  let idx = lower.indexOf(q);
  if (idx === -1) return;
  const parent = node.parentNode;
  if (!parent) return;

  const frag = document.createDocumentFragment();
  let pos = 0;
  while (idx !== -1) {
    if (idx > pos) frag.appendChild(document.createTextNode(text.slice(pos, idx)));
    const mark = document.createElement('mark');
    mark.className = 'session-find-match';
    mark.textContent = text.slice(idx, idx + query.length);
    frag.appendChild(mark);
    matches.push(mark);
    pos = idx + query.length;
    idx = lower.indexOf(q, pos);
  }
  if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
  parent.replaceChild(frag, node);
}

/** 撤销所有高亮，恢复成原始文本节点（DOM 结构完全还原） */
function clearHighlights() {
  if (matches.length > 0) {
    const parents = new Set();
    for (const mark of matches) {
      const parent = mark.parentNode;
      if (!parent) continue;
      parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
      parents.add(parent);
    }
    parents.forEach((parent) => parent.normalize());
  }
  matches = [];
  currentIndex = -1;
}

function updateCount() {
  if (!countEl) return;
  const query = inputEl ? inputEl.value.trim() : '';
  if (!query) {
    countEl.textContent = '';
    countEl.classList.remove('is-empty');
    return;
  }
  if (query.length < MIN_QUERY_LENGTH) {
    countEl.textContent = t('sessionFind.minChars', { count: MIN_QUERY_LENGTH });
    countEl.classList.remove('is-empty');
    return;
  }
  if (matches.length === 0) {
    countEl.textContent = t('sessionFind.noResult');
    countEl.classList.add('is-empty');
    return;
  }
  countEl.classList.remove('is-empty');
  countEl.textContent = `${currentIndex + 1}/${matches.length}`;
}

function applyCurrentMatch({ scroll = true } = {}) {
  matches.forEach((mark, i) => mark.classList.toggle('is-current', i === currentIndex));
  updateCount();
  const current = matches[currentIndex];
  if (current && scroll) {
    current.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

function stepMatch(direction) {
  if (scanning || matches.length === 0) return;
  currentIndex = (currentIndex + direction + matches.length) % matches.length;
  applyCurrentMatch();
}

function disconnectObserver() {
  if (observeTimer) {
    clearTimeout(observeTimer);
    observeTimer = null;
  }
  if (observer) observer.disconnect();
}

/** 流式输出/重新渲染会替换消息 DOM，期间防抖重查，保持高亮与计数有效 */
function connectObserver() {
  const chat = document.getElementById('chatContainer');
  if (!chat || typeof MutationObserver === 'undefined') return;
  if (!observer) {
    observer = new MutationObserver(() => {
      if (!barEl || !barEl.classList.contains('show') || observeTimer) return;
      observeTimer = setTimeout(() => {
        observeTimer = null;
        if (barEl && barEl.classList.contains('show') && inputEl
          && inputEl.value.trim().length >= MIN_QUERY_LENGTH) {
          // 流式期间后台重扫不滚动视口，避免把正在阅读的位置反复拽走
          runSearch({ resetIndex: false, scroll: false });
        }
      }, OBSERVE_DEBOUNCE_MS);
    });
  }
  observer.observe(chat, { childList: true, subtree: true, characterData: true });
}

/**
 * 重扫当前会话：先解除观察并清掉旧高亮，再按新内容重建（避免观察器被自身改动触发）。
 * 长会话按消息分片扫描，每片最多占用约 12ms，超时通过 setTimeout 让出主线程，
 * 这样几十轮历史也不会让界面卡死；新查询会递增 scanRunId 直接作废旧扫描。
 */
function runSearch({ resetIndex = true, scroll = true } = {}) {
  const query = inputEl ? inputEl.value.trim() : '';
  const previousIndex = currentIndex;
  abortScan();
  clearHighlights();
  if (query.length < MIN_QUERY_LENGTH) {
    updateCount();
    return;
  }

  const runId = scanRunId;
  scanning = true;
  if (countEl) {
    countEl.textContent = '';
    countEl.classList.remove('is-empty');
  }
  const qLower = query.toLowerCase();
  const roots = collectCandidateRoots(qLower);
  const now = () => (typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now());
  let rootIndex = 0;

  const step = () => {
    chunkTimer = null;
    if (runId !== scanRunId) return;
    const start = now();
    while (rootIndex < roots.length) {
      const nodes = collectTextNodesInRoot(roots[rootIndex++]);
      for (const node of nodes) highlightNode(node, query, qLower);
      if (now() - start >= SCAN_CHUNK_BUDGET_MS) break;
    }
    if (runId !== scanRunId) return;
    if (rootIndex < roots.length) {
      // 让出主线程，下一轮事件循环继续扫描，输入/滚动等交互不会被长时间阻塞
      chunkTimer = setTimeout(step, 0);
      return;
    }
    scanning = false;
    if (matches.length > 0) {
      currentIndex = resetIndex ? 0 : Math.min(Math.max(previousIndex, 0), matches.length - 1);
      applyCurrentMatch({ scroll });
    } else {
      currentIndex = -1;
      updateCount();
    }
    if (barEl && barEl.classList.contains('show')) connectObserver();
  };
  step();
}

/** 打开会话内查找条（已打开时聚焦并保留原查询） */
export function openSessionFind() {
  if (!ensureBar()) return;
  bindChatResizeObserver();
  barEl.classList.add('show');
  positionBar();
  updateClearVisibility();
  inputEl.focus();
  inputEl.select();
  cancelScheduledSearch();
  abortScan({ clear: true });
  runSearch({ resetIndex: true });
  // 通知其它浮层（如会话文件产物抽屉）让位，避免两根浮层叠在对话区右上角互相遮挡
  document.dispatchEvent(new CustomEvent('session-find-opened'));
}

/** 关闭查找条并清除全部高亮 */
export function closeSessionFind() {
  if (!barEl) return;
  cancelScheduledSearch();
  abortScan({ clear: true });
  if (inputEl && inputEl.value.trim()) addToFindHistory(inputEl.value);
  disconnectObserver();
  clearHighlights();
  barEl.classList.remove('show');
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
  updateCount();
}

/** 初始化（幂等）：Esc 关闭、会话切换关闭、窗口缩放时重定位 */
export function initSessionFind() {
  if (initialized || typeof document === 'undefined') return;
  initialized = true;
  ensureBar();
  document.addEventListener('session-switched', () => {
    if (barEl && barEl.classList.contains('show')) closeSessionFind();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && barEl && barEl.classList.contains('show')) closeSessionFind();
  });
  // Alt+Shift+F：打开/聚焦会话内查找（沿用 Alt+字母约定；Alt+F 已给全屏，Shift 组合与它区分且空闲）
  document.addEventListener('keydown', (e) => {
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyF') {
      e.preventDefault();
      if (!e.repeat) openSessionFind();
    }
  });
  window.addEventListener('resize', () => {
    if (barEl && barEl.classList.contains('show')) positionBar();
  });
}
