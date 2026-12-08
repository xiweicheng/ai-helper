// side_panel/todo-split-dialog.js - AI 拆分待办的确认弹窗
//
// 模型拆出来的条目先在这里预览，用户可以改写文案、删掉不要的、补几条新的，
// 点「全部加入」才真正落库；取消则原样保留输入框内容。
// 样式复用 todo-io-* 的弹窗骨架，只补列表行相关样式。

import { t, subscribe, registerTranslations } from '../shared/i18n.js';
import { escapeAttr, escapeHtml } from './utils.js';

const CLOSE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg>';
const DRAG_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 6h8"/><path d="M8 12h8"/><path d="M8 18h8"/></svg>';

registerTranslations('zh', {
  todoSplit: {
    title: '确认 AI 拆分的待办',
    hint: '加入列表前可以先调整：改写文案、删除不需要的，或补几条新的。',
    addRow: '新增一条',
    confirm: '全部加入',
    cancel: '取消',
    close: '关闭',
    placeholder: '输入待办内容',
    remove: '删除这条',
    drag: '拖拽调整顺序',
  },
});

registerTranslations('en', {
  todoSplit: {
    title: 'Review AI split todos',
    hint: 'Adjust before adding: edit text, remove what you do not need, or add more.',
    addRow: 'Add one',
    confirm: 'Add all',
    cancel: 'Cancel',
    close: 'Close',
    placeholder: 'Todo text',
    remove: 'Remove this item',
    drag: 'Drag to reorder',
  },
});

function rowHtml(value) {
  return `<div class="todo-split-row">
      <span class="todo-split-drag" title="${escapeAttr(t('todoSplit.drag'))}"
        aria-label="${escapeAttr(t('todoSplit.drag'))}">${DRAG_ICON}</span>
      <input type="text" class="todo-split-input" value="${escapeAttr(value)}"
        placeholder="${escapeAttr(t('todoSplit.placeholder'))}" autocomplete="off" />
      <button type="button" class="todo-split-remove" data-split-action="remove"
        title="${escapeAttr(t('todoSplit.remove'))}" aria-label="${escapeAttr(t('todoSplit.remove'))}">${CLOSE_ICON}</button>
    </div>`;
}

function buildHtml(titles) {
  return `<div class="todo-io-card todo-split-card" role="dialog" aria-modal="true" tabindex="-1"
      aria-label="${escapeAttr(t('todoSplit.title'))}">
    <div class="todo-io-header">
      <span class="todo-io-title">${escapeHtml(t('todoSplit.title'))}</span>
      <button type="button" class="todo-io-close" data-split-action="cancel"
        title="${escapeAttr(t('todoSplit.close'))}" aria-label="${escapeAttr(t('todoSplit.close'))}">${CLOSE_ICON}</button>
    </div>
    <div class="todo-io-body">
      <p class="todo-split-hint">${escapeHtml(t('todoSplit.hint'))}</p>
      <div class="todo-split-list" data-split-list>${titles.map(rowHtml).join('')}</div>
      <button type="button" class="todo-split-add" data-split-action="add">${escapeHtml(t('todoSplit.addRow'))}</button>
    </div>
    <div class="todo-io-actions">
      <button type="button" class="todo-io-btn" data-split-action="cancel">${escapeHtml(t('todoSplit.cancel'))}</button>
      <button type="button" class="todo-io-btn primary" data-split-action="confirm">${escapeHtml(t('todoSplit.confirm'))}</button>
    </div>
  </div>`;
}

let overlayEl = null;
let escHandler = null;
/** @type {((titles: string[]|null) => void)|null} */
let resolveFn = null;
/** @type {HTMLElement|null} */
let dragRow = null;

function listEl() {
  return overlayEl?.querySelector('[data-split-list]');
}

function inputs() {
  return Array.from(overlayEl?.querySelectorAll('.todo-split-input') || []);
}

/** 收集当前输入值（保留空行由 confirm 过滤，便于用户继续输入） */
function collectValues() {
  return inputs().map(input => input.value);
}

function appendRow(value = '', afterRow = null) {
  const list = listEl();
  if (!list) return;
  const wrap = document.createElement('div');
  wrap.innerHTML = rowHtml(value);
  const row = wrap.firstElementChild;
  if (afterRow && afterRow.parentElement === list) list.insertBefore(row, afterRow.nextSibling);
  else list.appendChild(row);
  row.querySelector('input')?.focus();
  syncConfirm();
}

function syncConfirm() {
  const btn = overlayEl?.querySelector('[data-split-action="confirm"]');
  if (!btn) return;
  btn.disabled = !inputs().some(input => input.value.trim());
}

function settle(titles) {
  if (!overlayEl) return;
  const resolve = resolveFn;
  resolveFn = null;
  overlayEl.classList.remove('show');
  if (escHandler) {
    document.removeEventListener('keydown', escHandler);
    escHandler = null;
  }
  resolve?.(titles);
}

function confirm() {
  // 空行直接丢弃；全空则等同于没确认
  const titles = collectValues().map(v => v.trim()).filter(Boolean);
  settle(titles.length ? titles : null);
}

function ensureOverlay() {
  if (overlayEl) return overlayEl;
  overlayEl = document.createElement('div');
  overlayEl.className = 'todo-io-overlay';
  overlayEl.id = 'todoSplitOverlay';

  overlayEl.addEventListener('click', (e) => {
    if (e.target === overlayEl) {
      settle(null);
      return;
    }
    const btn = e.target.closest?.('[data-split-action]');
    if (!btn) return;
    const action = btn.dataset.splitAction;
    if (action === 'cancel') settle(null);
    else if (action === 'confirm') confirm();
    else if (action === 'add') appendRow('');
    else if (action === 'remove') {
      btn.closest('.todo-split-row')?.remove();
      syncConfirm();
    }
  });

  overlayEl.addEventListener('input', (e) => {
    if (e.target.classList?.contains('todo-split-input')) syncConfirm();
  });

  // Enter 在任意一行里都是「在这行后面补一条」，方便连续录入
  overlayEl.addEventListener('keydown', (e) => {
    const input = e.target.closest?.('.todo-split-input');
    if (!input) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      appendRow('', input.closest('.todo-split-row'));
    }
  });

  // 只有按在拖拽手柄上才让整行可拖：否则会抢走输入框里的文本选择
  overlayEl.addEventListener('mousedown', (e) => {
    const handle = e.target.closest?.('.todo-split-drag');
    const row = handle?.closest('.todo-split-row');
    if (row) row.draggable = true;
  });

  overlayEl.addEventListener('mouseup', () => {
    clearRowDraggable();
  });

  overlayEl.addEventListener('dragstart', (e) => {
    const row = e.target.closest?.('.todo-split-row');
    if (!row || !row.draggable) return;
    dragRow = row;
    row.classList.add('dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      try {
        // Firefox 需要写入数据，拖拽才会启动
        e.dataTransfer.setData('text/plain', '');
      } catch {
        // 个别环境不允许写入，忽略即可
      }
    }
  });

  overlayEl.addEventListener('dragover', (e) => {
    if (!dragRow) return;
    const list = listEl();
    const target = e.target.closest?.('.todo-split-row');
    if (!list || !target || target === dragRow || target.parentElement !== list) return;
    e.preventDefault();
    const rect = target.getBoundingClientRect();
    const insertAfter = e.clientY > rect.top + rect.height / 2;
    list.insertBefore(dragRow, insertAfter ? target.nextSibling : target);
  });

  overlayEl.addEventListener('drop', (e) => {
    if (!dragRow) return;
    e.preventDefault();
    syncConfirm();
  });

  overlayEl.addEventListener('dragend', () => {
    dragRow?.classList.remove('dragging');
    dragRow = null;
    clearRowDraggable();
  });

  document.body.appendChild(overlayEl);
  return overlayEl;
}

function clearRowDraggable() {
  overlayEl?.querySelectorAll('.todo-split-row[draggable="true"]')
    .forEach(row => { row.draggable = false; });
}

/**
 * 打开 AI 拆分结果的确认弹窗
 * @param {string[]} titles 模型拆出的初始条目
 * @returns {Promise<string[]|null>} 用户确认后的标题列表；取消为 null
 */
export function openSplitPreview(titles) {
  const initial = (Array.isArray(titles) ? titles : []).map(v => String(v || '').trim()).filter(Boolean);
  if (initial.length === 0) return Promise.resolve(null);
  if (resolveFn) settle(null);

  return new Promise((resolve) => {
    resolveFn = resolve;
    const overlay = ensureOverlay();
    overlay.innerHTML = buildHtml(initial);
    overlay.classList.add('show');
    syncConfirm();

    escHandler = (e) => {
      if (e.key !== 'Escape') return;
      // 别让 Esc 顺带把侧边栏会话收掉
      e.stopPropagation();
      settle(null);
    };
    document.addEventListener('keydown', escHandler);

    overlay.querySelector('.todo-split-input')?.focus();
  });
}

// 语言热切换：先收住用户已改的内容，再按新语言重绘，避免编辑丢失
subscribe(() => {
  if (!resolveFn || !overlayEl) return;
  const values = collectValues();
  overlayEl.innerHTML = buildHtml(values);
  syncConfirm();
});
