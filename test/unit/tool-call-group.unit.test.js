// @vitest-environment jsdom
// 回归：连续工具调用折叠分组 + 思考耗时不能因空 thinking-content 跑到最右侧
import { describe, test, expect, beforeAll, beforeEach, afterEach } from 'vitest';

const noop = () => {};

globalThis.chrome = {
  storage: {
    local: {
      get: (keys, cb) => {
        if (typeof cb === 'function') cb({});
        else return Promise.resolve({});
      },
      set: () => Promise.resolve(),
    },
    onChanged: { addListener: noop },
    session: { set: () => Promise.resolve(), get: () => Promise.resolve({}), remove: () => Promise.resolve() },
  },
  runtime: {
    lastError: null,
    getManifest: () => ({ content_scripts: [{ js: [] }] }),
    getURL: (p) => p,
    sendMessage: () => Promise.resolve({}),
    connect: () => ({ onMessage: { addListener: noop }, postMessage: noop, disconnect: noop }),
    onMessage: { addListener: noop, removeListener: noop },
    getContexts: noop,
  },
  tabs: {
    query: noop, get: noop, sendMessage: noop, create: noop, update: noop,
    remove: noop, reload: noop, goBack: noop, goForward: noop,
    captureVisibleTab: noop, onUpdated: { addListener: noop }, onActivated: { addListener: noop },
  },
  scripting: { executeScript: noop },
  bookmarks: { getTree: noop, search: noop },
  history: { search: noop },
  cookies: { get: noop, getAll: noop, set: noop, remove: noop },
  downloads: { download: noop },
  notifications: { create: noop },
  offscreen: { createDocument: noop, hasDocument: noop },
};

let appendToolCallItems;
let appendToolResult;
let setThinkingStartTime;
let repairEmptyThinkingDurations;
let thinkingContentHasContent;
let normalizeToolCallGroups;
let refreshToolGroupHeaders;

beforeAll(async () => {
  ({
    appendToolCallItems,
    appendToolResult,
    setThinkingStartTime,
    repairEmptyThinkingDurations,
    thinkingContentHasContent,
    normalizeToolCallGroups,
    refreshToolGroupHeaders,
  } = await import('../../src/side_panel/chat-streaming.js'));
});

function buildStreamingEl() {
  const el = document.createElement('div');
  el.className = 'message assistant streaming';
  el.innerHTML = `
    <div class="message-content">
      <div class="stream-content"></div>
      <div class="thinking-indicator"><span class="thinking-label">思考中...</span></div>
    </div>
  `;
  document.body.appendChild(el);
  return el;
}

const toolCall = (id, command = 'ls') => ({
  id,
  type: 'function',
  function: { name: 'agent_exec', arguments: JSON.stringify({ command }) },
});

/** 模拟一轮“无思考正文”的思考收口：追加新指示器，隐藏，然后发工具调用 */
function appendRoundWithoutThinking(el, toolCalls) {
  const contentDiv = el.querySelector('.stream-content');
  if (!el.querySelector('.thinking-indicator:not(.hidden)')) {
    const indicator = document.createElement('div');
    indicator.className = 'thinking-indicator';
    indicator.innerHTML = '<span class="thinking-label">思考中...</span>';
    contentDiv.appendChild(indicator);
  }
  appendToolCallItems(el, toolCalls);
}

describe('连续工具调用折叠分组', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    setThinkingStartTime(0);
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('连续两条命令收进一个折叠组，执行中动态在组标题上，完成后消失', async () => {
    const el = buildStreamingEl();
    appendRoundWithoutThinking(el, [toolCall('tc-1', 'cd /tmp')]);
    appendRoundWithoutThinking(el, [toolCall('tc-2', 'ls -la')]);

    const contentDiv = el.querySelector('.stream-content');
    const groups = contentDiv.querySelectorAll('.tool-call-group');
    expect(groups.length).toBe(1);
    expect(groups[0].classList.contains('expanded')).toBe(false);
    expect(groups[0].querySelectorAll('.tool-call-item').length).toBe(2);
    expect(groups[0].querySelector('.tool-call-group-title').textContent).toContain('2');
    expect(groups[0].querySelector('.tool-call-group-status.running')).toBeTruthy();
    expect(groups[0].querySelector('.tool-call-group-spinner')).toBeTruthy();

    appendToolResult({ toolCallId: 'tc-1', success: true, content: 'ok', duration: 5 }, el);
    appendToolResult({ toolCallId: 'tc-2', success: true, content: 'ok', duration: 5 }, el);
    await new Promise(r => setTimeout(r, 500));

    expect(groups[0].querySelector('.tool-call-group-status').textContent).toBe('');
    // 两条各 5ms，组标题展示总耗时
    expect(groups[0].querySelector('.tool-call-group-duration').textContent).toContain('10ms');
  });

  test('中间夹了有内容的思考正文则断开分组', () => {
    const el = buildStreamingEl();
    appendRoundWithoutThinking(el, [toolCall('tc-1')]);
    appendRoundWithoutThinking(el, [toolCall('tc-2')]);

    const contentDiv = el.querySelector('.stream-content');
    // 模拟下一轮思考输出正文
    const indicator = document.createElement('div');
    indicator.className = 'thinking-indicator';
    indicator.innerHTML = '<span class="thinking-label">输出中...</span>';
    contentDiv.appendChild(indicator);
    const thinking = document.createElement('div');
    thinking.className = 'thinking-content';
    thinking.innerHTML = '<div class="markdown-body"><p>我先看看目录结构</p></div>';
    contentDiv.insertBefore(thinking, indicator);
    appendToolCallItems(el, [toolCall('tc-3')]);

    // tc-3 不应并入之前的组
    const groups = contentDiv.querySelectorAll('.tool-call-group');
    expect(groups.length).toBe(1);
    expect(groups[0].querySelectorAll('.tool-call-item').length).toBe(2);
    const card3 = contentDiv.querySelector('.tool-call-item[data-tool-call-id="tc-3"]');
    expect(card3.closest('.tool-call-group')).toBeNull();
  });

  test('历史扁平连续卡片恢复时补成分组，且不重复包裹', () => {
    const scope = document.createElement('div');
    scope.innerHTML = `
      <div class="thinking-process-content">
        <div class="tool-call-item" data-meta-type="exec"><div class="tool-call-header"></div></div>
        <span class="thinking-badge"><span class="thinking-duration">1.0s</span></span>
        <div class="tool-call-item" data-meta-type="exec"><div class="tool-call-header"></div></div>
      </div>
    `;
    normalizeToolCallGroups(scope);
    normalizeToolCallGroups(scope);
    const groups = scope.querySelectorAll('.tool-call-group');
    expect(groups.length).toBe(1);
    expect(groups[0].querySelectorAll('.tool-call-item').length).toBe(2);
    expect(scope.querySelectorAll('.tool-call-group .tool-call-group').length).toBe(0);
  });

  test('旧快照分组恢复时按卡片耗时文本汇总总耗时', () => {
    const scope = document.createElement('div');
    scope.innerHTML = `
      <div class="thinking-process-content">
        <div class="tool-call-item" data-meta-type="exec" data-status="success">
          <div class="tool-call-header"><span class="tool-result-duration">1.2s</span></div>
        </div>
        <div class="tool-call-item" data-meta-type="exec" data-status="success">
          <div class="tool-call-header"><span class="tool-result-duration">2.3s</span></div>
        </div>
      </div>
    `;
    normalizeToolCallGroups(scope);
    expect(scope.querySelector('.tool-call-group-duration').textContent).toContain('3.5s');
  });

  test('旧分组 DOM 恢复：耗时与折叠箭头归拢到右侧 meta 容器', () => {
    const scope = document.createElement('div');
    scope.innerHTML = `
      <div class="tool-call-group">
        <div class="tool-call-group-header">
          <span class="tool-call-group-title">执行了 2 条命令</span>
          <span class="tool-call-group-duration">总耗时 67ms</span>
          <span class="tool-call-group-status"></span>
          <svg class="tool-call-group-chevron"></svg>
        </div>
        <div class="tool-call-group-body">
          <div class="tool-call-item" data-meta-type="exec" data-duration="30"></div>
          <div class="tool-call-item" data-meta-type="exec" data-duration="37"></div>
        </div>
      </div>
    `;
    refreshToolGroupHeaders(scope);
    const meta = scope.querySelector('.tool-call-group-meta');
    expect(meta).toBeTruthy();
    expect(meta.querySelector('.tool-call-group-duration').textContent).toContain('67ms');
    expect(meta.querySelector('.tool-call-group-chevron')).toBeTruthy();
    expect(scope.querySelector('.tool-call-group-header > .tool-call-group-chevron')).toBeNull();
  });
});

describe('思考耗时不会因空正文容器跑到右侧', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    setThinkingStartTime(0);
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('空 thinking-content 不算正文', () => {
    const empty = document.createElement('div');
    empty.className = 'thinking-content';
    empty.innerHTML = '<div class="markdown-body"><p>   </p></div>';
    expect(thinkingContentHasContent(empty)).toBe(false);

    const withText = document.createElement('div');
    withText.className = 'thinking-content';
    withText.textContent = '有内容';
    expect(thinkingContentHasContent(withText)).toBe(true);
  });

  test('无正文思考收口：耗时留在左侧 badge，空容器被移除', () => {
    const el = buildStreamingEl();
    const contentDiv = el.querySelector('.stream-content');
    const indicator = document.createElement('div');
    indicator.className = 'thinking-indicator';
    contentDiv.appendChild(indicator);
    const emptyContent = document.createElement('div');
    emptyContent.className = 'thinking-content';
    contentDiv.insertBefore(emptyContent, indicator);
    setThinkingStartTime(Date.now() - 1200);

    appendToolCallItems(el, [toolCall('tc-d')]);

    expect(contentDiv.querySelector('.thinking-content')).toBeNull();
    const badge = contentDiv.querySelector('.thinking-badge');
    expect(badge.querySelector('.thinking-duration').textContent).toBeTruthy();
    expect(contentDiv.querySelector('.thinking-content[data-duration]')).toBeNull();
  });

  test('旧快照空容器带 data-duration：修复后耗时回到 badge 左侧', () => {
    const scope = document.createElement('div');
    scope.innerHTML = `
      <span class="thinking-badge"><svg></svg></span>
      <div class="thinking-content" data-duration="2.3s"></div>
    `;
    repairEmptyThinkingDurations(scope);
    expect(scope.querySelector('.thinking-content')).toBeNull();
    expect(scope.querySelector('.thinking-badge .thinking-duration').textContent).toBe('2.3s');
    expect(scope.querySelector('.thinking-content[data-duration]')).toBeNull();
  });
});
