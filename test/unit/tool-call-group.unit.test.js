// @vitest-environment jsdom
// 回归：连续工具调用折叠分组 + 思考耗时不能因空 thinking-content 跑到最右侧
import { describe, test, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const { loadPrototypeSpy } = vi.hoisted(() => ({ loadPrototypeSpy: vi.fn() }));
vi.mock('../../src/side_panel/ui-prototype.js', () => ({
  loadAndShowPrototype: loadPrototypeSpy,
}));

const CHAT_MANAGER_SRC = readFileSync(path.resolve(process.cwd(), 'src/side_panel/chat-manager.js'), 'utf8');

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
let bindProcessHeaderClick;
let restoreMessageFromHtml;
let beginThinkingRound;
let updateStreamingMessage;
let finalizeStreamingMessage;
let compactCdCommandForDisplay;

beforeAll(async () => {
  ({
    appendToolCallItems,
    appendToolResult,
    setThinkingStartTime,
    repairEmptyThinkingDurations,
    thinkingContentHasContent,
    normalizeToolCallGroups,
    refreshToolGroupHeaders,
    bindProcessHeaderClick,
    beginThinkingRound,
    updateStreamingMessage,
    finalizeStreamingMessage,
    compactCdCommandForDisplay,
  } = await import('../../src/side_panel/chat-streaming.js'));
  ({ restoreMessageFromHtml } = await import('../../src/side_panel/chat-manager.js'));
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
    expect(groups[0].querySelector('.tool-call-group-running-label').textContent).toContain('正在执行');
    const runningCommand = groups[0].querySelector('.tool-call-group-running-command');
    expect(runningCommand.textContent).toBe('ls -la');
    expect(runningCommand.title).toBe('ls -la');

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

  test('状态筛选同步更新分组标题/耗时，并在无匹配时隐藏整个分组', () => {
    const scope = document.createElement('div');
    scope.innerHTML = `
      <div class="thinking-process">
        <div class="thinking-process-header">
          <span class="thinking-process-stat">3</span>
          <span class="thinking-process-stat">2</span>
          <span class="thinking-process-stat">1</span>
        </div>
        <div class="thinking-process-content">
          <div class="tool-call-item" data-meta-type="exec" data-status="success" data-duration="10"></div>
          <div class="tool-call-item" data-meta-type="exec" data-status="failed" data-duration="20"></div>
          <div class="tool-call-item" data-meta-type="exec" data-status="success" data-duration="30"></div>
        </div>
      </div>
    `;
    document.body.appendChild(scope);
    normalizeToolCallGroups(scope.querySelector('.thinking-process-content'));
    const processHistory = scope.querySelector('.thinking-process');
    const header = processHistory.querySelector('.thinking-process-header');
    bindProcessHeaderClick(header);
    const group = processHistory.querySelector('.tool-call-group');
    const title = group.querySelector('.tool-call-group-title');
    const duration = group.querySelector('.tool-call-group-duration');

    expect(group.style.display).toBe('');
    expect(title.textContent).toContain('3');
    expect(duration.textContent).toContain('60ms');

    const stats = header.querySelectorAll('.thinking-process-stat');
    // 点击成功筛选：只统计 2 条成功命令共 40ms
    stats[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(group.style.display).toBe('');
    expect(title.textContent).toContain('2');
    expect(duration.textContent).toContain('40ms');

    // 点击失败筛选：只统计 1 条失败命令共 20ms
    stats[2].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(group.style.display).toBe('');
    expect(title.textContent).toContain('1');
    expect(duration.textContent).toContain('20ms');

    // 再次点击取消筛选：恢复全量统计
    stats[2].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(group.style.display).toBe('');
    expect(title.textContent).toContain('3');
    expect(duration.textContent).toContain('60ms');

    // 分组内没有失败命令时，筛选失败应隐藏整个分组
    processHistory.querySelector('.tool-call-item[data-status="failed"]').dataset.status = 'success';
    stats[2].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(group.style.display).toBe('none');
    stats[2].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(group.style.display).toBe('');
  });
});

describe('执行命令开头 cd 前缀精简展示', () => {
  test('连续 cd 与长路径只保留最后一个目录，真正命令前置可见', () => {
    expect(compactCdCommandForDisplay('cd /Users/xiweicheng/Documents/project && npm test'))
      .toBe('cd …/project && npm test');
    expect(compactCdCommandForDisplay('cd /Users/xiweicheng && cd Documents && cd project && pnpm build'))
      .toBe('cd …/project && pnpm build');
    expect(compactCdCommandForDisplay('cd "/Users/a b/my app" && ls -la'))
      .toBe('cd …/my app && ls -la');
    expect(compactCdCommandForDisplay('cd sub && npm test'))
      .toBe('cd sub && npm test');
    // 单条 cd 的目标只有一个目录或路径很短时保持原样，避免 /tmp 变成 …/tmp
    expect(compactCdCommandForDisplay('cd /tmp && pwd && ls | head -3'))
      .toBe('cd /tmp && pwd && ls | head -3');
    expect(compactCdCommandForDisplay('cd /app/src && npm test'))
      .toBe('cd /app/src && npm test');
    expect(compactCdCommandForDisplay('cd "/tmp" && ls'))
      .toBe('cd "/tmp" && ls');
    expect(compactCdCommandForDisplay('npm test && cd /a/b/vendor'))
      .toBe('npm test && cd /a/b/vendor');
    // 单个短路径 cd 不裁剪，|| 后的 fallback cd 也保持原样
    expect(compactCdCommandForDisplay('cd /a || cd /b && npm test'))
      .toBe('cd /a || cd /b && npm test');
  });

  test('工具卡片摘要使用精简命令，title 与分组执行中状态也保持精简可见', () => {
    const el = buildStreamingEl();
    const cmd1 = 'cd /Users/xiweicheng/Documents/trae_projects/ai-helper && npm run build';
    const cmd2 = 'cd /Users/xiweicheng/Documents/trae_projects/ai-helper && pnpm test';
    appendRoundWithoutThinking(el, [toolCall('tc-1', cmd1)]);
    const contentDiv = el.querySelector('.stream-content');
    const card1 = contentDiv.querySelector('.tool-call-item[data-tool-call-id="tc-1"]');
    expect(card1.querySelector('.tool-call-cmd').textContent).toBe('$ cd …/ai-helper && npm run build');
    expect(card1.querySelector('.tool-call-summary').title).toBe(cmd1);

    appendRoundWithoutThinking(el, [toolCall('tc-2', cmd2)]);
    const group = contentDiv.querySelector('.tool-call-group');
    expect(group.querySelector('.tool-call-group-running-command').textContent)
      .toBe('cd …/ai-helper && pnpm test');
  });
});

describe('连续命令轮次状态避免整行指示器反复跳动', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    setThinkingStartTime(0);
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('轮次之间复用卡片/分组标题活动态，不再插入整行思考指示器', async () => {
    const el = buildStreamingEl();
    appendRoundWithoutThinking(el, [toolCall('tc-1')]);
    appendToolResult({ toolCallId: 'tc-1', success: true, content: 'ok', duration: 5 }, el);
    await new Promise(r => setTimeout(r, 450));
    const contentDiv = el.querySelector('.stream-content');
    const card1 = contentDiv.querySelector('.tool-call-item[data-tool-call-id="tc-1"]');

    // 第二轮思考开始：状态显示在已有工具卡片标题中，不新增整行指示器
    beginThinkingRound(el);
    expect(contentDiv.querySelector('.thinking-indicator:not(.hidden)')).toBeNull();
    expect(card1.querySelector('.tool-call-round-activity').textContent).toContain('思考中');

    // 第二轮无正文直接发起命令：活动态清除，两张卡片折叠进分组
    appendToolCallItems(el, [toolCall('tc-2')]);
    expect(contentDiv.querySelector('.tool-call-round-activity')).toBeNull();
    expect(contentDiv.querySelectorAll('.tool-call-group').length).toBe(1);
    expect(contentDiv.querySelector('.thinking-indicator:not(.hidden)')).toBeNull();

    appendToolResult({ toolCallId: 'tc-2', success: true, content: 'ok', duration: 5 }, el);
    await new Promise(r => setTimeout(r, 450));
    const group = contentDiv.querySelector('.tool-call-group');

    // 第三轮思考开始：状态显示在分组标题中，仍然没有整行指示器
    beginThinkingRound(el);
    expect(contentDiv.querySelector('.thinking-indicator:not(.hidden)')).toBeNull();
    expect(group.querySelector('.tool-call-group-status.thinking').textContent).toContain('思考中');

    // 第三条命令到达：活动态切成执行中，分组追加到 3 条
    appendToolCallItems(el, [toolCall('tc-3')]);
    expect(group.querySelector('.tool-call-round-activity')).toBeNull();
    expect(group.querySelectorAll('.tool-call-item').length).toBe(3);
    expect(group.querySelector('.tool-call-group-status.thinking')).toBeNull();
    expect(group.querySelector('.tool-call-group-status.running')).toBeTruthy();
  });

  test('轮次间有正文输出时活动态切为输出中，正文落在分组之后而非组内', async () => {
    const el = buildStreamingEl();
    appendRoundWithoutThinking(el, [toolCall('tc-1')]);
    appendToolResult({ toolCallId: 'tc-1', success: true, content: 'ok', duration: 5 }, el);
    await new Promise(r => setTimeout(r, 450));
    const contentDiv = el.querySelector('.stream-content');
    const card1 = contentDiv.querySelector('.tool-call-item[data-tool-call-id="tc-1"]');

    beginThinkingRound(el);
    updateStreamingMessage(el, '我现在检查一下目录结构');
    expect(card1.querySelector('.tool-call-round-activity').textContent).toContain('输出中');
    expect(contentDiv.querySelector('.thinking-indicator:not(.hidden)')).toBeNull();
    expect(contentDiv.lastElementChild.classList.contains('thinking-content')).toBe(true);
    expect(contentDiv.lastElementChild.textContent).toContain('我现在检查一下目录结构');
    expect(card1.querySelector('.thinking-content')).toBeNull();

    // 正文之后的工具调用不应并入此前的卡片分组（中间有思考正文）
    appendToolCallItems(el, [toolCall('tc-2')]);
    expect(contentDiv.querySelector('.tool-call-round-activity')).toBeNull();
    expect(contentDiv.querySelectorAll('.tool-call-group').length).toBe(0);
    expect(contentDiv.querySelectorAll('.tool-call-item').length).toBe(2);
  });

  test('finalize 收口清除卡片上的临时活动态', async () => {
    const el = buildStreamingEl();
    appendRoundWithoutThinking(el, [toolCall('tc-1')]);
    appendToolResult({ toolCallId: 'tc-1', success: true, content: 'ok', duration: 5 }, el);
    await new Promise(r => setTimeout(r, 450));
    beginThinkingRound(el);
    expect(el.querySelector('.tool-call-round-activity')).toBeTruthy();

    finalizeStreamingMessage(el, '最终回答', [], null, null, false);
    expect(el.querySelector('.tool-call-round-activity')).toBeNull();
    expect(el.querySelector('.thinking-indicator:not(.hidden)')).toBeNull();
  });
});

describe('预算软着陆恢复消息的原型预览按钮', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="chatContainer"></div>';
    loadPrototypeSpy.mockClear();
  });

  test('恢复时透传 msgEntry，剥离执行日志属性后原型按钮仍可点击', () => {
    const msgEntry = {
      role: 'assistant',
      content: '预览已生成',
      messageId: 'msg-budget-1',
      executionLog: [{ nodeType: 'tool_exec', status: 'success', action: { name: 'preview_ui' }, prototypeId: 'proto-1' }],
    };
    const html = `
      <div class="message assistant" data-message-id="msg-budget-1">
        <div class="message-content"><div class="markdown-body">预览已生成</div></div>
        <div class="message-footer"><button class="prototype-btn-small" type="button">查看原型</button></div>
      </div>
    `;
    const restored = restoreMessageFromHtml(html, 'msg-budget-1', 'budget', false, msgEntry);
    const btn = restored.querySelector('.prototype-btn-small');
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(loadPrototypeSpy).toHaveBeenCalledWith('proto-1');

    // 源码守卫：预算分支调用处需把 msgEntry 作为第 5 个参数传入
    expect(CHAT_MANAGER_SRC).toMatch(/restoreMessageFromHtml\(streamingHtml, assistantMsgId, budgetEnded \? 'budget' : false, false, msgEntry\)/);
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
