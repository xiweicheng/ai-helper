/**
 * 右侧功能入口轨道（side-rail）
 *
 * 背景：工作目录/收藏/消息目录/搜索/待办/定时任务六个入口原先是各自独立的
 * position: fixed 容器，垂直位置硬编码（150px / 50%-80px / 50% / 50%+80px / 50%+160px），
 * 间距不随侧边栏高度自适应，矮窗口下入口会互相重叠。
 *
 * 方案：
 * - 统一轨道容器固定在视口右缘，上下边界与聊天区可视区实时对齐
 *   （ResizeObserver 观察 chatContainer + window resize）；
 * - 六个槽位 flex 纵向 space-evenly 布局，gap 为间距下限：窗口高度变化时
 *   间距自动均分，入口按钮永不重叠；
 * - 各功能模块通过 getSideRailSlot(name) 把容器挂入对应槽位，容器由 fixed
 *   改为 relative 定位；弹出面板仍锚定自己的入口按钮（right:26px / 垂直居中），
 *   弹框与按钮的相对位置保持不变。
 */

import { clampPanelToViewport } from './utils.js';
import { SIDE_RAIL_STORAGE_KEY, normalizeSideRailEntries } from '../shared/side-rail-entries.js';

const SLOT_ORDER = ['workspace', 'bookmark', 'toc', 'search', 'todo', 'schedule', 'external', 'terminal'];

// 处于打开态的浮层面板：尺寸变化后需重新夹取入视口
// 待办不在名单里：共享夹取只按视口底，会把面板正好放到输入框上；
// 待办自己按「输入区顶边」限高与位移（见 todo-panel.js 的 fitPanelToInputArea）
const OPEN_PANEL_SELECTOR = '.workspace-panel.expanded, .bookmark-panel.expanded, .message-toc-panel.expanded, .search-panel.expanded, .schedule-panel.open, .ext-panel.open, .terminal-panel.expanded';

let railEl = null;
let reclampTimer = null;

/**
 * 初始化入口轨道；重复调用返回同一实例
 * @returns {HTMLElement} 轨道容器
 */
export function initSideRail() {
  if (railEl) return railEl;
  railEl = document.createElement('div');
  railEl.className = 'side-rail';
  railEl.id = 'sideRail';
  railEl.innerHTML = SLOT_ORDER
    .map(name => `<div class="side-rail-slot" data-slot="${name}"></div>`)
    .join('');
  document.body.appendChild(railEl);
  applyEntryVisibility();
  // 设置页切换入口后在侧边栏实时生效
  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && SIDE_RAIL_STORAGE_KEY in changes) {
        applyEntryVisibility(changes[SIDE_RAIL_STORAGE_KEY].newValue);
      }
    });
  }
  syncRailBounds();
  // 聊天区尺寸变化（窗口拉伸、输入区高度变化、标签栏显隐）→ 重新对齐边界
  const chatContainer = document.getElementById('chatContainer');
  if (chatContainer && typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(syncRailBounds).observe(chatContainer);
  }
  window.addEventListener('resize', syncRailBounds);
  return railEl;
}

/**
 * 获取指定功能的挂载槽位（workspace/bookmark/toc/search/todo/schedule）
 * @param {string} name - 槽位名
 * @returns {HTMLElement} 槽位元素
 */
export function getSideRailSlot(name) {
  const rail = railEl || initSideRail();
  return rail.querySelector(`.side-rail-slot[data-slot="${name}"]`);
}

/**
 * 按用户配置显隐各入口槽位
 * @param {object} [entries] - 已读到的配置；缺省时从 storage 读取
 */
function applyEntryVisibility(entries) {
  if (!railEl) return;
  const apply = (raw) => {
    const config = normalizeSideRailEntries(raw);
    railEl.querySelectorAll('.side-rail-slot').forEach((slot) => {
      slot.style.display = config[slot.dataset.slot] === false ? 'none' : '';
    });
  };
  if (entries !== undefined) {
    apply(entries);
    return;
  }
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  chrome.storage.local.get([SIDE_RAIL_STORAGE_KEY], (result) => {
    apply(result?.[SIDE_RAIL_STORAGE_KEY]);
  });
}

/** 轨道上下边界与聊天区可视区对齐 */
function syncRailBounds() {
  if (!railEl) return;
  const chatContainer = document.getElementById('chatContainer');
  if (!chatContainer) return;
  const rect = chatContainer.getBoundingClientRect();
  const viewportHeight = window.innerHeight;
  railEl.style.top = `${Math.max(0, Math.round(rect.top))}px`;
  railEl.style.bottom = `${Math.max(0, Math.round(viewportHeight - rect.bottom))}px`;
  scheduleReclampOpenPanels();
}

/** 尺寸变化停稳后重新夹取打开中的面板，避免 resize 过程中逐帧抖动 */
function scheduleReclampOpenPanels() {
  if (reclampTimer) clearTimeout(reclampTimer);
  reclampTimer = setTimeout(() => {
    reclampTimer = null;
    document.querySelectorAll(OPEN_PANEL_SELECTOR).forEach(clampPanelToViewport);
  }, 120);
}
