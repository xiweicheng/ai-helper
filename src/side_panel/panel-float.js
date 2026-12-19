/**
 * 侧边栏浮层面板通用能力：标题栏拖拽移动 + 右下角拖拽缩放。
 *
 * 面板默认由 CSS 锚定在右侧入口轨道；首次真正拖拽/缩放时才切换为 fixed 内联几何，
 * 保持当前视觉位置不变。几何信息保存在面板内联样式上，关闭不重置、重新打开仍沿用，
 * 视口尺寸变化时由 clampPanelToViewport 统一夹取回可视区域。
 */

const DRAG_THRESHOLD = 4;
const EDGE_MARGIN = 8;
let topZIndex = 50;
// 标题栏里的交互控件不触发拖拽（点击/输入/滚动等保留原行为）
const INTERACTIVE_SELECTOR = 'button, a, input, textarea, select, option, label, [contenteditable], [role="button"], [role="menuitem"], [data-no-panel-drag]';

const floatPanels = new Set();
let viewportListenerBound = false;

function isFullscreenLike(panel) {
  return panel.classList.contains('panel-fullscreen')
    || panel.classList.contains('fullscreen')
    || panel.classList.contains('preview-fullscreen');
}

/** 夹取已脱离锚点的面板几何，保证不超出视口 */
function clampFloatingGeometry(panel) {
  if (!panel.classList.contains('panel-detached')) return;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxWidth = Math.max(120, vw - EDGE_MARGIN * 2);
  const maxHeight = Math.max(120, vh - EDGE_MARGIN * 2);
  let width = parseFloat(panel.style.width);
  let left = parseFloat(panel.style.left);
  let top = parseFloat(panel.style.top);
  if (!Number.isFinite(width)) width = panel.offsetWidth;
  if (!Number.isFinite(left)) left = panel.getBoundingClientRect().left;
  if (!Number.isFinite(top)) top = panel.getBoundingClientRect().top;
  width = Math.min(width, maxWidth);
  const autoHeight = panel.dataset.panelAutoHeight === '1';
  let height;
  if (autoHeight) {
    // 自动高度面板（如搜索/收藏）：只夹取位置与宽度，高度交给内容自然伸缩
    height = panel.getBoundingClientRect().height || panel.offsetHeight;
  } else {
    height = parseFloat(panel.style.height);
    if (!Number.isFinite(height)) height = panel.getBoundingClientRect().height || panel.offsetHeight;
    height = Math.min(height, maxHeight);
    panel.style.height = `${Math.round(height)}px`;
  }
  left = Math.min(Math.max(left, EDGE_MARGIN), Math.max(EDGE_MARGIN, vw - EDGE_MARGIN - width));
  top = Math.min(Math.max(top, EDGE_MARGIN), Math.max(EDGE_MARGIN, vh - EDGE_MARGIN - height));
  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
  panel.style.width = `${Math.round(width)}px`;
}

/**
 * 清除拖拽/缩放留下的内联几何，恢复面板默认锚定定位
 * （工作目录切到嵌入模式时调用，避免 fixed 内联样式覆盖分栏布局）
 */
export function resetPanelFloat(panel) {
  if (!panel) return;
  ['position', 'left', 'top', 'right', 'bottom', 'width', 'height', 'max-width', 'max-height', 'transform', 'z-index']
    .forEach((prop) => panel.style.removeProperty(prop));
  panel.classList.remove('panel-detached', 'panel-float-interacting');
}

/**
 * 为面板启用标题栏拖拽与右下角缩放
 * @param {HTMLElement} panel - 浮层面板元素（需已有定位 CSS）
 * @param {Object} options
 * @param {HTMLElement|HTMLElement[]} options.header - 可拖拽的标题栏元素（可传多个，如
 *   工作目录面板的默认标题栏与文件预览标题栏；同一面板内所有标题栏共享同一份拖拽逻辑）
 * @param {() => boolean} [options.isEnabled] - 当前是否允许拖拽（如工作目录嵌入模式返回 false）
 * @param {number} [options.minWidth=240] - 缩放最小宽度
 * @param {number} [options.minHeight=160] - 缩放最小高度
 * @param {boolean} [options.autoHeight=false] - 是否随内容自动调整高度（搜索/收藏面板）；
 *   开启后拖拽移动不冻结高度，只有用户手动拖右下角缩放过才会切换为固定高度
 * @param {number} [options.zIndexBase=0] - 面板挂载在文档根层（而非侧边轨道内）时的
 *   基础层级；提到最上层时保证最终 z-index 不低于该值
 */
export function enablePanelFloat(panel, {
  header,
  isEnabled = () => true,
  minWidth = 240,
  minHeight = 160,
  autoHeight = false,
  zIndexBase = 0,
} = {}) {
  const headers = (Array.isArray(header) ? header : [header]).filter(Boolean);
  if (!panel || headers.length === 0) return;
  if (panel.dataset.panelFloatEnabled === '1') return;
  panel.dataset.panelFloatEnabled = '1';
  if (autoHeight) panel.dataset.panelAutoHeight = '1';

  headers.forEach((h) => h.classList.add('panel-float-drag-header'));

  // 右下角缩放手柄
  const resizeHandle = document.createElement('div');
  resizeHandle.className = 'panel-float-resize';
  resizeHandle.setAttribute('aria-hidden', 'true');
  resizeHandle.dataset.noPanelDrag = '1';
  panel.appendChild(resizeHandle);

  floatPanels.add(panel);
  if (!viewportListenerBound) {
    viewportListenerBound = true;
    window.addEventListener('resize', () => {
      floatPanels.forEach((p) => {
        if (!p.isConnected || !p.classList.contains('panel-detached')) return;
        if (isFullscreenLike(p)) return;
        clampFloatingGeometry(p);
      });
    });
  }

  const canInteract = () => {
    if (!isEnabled()) return false;
    return !isFullscreenLike(panel);
  };

  /** 多个自由面板重叠时，把当前操作的面板提到最上层 */
  const bringToFront = (target) => {
    const computed = parseFloat(getComputedStyle(target).zIndex);
    const base = Math.max(zIndexBase, Number.isFinite(computed) ? computed : 0);
    topZIndex = Math.max(topZIndex + 1, base + 1);
    target.style.zIndex = String(topZIndex);
  };

  /** 首次真正移动/缩放时把面板转成 fixed 内联几何，保持当前视觉位置 */
  const ensureDetached = (rect) => {
    if (panel.classList.contains('panel-detached')) {
      bringToFront(panel);
      return true;
    }
    const r = rect || panel.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    panel.classList.add('panel-detached');
    panel.style.position = 'fixed';
    panel.style.left = `${Math.round(r.left)}px`;
    panel.style.top = `${Math.round(r.top)}px`;
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    panel.style.width = `${Math.round(r.width)}px`;
    panel.style.maxWidth = 'none';
    panel.style.transform = 'none';
    // 自动高度面板不写死 height/max-height，内容变化时仍可自然撑高
    if (panel.dataset.panelAutoHeight !== '1') {
      panel.style.height = `${Math.round(r.height)}px`;
      panel.style.maxHeight = 'none';
    }
    bringToFront(panel);
    return true;
  };

  // ==================== 标题栏拖拽移动 ====================
  const onHeaderMouseDown = (e) => {
    if (e.button !== 0 || e.detail > 1) return;
    if (!canInteract()) return;
    if (e.target.closest?.(INTERACTIVE_SELECTOR)) return;
    const rect = panel.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (panel.classList.contains('panel-detached')) bringToFront(panel);
    // 阻止拖拽过程中选中标题文字；不调用 stopPropagation，保留标题栏双击全屏等既有事件
    e.preventDefault();

    const startX = e.clientX;
    const startY = e.clientY;
    const startLeft = rect.left;
    const startTop = rect.top;
    let moved = false;

    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved) {
        if (Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return;
        if (!ensureDetached(rect)) return;
        moved = true;
        panel.classList.add('panel-float-interacting');
      }
      panel.style.left = `${Math.round(startLeft + dx)}px`;
      panel.style.top = `${Math.round(startTop + dy)}px`;
      clampFloatingGeometry(panel);
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      panel.classList.remove('panel-float-interacting');
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };
  headers.forEach((h) => h.addEventListener('mousedown', onHeaderMouseDown));

  // ==================== 右下角拖拽缩放 ====================
  resizeHandle.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !canInteract()) return;
    const rect = panel.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    e.preventDefault();
    e.stopPropagation();
    if (!ensureDetached(rect)) return;
    panel.classList.add('panel-float-interacting');

    const startX = e.clientX;
    const startY = e.clientY;
    const startLeft = parseFloat(panel.style.left) || rect.left;
    const startTop = parseFloat(panel.style.top) || rect.top;
    const startWidth = parseFloat(panel.style.width) || rect.width;
    const startHeight = parseFloat(panel.style.height) || rect.height;
    // 用户主动拖动手柄缩放后，从自动高度切换为固定高度模式（尊重用户手动尺寸）
    if (panel.dataset.panelAutoHeight === '1') {
      delete panel.dataset.panelAutoHeight;
      panel.style.height = `${Math.round(startHeight)}px`;
      panel.style.maxHeight = 'none';
    }

    const onMove = (ev) => {
      const maxWidth = Math.max(120, window.innerWidth - EDGE_MARGIN - startLeft);
      const maxHeight = Math.max(120, window.innerHeight - EDGE_MARGIN - startTop);
      const minW = Math.min(minWidth, maxWidth);
      const minH = Math.min(minHeight, maxHeight);
      const width = Math.min(Math.max(startWidth + (ev.clientX - startX), minW), maxWidth);
      const height = Math.min(Math.max(startHeight + (ev.clientY - startY), minH), maxHeight);
      panel.style.width = `${Math.round(width)}px`;
      panel.style.height = `${Math.round(height)}px`;
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      panel.classList.remove('panel-float-interacting');
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}
