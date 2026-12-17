// session-find.js - 会话内查找条（类似浏览器 Ctrl+F：原地高亮 + 计数 + 上/下一个）
// 入口两处且互斥：
//   1. 左侧会话栏展开时，当前会话标题栏（#chatSessionBar）右侧搜索按钮
//   2. 标签栏模式时，会话标签悬停浮层（.session-tab-hover-card）右侧搜索按钮
// 只搜索当前会话消息区（#chatContainer 内的 .message / .message-wrapper），
// 排除按钮、页脚工具栏、思考/状态指示等非正文文本。
import { t, registerTranslations } from '../shared/i18n.js';

registerTranslations('zh', {
  sessionFind: {
    placeholder: '在当前会话中查找...',
    prev: '上一个 (Shift+Enter)',
    next: '下一个 (Enter)',
    close: '关闭 (Esc)',
    noResult: '无结果',
  },
});
registerTranslations('en', {
  sessionFind: {
    placeholder: 'Find in current session...',
    prev: 'Previous (Shift+Enter)',
    next: 'Next (Enter)',
    close: 'Close (Esc)',
    noResult: 'No results',
  },
});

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
let countEl = null;
let matches = [];
let currentIndex = -1;
let observer = null;
let observeTimer = null;
let resizeObserver = null;
let initialized = false;

function ensureBar() {
  if (barEl || typeof document === 'undefined') return barEl;
  barEl = document.createElement('div');
  barEl.className = 'session-find-bar';
  barEl.id = 'sessionFindBar';
  barEl.setAttribute('role', 'search');
  barEl.innerHTML = `
    <input class="session-find-input" id="sessionFindInput" type="text" placeholder="${t('sessionFind.placeholder')}" autocomplete="off" />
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
  countEl = barEl.querySelector('.session-find-count');

  inputEl.addEventListener('input', () => runSearch({ resetIndex: true }));
  inputEl.addEventListener('keydown', onInputKeydown);
  barEl.querySelector('#sessionFindPrev').addEventListener('click', () => stepMatch(-1));
  barEl.querySelector('#sessionFindNext').addEventListener('click', () => stepMatch(1));
  barEl.querySelector('#sessionFindClose').addEventListener('click', () => closeSessionFind());

  document.body.appendChild(barEl);
  return barEl;
}

function onInputKeydown(e) {
  // 输入法组合期间的 Enter 用于上屏，不能当成「下一个」
  if (e.isComposing) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    stepMatch(e.shiftKey ? -1 : 1);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closeSessionFind();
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
 * 元素当前是否真正可见（折叠/隐藏的子树整体不参与搜索）。
 *
 * 只依据计算样式判断，不用 checkVisibility / 布局盒：长会话正文启用了
 * content-visibility:auto（styles.css 的 .markdown-body），屏幕外的消息会被浏览器
 * 跳过布局而没有布局盒，checkVisibility 会把它误判成不可见，导致漏搜；
 * 但这些文本仍在 DOM 里，滚动过去就能看见，必须参与搜索。
 *
 * 不可见的判定：
 *  - display:none（如未展开的工具调用面板，遍历时整棵子树会被剪掉）
 *  - visibility:hidden/collapse（可继承，子元素计算样式即覆盖）
 *  - content-visibility:hidden（显式跳过渲染）
 *  - max-height:0 + overflow:hidden/clip 的折叠面板（如收起的思考过程，
 *    元素仍在布局树里，只是被裁成 0 高）
 */
function isElementVisible(el) {
  if (typeof getComputedStyle !== 'function') return true;
  const style = getComputedStyle(el);
  if (style.display === 'none') return false;
  if (style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  if (style.contentVisibility === 'hidden') return false;
  if (style.maxHeight === '0px') {
    const oy = style.overflowY || style.overflow;
    const ox = style.overflowX || style.overflow;
    if (oy === 'hidden' || oy === 'clip' || ox === 'hidden' || ox === 'clip') return false;
  }
  return true;
}

/**
 * 收集可搜索文本节点。
 * 用元素+文本混合遍历：隐藏容器命中即在元素上 FILTER_REJECT 剪掉整棵子树，
 * 既不会搜到折叠内容，也避免对每个文本节点逐级回溯可见性。
 */
function collectTextNodes() {
  const chat = document.getElementById('chatContainer');
  if (!chat) return [];
  const nodes = [];
  const walker = document.createTreeWalker(chat, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        // 只搜消息区正文，欢迎页等非消息节点不参与
        if (!parent || !parent.closest('.message, .message-wrapper')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
      const el = node;
      if (SKIP_TAGS.has(el.tagName)) return NodeFilter.FILTER_REJECT;
      if (el.matches(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
      if (!isElementVisible(el)) return NodeFilter.FILTER_REJECT;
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

/** 把单个文本节点里的所有匹配包成 <mark>，按文档顺序推入 matches */
function highlightNode(node, query) {
  const text = node.nodeValue;
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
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
  if (matches.length === 0) return;
  const parents = new Set();
  for (const mark of matches) {
    const parent = mark.parentNode;
    if (!parent) continue;
    parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
    parents.add(parent);
  }
  parents.forEach((parent) => parent.normalize());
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
  if (matches.length === 0) return;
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
        if (barEl && barEl.classList.contains('show') && inputEl && inputEl.value.trim()) {
          // 流式期间后台重扫不滚动视口，避免把正在阅读的位置反复拽走
          runSearch({ resetIndex: false, scroll: false });
        }
      }, OBSERVE_DEBOUNCE_MS);
    });
  }
  observer.observe(chat, { childList: true, subtree: true, characterData: true });
}

/** 重扫当前会话：先解除观察并清掉旧高亮，再按新内容重建（避免观察器被自身改动触发） */
function runSearch({ resetIndex = true, scroll = true } = {}) {
  const query = inputEl ? inputEl.value.trim() : '';
  const previousIndex = currentIndex;
  disconnectObserver();
  clearHighlights();
  if (query) {
    for (const node of collectTextNodes()) highlightNode(node, query);
  }
  if (matches.length > 0) {
    currentIndex = resetIndex ? 0 : Math.min(Math.max(previousIndex, 0), matches.length - 1);
    applyCurrentMatch({ scroll });
  } else {
    currentIndex = -1;
    updateCount();
  }
  if (barEl && barEl.classList.contains('show')) connectObserver();
}

/** 打开会话内查找条（已打开时聚焦并保留原查询） */
export function openSessionFind() {
  if (!ensureBar()) return;
  bindChatResizeObserver();
  barEl.classList.add('show');
  positionBar();
  inputEl.focus();
  inputEl.select();
  if (inputEl.value.trim()) runSearch({ resetIndex: true });
  else updateCount();
  // 通知其它浮层（如会话文件产物抽屉）让位，避免两根浮层叠在对话区右上角互相遮挡
  document.dispatchEvent(new CustomEvent('session-find-opened'));
}

/** 关闭查找条并清除全部高亮 */
export function closeSessionFind() {
  if (!barEl) return;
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
