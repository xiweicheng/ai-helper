// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { enablePanelFloat, resetPanelFloat } from '../../src/side_panel/panel-float.js';
import { clampPanelToViewport } from '../../src/side_panel/utils.js';

const root = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function makePanel({ left = 100, top = 100, width = 300, height = 320 } = {}) {
  const panel = document.createElement('div');
  panel.className = 'bookmark-panel';
  const header = document.createElement('div');
  header.className = 'bookmark-panel-header';
  const title = document.createElement('span');
  title.textContent = 'Title';
  const btn = document.createElement('button');
  btn.textContent = 'x';
  header.append(title, btn);
  panel.append(header);
  panel.getBoundingClientRect = () => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON() {},
  });
  document.body.appendChild(panel);
  return { panel, header, title, btn };
}

function fire(el, type, init = {}) {
  el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init }));
}

describe('侧边栏面板拖拽与缩放', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('启用后在标题栏加拖拽标记并插入右下角缩放手柄', () => {
    const { panel, header } = makePanel();
    enablePanelFloat(panel, { header, minWidth: 200, minHeight: 180 });
    expect(header.classList.contains('panel-float-drag-header')).toBe(true);
    const handle = panel.querySelector('.panel-float-resize');
    expect(handle).toBeTruthy();
    expect(handle.getAttribute('aria-hidden')).toBe('true');
  });

  it('拖拽标题栏移动面板，转为 fixed 定位并保留原尺寸', () => {
    const { panel, header, title } = makePanel({ left: 100, top: 100 });
    enablePanelFloat(panel, { header, minWidth: 200, minHeight: 180 });

    fire(title, 'mousedown', { clientX: 50, clientY: 50 });
    fire(document, 'mousemove', { clientX: 80, clientY: 70 });
    fire(document, 'mouseup', { clientX: 80, clientY: 70 });

    expect(panel.classList.contains('panel-detached')).toBe(true);
    expect(panel.style.position).toBe('fixed');
    expect(panel.style.left).toBe('130px');
    expect(panel.style.top).toBe('120px');
    expect(panel.style.width).toBe('300px');
    expect(panel.style.height).toBe('320px');
    expect(panel.style.transform).toBe('none');
    expect(panel.classList.contains('panel-float-interacting')).toBe(false);
  });

  it('点击标题栏按钮或禁用状态、全屏状态下不触发拖拽', () => {
    const a = makePanel();
    enablePanelFloat(a.panel, { header: a.header });
    fire(a.btn, 'mousedown', { clientX: 10, clientY: 10 });
    fire(document, 'mousemove', { clientX: 60, clientY: 60 });
    fire(document, 'mouseup', { clientX: 60, clientY: 60 });
    expect(a.panel.classList.contains('panel-detached')).toBe(false);

    const b = makePanel();
    enablePanelFloat(b.panel, { header: b.header, isEnabled: () => false });
    fire(b.title, 'mousedown', { clientX: 10, clientY: 10 });
    fire(document, 'mousemove', { clientX: 60, clientY: 60 });
    fire(document, 'mouseup', { clientX: 60, clientY: 60 });
    expect(b.panel.classList.contains('panel-detached')).toBe(false);

    const c = makePanel();
    c.panel.classList.add('panel-fullscreen');
    enablePanelFloat(c.panel, { header: c.header });
    fire(c.title, 'mousedown', { clientX: 10, clientY: 10 });
    fire(document, 'mousemove', { clientX: 60, clientY: 60 });
    fire(document, 'mouseup', { clientX: 60, clientY: 60 });
    expect(c.panel.classList.contains('panel-detached')).toBe(false);
  });

  it('右下角拖拽可改变尺寸，并受最小尺寸与视口限制', () => {
    const { panel, header, title } = makePanel({ left: 100, top: 100, width: 300, height: 320 });
    enablePanelFloat(panel, { header, minWidth: 200, minHeight: 180 });
    fire(title, 'mousedown', { clientX: 50, clientY: 50 });
    fire(document, 'mousemove', { clientX: 60, clientY: 60 });
    fire(document, 'mouseup', { clientX: 60, clientY: 60 });
    const handle = panel.querySelector('.panel-float-resize');

    // 放大
    fire(handle, 'mousedown', { clientX: 100, clientY: 100 });
    fire(document, 'mousemove', { clientX: 150, clientY: 130 });
    fire(document, 'mouseup', { clientX: 150, clientY: 130 });
    expect(parseFloat(panel.style.width)).toBeGreaterThanOrEqual(300);
    expect(parseFloat(panel.style.height)).toBeGreaterThanOrEqual(320);

    // 缩到最小尺寸以下会被最小尺寸兜底
    fire(handle, 'mousedown', { clientX: 100, clientY: 100 });
    fire(document, 'mousemove', { clientX: -500, clientY: -500 });
    fire(document, 'mouseup', { clientX: -500, clientY: -500 });
    expect(panel.style.width).toBe('200px');
    expect(panel.style.height).toBe('180px');
  });

  it('resetPanelFloat 清除内联几何并恢复锚定样式（供工作目录嵌入模式使用）', () => {
    const { panel, header, title } = makePanel();
    enablePanelFloat(panel, { header });
    fire(title, 'mousedown', { clientX: 50, clientY: 50 });
    fire(document, 'mousemove', { clientX: 90, clientY: 80 });
    fire(document, 'mouseup', { clientX: 90, clientY: 80 });
    expect(panel.classList.contains('panel-detached')).toBe(true);

    resetPanelFloat(panel);
    expect(panel.classList.contains('panel-detached')).toBe(false);
    expect(panel.style.position).toBe('');
    expect(panel.style.left).toBe('');
    expect(panel.style.width).toBe('');
    expect(panel.style.zIndex).toBe('');
  });

  it('脱离锚点的面板被视口夹取时调整内联几何而不是 --clamp-y', () => {
    const panel = document.createElement('div');
    panel.className = 'search-panel panel-detached';
    panel.style.position = 'fixed';
    panel.style.left = '950px';
    panel.style.top = '740px';
    panel.style.width = '300px';
    panel.style.height = '320px';
    document.body.appendChild(panel);
    clampPanelToViewport(panel, { immediate: true });
    expect(panel.style.getPropertyValue('--clamp-y')).toBe('');
    expect(parseFloat(panel.style.left)).toBe(window.innerWidth - 8 - 300);
    expect(parseFloat(panel.style.top)).toBe(window.innerHeight - 8 - 320);
  });

  it('挂载在文档根层的面板拖拽后层级不低于自身基础 z-index', () => {
    const { panel, header, title } = makePanel();
    panel.className = 'session-artifacts-drawer';
    panel.style.zIndex = '10004';
    enablePanelFloat(panel, { header, zIndexBase: 10004 });
    fire(title, 'mousedown', { clientX: 50, clientY: 50 });
    fire(document, 'mousemove', { clientX: 90, clientY: 80 });
    fire(document, 'mouseup', { clientX: 90, clientY: 80 });
    expect(parseInt(panel.style.zIndex, 10)).toBeGreaterThanOrEqual(10005);
  });

  it('自动高度面板拖拽移动后不写死高度，内容变多仍可自然撑高', () => {
    const { panel, header, title } = makePanel({ left: 100, top: 100, width: 300, height: 120 });
    enablePanelFloat(panel, { header, autoHeight: true });
    fire(title, 'mousedown', { clientX: 50, clientY: 50 });
    fire(document, 'mousemove', { clientX: 90, clientY: 80 });
    fire(document, 'mouseup', { clientX: 90, clientY: 80 });

    expect(panel.classList.contains('panel-detached')).toBe(true);
    expect(panel.dataset.panelAutoHeight).toBe('1');
    expect(panel.style.height).toBe('');
    expect(panel.style.maxHeight).toBe('');
    expect(panel.style.left).toBe('140px');
    expect(panel.style.top).toBe('130px');
  });

  it('自动高度面板在视口夹取时不写死高度，只把位置夹回视口', () => {
    const panel = document.createElement('div');
    panel.className = 'search-panel panel-detached';
    panel.dataset.panelAutoHeight = '1';
    panel.style.position = 'fixed';
    panel.style.left = '950px';
    panel.style.top = '740px';
    panel.style.width = '300px';
    panel.getBoundingClientRect = () => ({
      left: 950, top: 740, width: 300, height: 200,
      right: 1250, bottom: 940, x: 950, y: 740, toJSON() {},
    });
    document.body.appendChild(panel);
    clampPanelToViewport(panel, { immediate: true });
    expect(panel.style.height).toBe('');
    expect(parseFloat(panel.style.left)).toBe(window.innerWidth - 8 - 300);
    expect(parseFloat(panel.style.top)).toBe(window.innerHeight - 8 - 200);
  });

  it('自动高度面板手动拖拽缩放后切换为固定高度', () => {
    const { panel, header, title } = makePanel({ left: 100, top: 100, width: 300, height: 320 });
    enablePanelFloat(panel, { header, autoHeight: true });
    fire(title, 'mousedown', { clientX: 50, clientY: 50 });
    fire(document, 'mousemove', { clientX: 60, clientY: 60 });
    fire(document, 'mouseup', { clientX: 60, clientY: 60 });
    const handle = panel.querySelector('.panel-float-resize');

    fire(handle, 'mousedown', { clientX: 100, clientY: 100 });
    fire(document, 'mousemove', { clientX: 140, clientY: 130 });
    fire(document, 'mouseup', { clientX: 140, clientY: 130 });

    expect(panel.dataset.panelAutoHeight).toBeUndefined();
    expect(parseFloat(panel.style.height)).toBeGreaterThan(320);
    expect(panel.style.maxHeight).toBe('none');
  });
});

describe('侧边栏面板拖拽缩放：模块接线守卫', () => {
  it('侧边栏窗口、会话文件产物抽屉与消息目录都接入了 enablePanelFloat', () => {
    const checks = [
      ['src/side_panel/workspace-panel.js', '.workspace-panel-title-row'],
      ['src/side_panel/workspace-panel.js', '.workspace-preview-header'],
      ['src/side_panel/bookmark-panel.js', '.bookmark-panel-header'],
      ['src/side_panel/search-panel.js', '.search-panel-header'],
      ['src/side_panel/todo-panel.js', '.todo-panel-header'],
      ['src/side_panel/schedule-panel.js', '.schedule-panel-header'],
      ['src/side_panel/terminal-panel.js', '.terminal-panel-header'],
      ['src/side_panel/message-toc.js', '.message-toc-header'],
      ['src/side_panel/session-artifacts-panel.js', '.session-artifacts-header'],
    ];
    for (const [file, selector] of checks) {
      const src = readSrc(file);
      expect(src, `${file} 应导入 enablePanelFloat`).toContain('enablePanelFloat');
      expect(src, `${file} 应绑定对应标题栏`).toContain(selector);
    }
  });

  it('工作目录切嵌入模式前清掉自由定位内联几何；待办拖拽后不再被输入区自适应拽回', () => {
    const ws = readSrc('src/side_panel/workspace-panel.js');
    expect(ws).toContain("resetPanelFloat(document.getElementById('workspacePanel'))");
    expect(ws).toContain("isEnabled: () => !document.getElementById('workspacePanelContainer')?.classList.contains('embedded')");

    const todo = readSrc('src/side_panel/todo-panel.js');
    expect(todo).toContain("if (panelEl.classList.contains('panel-detached')) return;");
  });

  it('样式包含缩放手柄、自由定位覆盖与全屏 !important 兜底', () => {
    const css = readSrc('src/side_panel/styles.css');
    expect(css).toContain('.panel-float-resize');
    expect(css).toContain('.workspace-panel.panel-detached');
    expect(css).toContain('inset: 8px !important;');
    expect(css).toContain('.todo-panel.expanded.fullscreen');
    expect(css).toContain('.workspace-panel-container.embedded .panel-float-resize');
    expect(css).toContain(':not([data-panel-auto-height="1"])');
  });

  it('搜索、收藏与定时任务面板启用自动高度，内容出现后可自动变高', () => {
    expect(readSrc('src/side_panel/search-panel.js')).toContain('autoHeight: true');
    expect(readSrc('src/side_panel/bookmark-panel.js')).toContain('autoHeight: true');
    expect(readSrc('src/side_panel/schedule-panel.js')).toContain('autoHeight: true');
  });
});
