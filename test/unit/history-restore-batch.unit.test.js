// @vitest-environment jsdom
// 批量恢复（切会话全量重建）收口守卫
//
// 背景：切换会话时，原实现逐条调用 restoreMessageFromHtml：每条消息各做十余次
// querySelectorAll + 逐元素 addEventListener，长会话切换是主要长任务来源。
// 现改为「逐条只解析 + 追加」+「整容器一次收口」：
//   restoreMessageFromHtmlLite(...) → finalizeRestoredHistory(container)
// 本文件锁住三件容易在改造中静默坏掉的事：
//   R1 收口后按钮可用（不能因为"只解析不绑定"而丢了事件）
//   R2 恰好绑一次（addMessage 建的消息不能再被容器级重绑一次，否则收藏加了又删、
//      导出下拉 toggle 两次等于没反应）
//   R3 绑定标记不能进 HTML（缓存快照序列化后再次恢复仍必须可点）
// 以及逐条语义里「必须保留」的部分：续跑按钮补齐、旧 .streaming 清理、
// 思考耗时标记归位、旧快照大属性瘦身回写。
import { describe, test, expect, beforeAll, beforeEach, vi } from 'vitest';

const noop = () => {};

globalThis.chrome = {
  storage: {
    local: {
      get: (keys, cb) => {
        if (typeof cb === 'function') cb({});
        else return Promise.resolve({});
      },
      set: () => Promise.resolve(),
      remove: () => Promise.resolve(),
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

let restoreMessageFromHtmlLite;
let finalizeRestoredHistory;
let addMessage;
let state;

beforeAll(async () => {
  ({ restoreMessageFromHtmlLite, finalizeRestoredHistory, addMessage } = await import('../../src/side_panel/chat-manager.js'));
  state = (await import('../../src/side_panel/state.js')).default;
});

function mountContainer() {
  document.body.innerHTML = '<div id="chatContainer"></div>';
  return document.getElementById('chatContainer');
}

/** 一条最小可用的助手消息 HTML：footer 里放导出触发器，用来观察事件是否恰好绑一次 */
function assistantHtml({ id = 'm1', classes = 'message assistant', extraBody = '', thinking = '' } = {}) {
  return `<div class="${classes}" data-message-id="${id}">
    <div class="message-content">
      ${thinking}
      <div class="markdown-body"><p>回答正文</p></div>
      ${extraBody}
    </div>
    <div class="message-footer">
      <button class="copy-btn">复制</button>
      <div class="export-menu-container">
        <button class="export-trigger-btn">导出</button>
        <div class="export-dropdown"></div>
      </div>
    </div>
  </div>`;
}

function click(el) {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

beforeEach(() => {
  state.messageHistory = [];
  state.activeSessionId = 'sess_test';
});

describe('R1 收口后按钮可用', () => {
  test('lite 阶段不绑定，finalize 之后导出下拉可正常展开', () => {
    const container = mountContainer();
    restoreMessageFromHtmlLite(assistantHtml(), 'm1');
    const trigger = container.querySelector('.export-trigger-btn');

    // lite 阶段：还没有任何监听（点一下不该有反应）
    click(trigger);
    expect(container.querySelector('.export-dropdown').classList.contains('show')).toBe(false);

    finalizeRestoredHistory(container);
    click(trigger);
    expect(container.querySelector('.export-dropdown').classList.contains('show')).toBe(true);
  });
});

describe('R2 恰好绑一次', () => {
  test('finalize 后导出下拉是「单击展开、再击收起」（存在两个监听就会互相抵消）', () => {
    const container = mountContainer();
    restoreMessageFromHtmlLite(assistantHtml(), 'm1');
    finalizeRestoredHistory(container);

    const dropdown = container.querySelector('.export-dropdown');
    const trigger = container.querySelector('.export-trigger-btn');
    click(trigger);
    expect(dropdown.classList.contains('show')).toBe(true);
    click(trigger);
    expect(dropdown.classList.contains('show')).toBe(false);
  });

  test('addMessage 建出来的消息不会被容器级重绑（导出下拉单击仍展开）', () => {
    const container = mountContainer();
    addMessage('assistant', '模型回答', false, [], null, false, null, 'm_add', [], false, null, null);
    finalizeRestoredHistory(container);

    const trigger = container.querySelector('.export-trigger-btn');
    expect(trigger).toBeTruthy();
    click(trigger);
    expect(container.querySelector('.export-dropdown').classList.contains('show')).toBe(true);
  });
});

describe('R3 绑定标记不进入 HTML（缓存快照往返后仍可点）', () => {
  test('addMessage → finalize → 序列化 → 重新挂载 → finalize，按钮仍只绑一次', () => {
    const container = mountContainer();
    addMessage('assistant', '模型回答', false, [], null, false, null, 'm_add', [], false, null, null);
    finalizeRestoredHistory(container);

    // 模拟 sessionDOMCache：只保留 HTML 字符串
    const cachedHtml = container.innerHTML;
    expect(cachedHtml).not.toContain('self-bound');
    expect(cachedHtml).not.toContain('selfBound');

    // 模拟缓存命中：新的 DOM 节点（没有任何 JS 属性）
    const again = mountContainer();
    again.innerHTML = cachedHtml;
    finalizeRestoredHistory(again);

    click(again.querySelector('.export-trigger-btn'));
    expect(again.querySelector('.export-dropdown').classList.contains('show')).toBe(true);
  });
});

describe('逐条语义在批量路径里必须保留', () => {
  test('旧快照残留的 .streaming 在恢复阶段就被清除', () => {
    const container = mountContainer();
    restoreMessageFromHtmlLite(assistantHtml({ classes: 'message assistant streaming' }), 'm1');
    // 解析阶段即清掉：恢复出来的不是流式节点
    expect(container.querySelector('.message').classList.contains('streaming')).toBe(false);
    finalizeRestoredHistory(container);
    expect(container.querySelector('.message').classList.contains('streaming')).toBe(false);
  });

  test('浮动思考耗时标记被挪进正文首段（批量版位置修复生效）', () => {
    const container = mountContainer();
    const thinking = `
      <span class="thinking-badge"><span class="thinking-duration">1.2s</span></span>
      <div class="thinking-content"><p>思考正文</p></div>`;
    restoreMessageFromHtmlLite(assistantHtml({ thinking }), 'm1');
    finalizeRestoredHistory(container);

    const content = container.querySelector('.thinking-content');
    expect(content.dataset.duration).toBe('1.2s');
    expect(container.querySelector('.thinking-badge .thinking-duration')).toBeNull();
    // 已被插入到 thinking-content 的正文里（而不是留在外面当浮动兄弟节点）
    expect(content.querySelector('p .thinking-badge')).toBeTruthy();
  });

  test('resumable 消息补齐「继续执行」按钮，且只有一个', () => {
    const container = mountContainer();
    state.messageHistory = [{ role: 'assistant', messageId: 'm1', resumable: 'budget', content: '部分完成' }];
    restoreMessageFromHtmlLite(assistantHtml(), 'm1', state.messageHistory[0]);
    expect(container.querySelector('.resume-task-btn')).toBeNull();

    finalizeRestoredHistory(container);
    expect(container.querySelectorAll('.resume-task-btn').length).toBe(1);

    // 再收口一次也不能挂第二个（幂等）
    finalizeRestoredHistory(container);
    expect(container.querySelectorAll('.resume-task-btn').length).toBe(1);
  });

  test('lite 仍会剥离旧快照的大体积 dataset 并回写瘦身结果', () => {
    const container = mountContainer();
    const bigLog = JSON.stringify([{ nodeType: 'tool_exec', action: { name: 'agent_exec' } }]);
    const html = `<div class="message assistant" data-message-id="m1" data-execution-log="${bigLog}">
      <div class="message-content"><div class="markdown-body"><p>回答</p></div></div>
    </div>`;
    const record = { role: 'assistant', messageId: 'm1', content: '回答', htmlContent: html };
    state.messageHistory = [record];

    const el = restoreMessageFromHtmlLite(html, 'm1', record);
    expect(el.hasAttribute('data-execution-log')).toBe(false);
    // 回写：下次保存时用瘦身后的 HTML
    expect(record.htmlContent).not.toContain('data-execution-log');
    expect(container.querySelector('.message')).toBeTruthy();
  });
});
