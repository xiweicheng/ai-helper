// 消息元素上的大字段 dataset 统一读写 / 快照清洗
//
// 背景：message 根节点会把 executionLog / 原始内容 / 纯文本序列化进 data-* 属性，
// 随 outerHTML 持久化成 htmlContent 或缓冲进 sessionDOMCache 时，属性里的 " 会被
// HTML 转义成 &quot; 等（体积放大可达数倍）。重会话（几十轮 + 大量工具日志）下，
// 切会话需要反复反序列化 / 解析 / 缓存这些字符串，内存峰值会把扩展进程撑爆，
// Chrome 会判定扩展崩溃并移除图标（需要到扩展管理页重新加载）。
//
// 策略：
// 1. 快照 / 持久化 HTML 前临时摘掉这些冗余属性，避免放大后的副本；
// 2. 从历史记录恢复的轻量 DOM 不再回填这些属性，改由 getMessage* 按需从
//    state.messageHistory 的原始字段取值（零序列化，且不长期占用 DOM）；
// 3. 已落盘的旧 HTML 在 restore 前先按标签正则剥离这些属性，避免旧数据再次撑爆内存。

import state from './state.js';
import { stripArtifactMarkers } from './markdown-render.js';
import { stripChatImageHint } from './doc-images.js';

/** 消息根节点上的大体积冗余 dataset 属性（内容只是 content / executionLog 的副本） */
export const HEAVY_MESSAGE_DATASET_ATTRS = Object.freeze([
  'data-execution-log',
  'data-raw-content',
  'data-text-content_',
]);

/** 小体积消息把这三个字段同时写进 DOM 属性（兼容旧逻辑/单测）；超过阈值仅保留在内存记录中 */
const INLINE_DATASET_MAX_CHARS = 8 * 1024;

const HEAVY_ATTR_IN_TAG_RE = /\s(?:data-execution-log|data-raw-content|data-text-content_)="[^"]*"/g;

/**
 * 从已持久化的 HTML 字符串中剥离大体积冗余 dataset 属性。
 * 仅处理标签内部（文本节点的 `<` 已被转义为 &lt;），不会误伤代码示例正文。
 * @param {string} html
 * @returns {string}
 */
export function stripHeavyDatasetAttrsFromHtml(html) {
  if (!html || typeof html !== 'string') return html;
  if (html.indexOf('data-') === -1) return html;
  if (!/(?:data-execution-log|data-raw-content|data-text-content_)=/.test(html)) return html;
  // 轻量扫描标签（尊重属性引号，属性值里的 > 不会提前截断；文本节点的 < 已转义为 &lt;），
  // 只清理真实标签上的冗余属性，避免误伤代码示例正文
  const parts = [];
  let changed = false;
  let i = 0;
  const len = html.length;
  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      parts.push(html.slice(i));
      break;
    }
    if (lt > i) parts.push(html.slice(i, lt));
    let j = lt + 1;
    let quote = '';
    while (j < len) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    const tag = html.slice(lt, j + 1);
    if (tag.includes('data-')) {
      const cleanedTag = tag.replace(HEAVY_ATTR_IN_TAG_RE, '');
      if (cleanedTag !== tag) changed = true;
      parts.push(cleanedTag);
    } else {
      parts.push(tag);
    }
    i = j + 1;
  }
  return changed ? parts.join('') : html;
}

/**
 * 临时移除 root（自身或内部 .message 元素）上的大体积 dataset 属性。
 * 返回同步还原函数；调用方读取完 HTML 后必须立刻还原。
 * @param {HTMLElement} root
 * @returns {() => void}
 */
export function stripHeavyDatasetAttrsInElement(root) {
  const saved = [];
  if (!root) return () => {};
  const collect = (el) => {
    if (!el || typeof el.hasAttribute !== 'function') return;
    for (const attr of HEAVY_MESSAGE_DATASET_ATTRS) {
      if (!el.hasAttribute(attr)) continue;
      saved.push([el, attr, el.getAttribute(attr)]);
      el.removeAttribute(attr);
    }
  };
  if (root.nodeType === 1 && root.classList?.contains('message')) collect(root);
  if (typeof root.querySelectorAll === 'function') {
    root.querySelectorAll('.message').forEach(collect);
  }
  return () => {
    for (const [el, attr, value] of saved) {
      el.setAttribute(attr, value);
    }
  };
}

/**
 * 捕获单条消息用于持久化的 HTML（剔除冗余 dataset 属性，保留 dataset.htmlContent 旧兜底）。
 * @param {HTMLElement} el
 * @returns {string|null}
 */
export function capturePersistedMessageHtml(el) {
  if (!el) return null;
  if (el.dataset?.htmlContent) return el.dataset.htmlContent;
  const restore = stripHeavyDatasetAttrsInElement(el);
  try {
    return el.outerHTML;
  } finally {
    restore();
  }
}

/**
 * 捕获容器 innerHTML 用于会话 DOM 快照（剔除冗余 dataset 属性）。
 * @param {HTMLElement} container
 * @returns {string}
 */
export function captureContainerHtml(container) {
  if (!container) return '';
  const restore = stripHeavyDatasetAttrsInElement(container);
  try {
    return container.innerHTML;
  } finally {
    restore();
  }
}

/**
 * 单个元素序列化后的最小标记开销（下界）
 *
 * 取 4：void 元素 `<br>` 是最短的合法序列化形态，任何元素都不会比它更短；
 * 取更大的值（例如按 `<a></a>` 估 7）在大量 `<br>`/`<img>` 时会高估，就不再是下界。
 */
export const MIN_MARKUP_CHARS_PER_ELEMENT = 4;

/**
 * 估算容器序列化后 HTML 长度的「必然下界」，用于在真正 innerHTML 之前决定是否值得序列化。
 *
 * 依据：textContent 的每个字符在 HTML 里至少占 1 个字符（转义只会更长），
 * 每个元素至少贡献 4 个字符的标记（见 MIN_MARKUP_CHARS_PER_ELEMENT）。
 * 因此返回值一定 ≤ 真实 HTML 长度：用它判超预算不会误杀「本可缓存」的会话。
 * @param {HTMLElement} container
 * @param {number} nodeCount 容器内元素数量（调用方已算过，避免重复遍历）
 * @returns {number}
 */
export function estimateHtmlLowerBound(container, nodeCount = 0) {
  if (!container) return 0;
  const textLen = typeof container.textContent === 'string' ? container.textContent.length : 0;
  return textLen + Math.max(0, nodeCount) * MIN_MARKUP_CHARS_PER_ELEMENT;
}

/**
 * 从 content 中取纯文本（与 chat-manager.extractTextContent 保持同口径）
 */
function extractTextLike(content) {
  if (Array.isArray(content)) {
    return content.filter(c => c && c.type === 'text').map(c => c.text || '').join('');
  }
  if (typeof content === 'string' && content.startsWith('[')) {
    try {
      const parsed = JSON.parse(content);
      if (Array.isArray(parsed)) {
        return parsed.filter(c => c && c.type === 'text').map(c => c.text || '').join('');
      }
    } catch { /* 非 JSON，按普通文本处理 */ }
  }
  return typeof content === 'string' ? content : '';
}

/**
 * 为消息元素绑定原始记录（内存引用，不被序列化），供属性缺失时按需回退读取。
 */
export function attachMessageRecord(el, record) {
  if (!el || !record) return;
  el._messageRecord = record;
  if (record.messageId && el.dataset.messageId !== record.messageId) {
    el.dataset.messageId = record.messageId;
  }
}

/**
 * 把当前会话历史按 messageId 绑定到容器内已恢复的消息元素上（DOM 缓存恢复路径）。
 */
export function hydrateMessageDatasets(container, history = state.messageHistory) {
  if (!container || typeof container.querySelectorAll !== 'function') return;
  const byId = new Map();
  (history || []).forEach((msg) => {
    if (msg && msg.messageId) byId.set(msg.messageId, msg);
  });
  if (byId.size === 0) return;
  container.querySelectorAll('.message[data-message-id]').forEach((el) => {
    const rec = byId.get(el.dataset.messageId);
    if (rec) el._messageRecord = rec;
  });
}

function resolveRecord(el) {
  if (!el) return null;
  if (el._messageRecord) return el._messageRecord;
  const mid = el.dataset?.messageId;
  if (!mid) return null;
  const list = state.messageHistory || [];
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i] && list[i].messageId === mid) {
      el._messageRecord = list[i];
      return list[i];
    }
  }
  return null;
}

/**
 * 写入消息 dataset 属性（小体积内联；超阈值仅保存在内存记录，DOM 不再保留大字符串）。
 */
export function writeMessageDatasetAttrs(el, record) {
  if (!el || !record) return;
  attachMessageRecord(el, record);
  const content = record.content ?? '';
  const isUser = record.role === 'user';
  const rawDisplay = Array.isArray(content)
    ? content.filter(c => c && c.type === 'text').map(c => c.text || '').join('')
    : (typeof content === 'string' ? content : '');
  const display = isUser ? stripChatImageHint(rawDisplay) : rawDisplay;
  const raw = Array.isArray(content) ? JSON.stringify(content) : stripArtifactMarkers(typeof content === 'string' ? content : '');
  const plainSource = record.rawTextContent || display;
  const plain = stripArtifactMarkers(isUser ? stripChatImageHint(plainSource) : plainSource);
  const logJson = JSON.stringify(record.executionLog || []);
  setInlineDatasetAttr(el, 'data-raw-content', raw);
  setInlineDatasetAttr(el, 'data-text-content_', plain);
  setInlineDatasetAttr(el, 'data-execution-log', logJson);
}

function setInlineDatasetAttr(el, attrName, value) {
  if (typeof value !== 'string' || value.length > INLINE_DATASET_MAX_CHARS) {
    el.removeAttribute(attrName);
    return;
  }
  el.setAttribute(attrName, value);
}

/** 执行日志：优先读 DOM 内联属性，缺失时回退到会话历史原始对象（零 JSON 解析/序列化） */
export function getMessageExecutionLog(messageEl) {
  if (!messageEl) return [];
  const raw = messageEl.dataset?.executionLog;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  const rec = resolveRecord(messageEl);
  return Array.isArray(rec?.executionLog) ? rec.executionLog : [];
}

/** 原始内容（Markdown / 多模态数组序列化），缺失时由会话历史按需重建 */
export function getMessageRawContent(messageEl) {
  if (!messageEl) return '';
  if (messageEl.dataset?.rawContent !== undefined) return messageEl.dataset.rawContent;
  const rec = resolveRecord(messageEl);
  if (!rec) return '';
  const content = rec.content ?? '';
  return Array.isArray(content) ? JSON.stringify(content) : stripArtifactMarkers(typeof content === 'string' ? content : '');
}

/** 纯文本版本，缺失时由会话历史按需重建 */
export function getMessageTextContent(messageEl) {
  if (!messageEl) return '';
  if (messageEl.dataset?.textContent_ !== undefined) return messageEl.dataset.textContent_;
  const rec = resolveRecord(messageEl);
  if (!rec) return '';
  const text = extractTextLike(rec.content ?? '');
  return stripArtifactMarkers(rec.role === 'user' ? stripChatImageHint(text) : text);
}
