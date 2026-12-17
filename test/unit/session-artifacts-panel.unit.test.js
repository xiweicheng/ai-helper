// @vitest-environment jsdom
// session-artifacts-panel.collectSessionArtifacts 会话级产物聚合单元测试
import { describe, test, expect, beforeAll, vi } from 'vitest';

// mock 工作目录根路径（过滤目录外产物用）
vi.mock('../../src/side_panel/workspace-manager.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getWorkspaceRoot: async () => '/Users/test/.ai-helper-agent/workspace',
    getHomeDir: async () => null,
  };
});

// 补全 chrome mock（import 链较深）
const noop = () => {};
globalThis.chrome = {
  storage: { local: { get: noop, set: noop }, onChanged: { addListener: noop } },
  runtime: {
    lastError: null,
    getManifest: () => ({ content_scripts: [{ js: [] }] }),
    getURL: (p) => p,
    sendMessage: noop,
    onMessage: { addListener: noop },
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

let collectSessionArtifacts;
let getSessionArtifacts;
let getSessionArtifactsCount;
let state;

beforeAll(async () => {
  const mod = await import('../../src/side_panel/session-artifacts-panel.js');
  collectSessionArtifacts = mod.collectSessionArtifacts;
  getSessionArtifacts = mod.getSessionArtifacts;
  getSessionArtifactsCount = mod.getSessionArtifactsCount;
  state = (await import('../../src/side_panel/state.js')).default;
});

function makeLogEntry({ path = '/workspace/hello.txt', action = 'write', timestamp = '2026-01-01T00:00:00Z', size = 5, status = 'success' } = {}) {
  return {
    id: 'log_' + Math.random().toString(36).substring(2, 10),
    iteration: 1,
    timestamp,
    status,
    nodeType: 'tool_exec',
    nodeName: '工具执行: agent_file',
    action: { name: 'agent_file', params: { action, path, content: 'x' } },
    observation: JSON.stringify({ path, size }),
    duration: 10,
  };
}

function makeAssistantMsg({ messageId = 'm1', timestamp = '2026-01-01T00:00:00Z', executionLog = [], content = '' } = {}) {
  return { role: 'assistant', messageId, timestamp, executionLog, content };
}

describe('collectSessionArtifacts', () => {
  test('空输入返回空数组', () => {
    expect(collectSessionArtifacts([])).toEqual([]);
    expect(collectSessionArtifacts(null)).toEqual([]);
  });

  test('只提取 assistant 消息的产物', () => {
    const messages = [
      { role: 'user', executionLog: [makeLogEntry()], content: '' },
      makeAssistantMsg({ executionLog: [makeLogEntry()] }),
    ];
    const artifacts = collectSessionArtifacts(messages);
    expect(artifacts.length).toBe(1);
  });

  test('同一路径跨消息多次操作合并为一行，保留最新状态与来源消息', () => {
    const messages = [
      makeAssistantMsg({
        messageId: 'm1',
        timestamp: '2026-01-01T00:00:00Z',
        executionLog: [makeLogEntry({ path: '/workspace/a.txt', size: 1, timestamp: '2026-01-01T00:00:00Z' })],
      }),
      makeAssistantMsg({
        messageId: 'm2',
        timestamp: '2026-01-01T01:00:00Z',
        executionLog: [makeLogEntry({ path: '/workspace/a.txt', size: 42, timestamp: '2026-01-01T01:00:00Z' })],
      }),
    ];
    const artifacts = collectSessionArtifacts(messages);
    expect(artifacts.length).toBe(1);
    expect(artifacts[0].count).toBe(2);
    expect(artifacts[0].size).toBe(42);
    expect(artifacts[0].messageId).toBe('m2');
    expect(artifacts[0].timestamp).toBe(Date.parse('2026-01-01T01:00:00Z'));
  });

  test('路径规范化后相同（多余斜杠、./ 前缀）视为同一文件', () => {
    const messages = [
      makeAssistantMsg({ messageId: 'm1', executionLog: [makeLogEntry({ path: '/workspace/a.txt' })] }),
      makeAssistantMsg({ messageId: 'm2', executionLog: [makeLogEntry({ path: '/workspace//a.txt' })] }),
    ];
    const artifacts = collectSessionArtifacts(messages);
    expect(artifacts.length).toBe(1);
    expect(artifacts[0].count).toBe(2);
  });

  test('不同文件各自保留，按最新时间倒序', () => {
    const messages = [
      makeAssistantMsg({
        messageId: 'm1',
        executionLog: [
          makeLogEntry({ path: '/workspace/old.txt', timestamp: '2026-01-01T00:00:00Z' }),
          makeLogEntry({ path: '/workspace/new.txt', timestamp: '2026-01-02T00:00:00Z' }),
        ],
      }),
    ];
    const artifacts = collectSessionArtifacts(messages);
    expect(artifacts.map(a => a.fileName)).toEqual(['new.txt', 'old.txt']);
  });

  test('正文 [[artifact:...]] 声明也会聚合进会话列表', () => {
    const messages = [
      makeAssistantMsg({
        messageId: 'm1',
        content: '报告已生成\n[[artifact:reports/out.md|月度报告]]',
        executionLog: [],
      }),
    ];
    const artifacts = collectSessionArtifacts(messages);
    const declared = artifacts.find(a => a.path.includes('reports/out.md'));
    expect(declared).toBeTruthy();
    expect(declared.messageId).toBe('m1');
  });

  test('同一日志中写入后删除的产物标记 deleted', () => {
    const messages = [
      makeAssistantMsg({
        messageId: 'm1',
        executionLog: [
          makeLogEntry({ path: '/workspace/tmp.txt', action: 'write', timestamp: '2026-01-01T00:00:00Z' }),
          makeLogEntry({ path: '/workspace/tmp.txt', action: 'delete', timestamp: '2026-01-01T00:00:01Z' }),
        ],
      }),
    ];
    const artifacts = collectSessionArtifacts(messages);
    expect(artifacts.length).toBe(1);
    expect(artifacts[0].deleted).toBe(true);
  });

  test('产物无时间戳时回退消息时间', () => {
    const messages = [
      makeAssistantMsg({
        messageId: 'm1',
        timestamp: '2026-02-03T04:05:06Z',
        executionLog: [makeLogEntry({ timestamp: '' })],
      }),
    ];
    const artifacts = collectSessionArtifacts(messages);
    expect(artifacts[0].timestamp).toBe(Date.parse('2026-02-03T04:05:06Z'));
  });
});

describe('会话级缓存', () => {
  test('消息列表变化后缓存失效并重新聚合', () => {
    state.activeSessionId = 'session-a';
    state.messageHistory = [
      makeAssistantMsg({ messageId: 'm1', executionLog: [makeLogEntry({ path: '/workspace/a.txt' })] }),
    ];
    expect(getSessionArtifactsCount()).toBe(1);
    state.messageHistory = [
      ...state.messageHistory,
      makeAssistantMsg({ messageId: 'm2', executionLog: [makeLogEntry({ path: '/workspace/b.txt' })] }),
    ];
    expect(getSessionArtifacts()).toHaveLength(2);
    expect(getSessionArtifactsCount()).toBe(2);
    state.activeSessionId = 'session-b';
    state.messageHistory = [];
    expect(getSessionArtifactsCount()).toBe(0);
  });
});
