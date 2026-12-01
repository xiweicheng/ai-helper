// test/unit/workspace-multi-select-drag.unit.test.js
// 工作目录面板「Shift/Ctrl 多选 + 多选拖拽批量移动」的源码守卫
//
// 背景：文件列表的多选原本只能靠复选框/空格逐项勾选，拖拽移动只支持单项。
// 标准文件管理器交互（Ctrl/Cmd+单击切换选中、Shift+单击范围选择、整组拖到目录）
// 依赖点击分支、锚点模型、拖拽数据三条链路同时成立，缺任何一环都会静默退化
// （例如 Ctrl+单击变回复制文件名、多选拖拽只移动被按住的单项）。
// 面板依赖大量 DOM 与 chrome.* 状态，沿用 session-sync 的源码结构断言做法。
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PANEL = 'src/side_panel/workspace-panel.js';
const INDEX = 'src/side_panel/index.js';

/** 读源码并去掉注释行，避免「注释里提到」被误判成「代码里在用」 */
function readCode(relPath) {
  return readFileSync(join(ROOT, relPath), 'utf-8')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('*') && !line.trim().startsWith('/*'))
    .join('\n');
}

/** 取函数体（花括号配对），用于断言「某个函数里有没有做某件事」。
 *  先按括号配对跳过参数列表：默认参数（如 options = {}）里的花括号不参与配对 */
function bodyOf(code, signature) {
  const start = code.indexOf(signature);
  if (start === -1) return '';
  let i = code.indexOf('(', start);
  if (i === -1) return '';
  let paren = 0;
  for (; i < code.length; i++) {
    if (code[i] === '(') paren++;
    else if (code[i] === ')') { paren--; if (paren === 0) { i++; break; } }
  }
  let depth = 0;
  let began = false;
  for (; i < code.length; i++) {
    if (code[i] === '{') { depth += 1; began = true; }
    else if (code[i] === '}') {
      depth -= 1;
      if (began && depth === 0) return code.slice(start, i + 1);
    }
  }
  return code.slice(start);
}

const code = readCode(PANEL);
const indexCode = readCode(INDEX);

describe('Ctrl/Cmd+单击 = 多选（复制功能迁至右键菜单）', () => {
  test('Ctrl/Cmd 分支切换选中并登记范围选择锚点', () => {
    const body = bodyOf(code, 'async function handleFileListClick(');
    expect(body).toMatch(/if \(e\.ctrlKey \|\| e\.metaKey\)/);
    expect(body).toContain('toggleSelection(path)');
    expect(body).toContain('selectionAnchor = path');
    // 旧的「Ctrl/Cmd+单击复制文件名/路径」已移除，不能再占着这个手势
    expect(body).not.toContain('navigator.clipboard');
  });

  test('Shift+单击走范围选择（替换/追加两种形态）', () => {
    const body = bodyOf(code, 'async function handleFileListClick(');
    expect(body).toContain('selectRange(path, false)');
    expect(body).toContain('selectRange(path, true)');
  });

  test('普通单击 = 单选（文件/目录统一），目录不再单击进入', () => {
    const click = bodyOf(code, 'async function handleFileListClick(');
    // 单击只选中并登记锚点，不导航——否则目录无法作为多选起点/成员
    expect(click).toContain('selectedPaths.add(path)');
    expect(click).toContain('selectionAnchor = path');
    expect(click).not.toContain('navigateToPath');
    // 进入目录收敛到双击（与文件双击预览一致）
    const dbl = bodyOf(code, 'async function handleFileListDblClick(');
    expect(dbl).toContain('navigateToPath');
    expect(dbl).toContain('previewFile');
  });

  test('复制文件名/路径保留为右键菜单 action，功能不丢', () => {
    expect(code).toContain("action: 'copyName'");
    expect(code).toContain("action: 'copyPath'");
    const body = bodyOf(code, 'async function runFileItemAction(');
    expect(body).toContain("'copyName'");
    expect(body).toContain("'copyPath'");
    expect(body).toContain('navigator.clipboard.writeText');
  });
});

describe('Shift 范围选择模型', () => {
  test('基于 sortedEntriesCache 全量排序列表（虚拟滚动下范围也正确）', () => {
    const body = bodyOf(code, 'function getOrderedVisiblePaths(');
    expect(body).toContain('sortedEntriesCache');
  });

  test('锚点失效时退化、additive 控制是否清空原选择', () => {
    const body = bodyOf(code, 'function selectRange(');
    expect(body).toContain('selectionAnchor');
    expect(body).toContain('if (!additive) selectedPaths.clear()');
    expect(body).toContain('syncSelectionDom()');
  });
});

describe('多选拖拽批量移动', () => {
  test('聊天输入框与内部移动两个 dragstart 入口都携带 paths 数组', () => {
    const chatDrag = bodyOf(code, 'function handleFileListDragStart(');
    expect(chatDrag).toContain('getDragSourcePaths(path)');
    expect(chatDrag).toContain('paths');
    const setup = bodyOf(code, 'function setupDragDrop(');
    expect(setup).toContain('getDragSourcePaths(path)');
  });

  test('被拖项不在多选集时退化为单项拖拽', () => {
    const body = bodyOf(code, 'function getDragSourcePaths(');
    expect(body).toContain('if (!selectedPaths.has(path) || selectedPaths.size <= 1) return [path]');
  });

  test('目录行与面包屑 drop 统一走批量移动 helper', () => {
    expect(code).toContain('async function movePathsToDir(');
    const setup = bodyOf(code, 'function setupDragDrop(');
    expect(setup).toContain('movePathsToDir(srcPaths, destDir');
    const breadcrumb = bodyOf(code, 'function updateBreadcrumb(');
    expect(breadcrumb).toContain('movePathsToDir(srcPaths, link.dataset.path)');
  });

  test('批量移动校验：移入自身子目录拦截、统一失效缓存并刷新', () => {
    const body = bodyOf(code, 'async function movePathsToDir(');
    expect(body).toContain("normDest.startsWith(normSrc + '/')");
    expect(body).toContain('invalidateDirCache(destDir)');
    expect(body).toContain('await refreshCurrent()');
  });

  test('聊天输入框 drop 优先消费 paths 数组（多文件一次附加）', () => {
    expect(indexCode).toContain('Array.isArray(data.paths)');
    expect(indexCode).toContain('attachFilesForQuestion(paths)');
  });

  test('多选拖拽自定义幻象（setDragImage + 数量徽章），避免"看起来只拖一个"', () => {
    const setup = bodyOf(code, 'function setupDragDrop(');
    expect(setup).toContain('workspace-drag-ghost');
    expect(setup).toContain('setDragImage');
    expect(setup).toContain('workspace-drag-ghost-count');
  });
});

describe('多选后的列表滚动（回归：曾被聚焦项锚定滚不动）', () => {
  test('滚轮驱动的 renderVirtualScroll 只恢复焦点样式，不反向调整 scrollTop', () => {
    const body = bodyOf(code, 'function renderVirtualScroll(');
    expect(body).toContain('updateFocusVisual({ ensureVisible: false })');
  });

  test('只有 ensureVisible（键盘导航/点击）才允许滚动到聚焦项', () => {
    const body = bodyOf(code, 'function updateFocusVisual(');
    expect(body).toContain('ensureVisible = true');
    expect(body).toContain('virtualScrollState && focusedIndex >= 0 && ensureVisible');
    expect(body).toContain('if (ensureVisible)');
  });
});
