// 网页划词工具栏溢出菜单「添加到对话」源码守卫测试。
//
// 需求：网页划词工具条三个点展开的菜单里增加「添加到对话」，仅在侧边栏「划词」总开关
// 关闭时展示（开启时选中已自动引用到输入框，无需重复入口）。点击后把选中文本挂到
// 侧边栏输入框上方做引用效果，不发送；侧边栏未打开时通过 session 待办恢复。
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p) => readFileSync(resolve(process.cwd(), p), 'utf8');

const toolbarSrc = read('src/content/selection-toolbar.js');
const backgroundSrc = read('src/background/index.js');
const sidePanelSrc = read('src/side_panel/index.js');

const renderFn = toolbarSrc.slice(
  toolbarSrc.indexOf('function renderOverflowDropdown'),
  toolbarSrc.indexOf('/** 同步「结合网页上下文」菜单项的勾选态 */')
);
const clickHandler = toolbarSrc.slice(
  toolbarSrc.indexOf('overflowDropdownEl._clickHandler = (e) => {'),
  toolbarSrc.indexOf('overflowDropdownEl.addEventListener(\'click\'')
);
const sendFn = toolbarSrc.slice(
  toolbarSrc.indexOf('function sendSelectionToConversation'),
  toolbarSrc.indexOf('function sendToSidePanelInputWithContext')
);

describe('网页划词工具栏「添加到对话」入口', () => {
  test('溢出菜单渲染「添加到对话」项，文案走 i18n', () => {
    expect(renderFn).toContain('aih-dropdown-add-to-conversation');
    expect(renderFn).toContain("t('selToolbar.addToConversation')");
    expect(renderFn).toContain('ICONS.addToChat');
    // 归入下方设置区块：排在分隔线与「设置」之后，不与上方直接触发指令的 AI 操作项混排
    const dividerIdx = renderFn.indexOf('aih-dropdown-divider');
    const settingsIdx = renderFn.indexOf('aih-dropdown-settings');
    const addIdx = renderFn.indexOf('aih-dropdown-add-to-conversation');
    expect(addIdx).toBeGreaterThan(dividerIdx);
    expect(addIdx).toBeGreaterThan(settingsIdx);
  });

  test('点击菜单项把当前选中文本送入侧边栏，不直接发送并收口工具栏', () => {
    expect(clickHandler).toContain('.aih-dropdown-add-to-conversation');
    expect(clickHandler).toContain('sendSelectionToConversation(currentSelectedText)');
    expect(sendFn).toContain("type: 'ADD_SELECTION_TO_CONVERSATION'");
    expect(sendFn).toContain('hideToolbar()');
    expect(sendFn).toContain('removeAllRanges');
  });

  test('菜单项显隐跟随侧边栏「划词」总开关：开启时隐藏、关闭时展示', () => {
    expect(toolbarSrc).toContain('let selectionQueryEnabled = false;');
    expect(toolbarSrc).toContain('function updateAddToConversationMenuVisibility()');
    expect(toolbarSrc).toMatch(/item\.style\.display = selectionQueryEnabled \? 'none' : ''/);
    // 初始读取与 storage 变更都要同步
    const loadFn = toolbarSrc.slice(
      toolbarSrc.indexOf('function loadToggleState'),
      toolbarSrc.indexOf('// 重扫整棵 DOM')
    );
    expect(loadFn).toContain("'enableSelectionQuery'");
    expect(loadFn).toContain('selectionQueryEnabled = !!result.enableSelectionQuery');
    expect(loadFn).toContain('updateAddToConversationMenuVisibility()');
    const changedHandler = toolbarSrc.slice(
      toolbarSrc.indexOf('chrome.storage.onChanged.addListener'),
      toolbarSrc.indexOf('// 语言切换时刷新工具栏缓存')
    );
    expect(changedHandler).toContain('changes.enableSelectionQuery');
    expect(changedHandler).toContain('selectionQueryEnabled = !!changes.enableSelectionQuery.newValue');
    expect(changedHandler).toContain('updateAddToConversationMenuVisibility()');
  });

  test('toolsbar i18n 键在 zh/en 两个注册块成对存在', () => {
    const zhStart = toolbarSrc.indexOf("registerTranslations('zh', {\n  selToolbar:");
    const enStart = toolbarSrc.indexOf("registerTranslations('en', {\n  selToolbar:");
    expect(zhStart).toBeGreaterThan(-1);
    expect(enStart).toBeGreaterThan(zhStart);
    const zhBlock = toolbarSrc.slice(zhStart, enStart);
    const enBlock = toolbarSrc.slice(enStart, enStart + 4000);
    for (const [name, block] of [['zh', zhBlock], ['en', enBlock]]) {
      expect(block, name).toContain('addToConversation');
    }
  });
});

describe('背景转发与侧边栏挂载', () => {
  test('background 处理 ADD_SELECTION_TO_CONVERSATION：打开侧边栏并落待办副本', () => {
    const start = backgroundSrc.indexOf("if (message.type === 'ADD_SELECTION_TO_CONVERSATION') {");
    expect(start).toBeGreaterThan(-1);
    const block = backgroundSrc.slice(start, backgroundSrc.indexOf("if (message.type === 'DIRECT_SEND') {", start));
    expect(block).toContain('bindSidePanelToTab(tabId)');
    expect(block).toContain('chrome.sidePanel.open({ tabId })');
    expect(block).toContain('pendingSelectionAttach');
    expect(block).toContain("type: 'ADD_SELECTION_TO_CONVERSATION'");
  });

  test('side_panel 收到实时消息后强制挂载选中内容（不校验划词总开关）并清除待办', () => {
    expect(sidePanelSrc).toMatch(/message\.type === 'ADD_SELECTION_TO_CONVERSATION'[\s\S]*addSelectionToConversation\(message\.text\)/);
    expect(sidePanelSrc).toMatch(/message\.type === 'ADD_SELECTION_TO_CONVERSATION'[\s\S]*pendingSelectionAttach/);
    // 启动时消费未送达的待办
    expect(sidePanelSrc).toContain("'pendingSelectionAttach'");
    expect(sidePanelSrc).toMatch(/pendingTasks\.pendingSelectionAttach[\s\S]*addSelectionToConversation\(text\)/);
  });
});
