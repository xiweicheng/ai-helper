// @vitest-environment jsdom
import { describe, test, expect, beforeEach } from 'vitest';
import state from '../../src/side_panel/state.js';
import {
  stripHeavyDatasetAttrsFromHtml,
  capturePersistedMessageHtml,
  captureContainerHtml,
  hydrateMessageDatasets,
  getMessageExecutionLog,
  getMessageTextContent,
  getMessageRawContent,
} from '../../src/side_panel/message-dataset.js';

describe('message-dataset 快照瘦身与按需恢复', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    state.messageHistory = [];
  });

  test('旧快照剥离大 dataset 属性：属性值内含 > / 引号转义也不会截断，且不误伤正文', () => {
    const log = JSON.stringify([{ nodeType: 'tool_exec', observation: 'a > b && c < d' }]);
    const html = `<div class="message assistant" data-message-id="m1" data-execution-log="${log.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}" data-raw-content="x &gt; y" data-text-content_="plain"><div class="message-content">示例 &lt;div data-raw-content=&quot;keep&quot;&gt;</div></div>`;
    const cleaned = stripHeavyDatasetAttrsFromHtml(html);
    expect(cleaned).not.toContain('data-execution-log');
    expect(cleaned).not.toContain('data-raw-content="x');
    expect(cleaned).not.toContain('data-text-content_');
    expect(cleaned).toContain('data-message-id="m1"');
    expect(cleaned).toContain('示例 &lt;div data-raw-content=&quot;keep&quot;&gt;');
  });

  test('捕获 HTML 时临时剥离并同步还原活元素属性', () => {
    const el = document.createElement('div');
    el.className = 'message assistant';
    el.dataset.messageId = 'm2';
    el.dataset.executionLog = JSON.stringify([{ observation: 'x > y "z"' }]);
    el.dataset.rawContent = 'raw';
    el.textContent = 'hello';
    const captured = capturePersistedMessageHtml(el);
    expect(captured).not.toContain('data-execution-log');
    expect(captured).not.toContain('data-raw-content');
    expect(el.dataset.executionLog).toContain('x > y');
    expect(el.dataset.rawContent).toBe('raw');
  });

  test('容器快照剥离嵌套消息属性并还原', () => {
    const container = document.createElement('div');
    container.innerHTML = '<div class="message user" data-message-id="u1" data-text-content_="t">u</div><div class="message assistant" data-message-id="a1" data-raw-content="r">a</div>';
    const snap = captureContainerHtml(container);
    expect(snap).not.toContain('data-text-content_');
    expect(snap).not.toContain('data-raw-content');
    expect(container.querySelector('[data-message-id="u1"]').dataset.textContent_).toBe('t');
    expect(container.querySelector('[data-message-id="a1"]').dataset.rawContent).toBe('r');
  });

  test('轻量恢复的消息按会话历史按需读取 executionLog / 文本 / 原始内容', () => {
    const msg = {
      messageId: 'm3',
      role: 'assistant',
      content: '最终**内容**',
      executionLog: [{ nodeType: 'tool_exec', observation: 'ok' }],
    };
    state.messageHistory = [msg];
    const container = document.createElement('div');
    container.innerHTML = '<div class="message assistant" data-message-id="m3"></div>';
    hydrateMessageDatasets(container, state.messageHistory);
    const el = container.querySelector('.message');
    expect(el.hasAttribute('data-execution-log')).toBe(false);
    expect(getMessageExecutionLog(el)).toBe(msg.executionLog);
    expect(getMessageTextContent(el)).toBe('最终**内容**');
    expect(getMessageRawContent(el)).toBe('最终**内容**');
  });
});
