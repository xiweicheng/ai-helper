// @vitest-environment jsdom
// 文件链接探测去重（切换会话时的 O(条数) 代理请求）
//
// 背景：批量恢复时每条消息都会 applyFilePathLinks，旧实现每条各发一次
// GET /api/status/detail 取工作目录根；工具类长会话上百条 = 上百个请求 + 上百次 JSON 解析。
// 现由 createFileLinkContext 把「整轮的根探测」合并成一次，并记忆路径解析结果。
//
// 本文件用真实模块 + stub fetch 来计数（不 mock workspace-manager：
// 动态 import 与 vi.mock 在并发下会退化成真实模块，断言会失真）。
// 锁住：
//   D1 一轮内 N 条消息只探测 1 次，且链接仍然正常生成
//   D2 不传 ctx 的单条路径保持旧行为（每条各探测一次）
//   D3 会话已切换时本轮作废（不再探测、不产生链接）
//   D4 同一 ctx 的后续消息复用本轮探测
import { describe, test, expect, beforeAll, beforeEach, vi } from 'vitest';

const noop = () => {};

const AGENT = { id: 'a1', url: 'http://agent.test', token: 'plain-token' };

globalThis.chrome = {
  storage: {
    local: {
      get: (keys, cb) => {
        const all = { pairedAgents: [AGENT], activeAgentId: AGENT.id };
        const result = {};
        if (Array.isArray(keys)) for (const k of keys) result[k] = all[k];
        else Object.assign(result, all);
        if (typeof cb === 'function') { cb(result); return undefined; }
        return Promise.resolve(result);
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
    sendMessage: (msg) => {
      // 文件存在校验：明确返回 true（等价于 Agent 在线且文件存在）
      if (msg && msg.type === 'CHECK_FILES_EXIST') {
        const results = {};
        for (const p of msg.paths || []) results[p] = true;
        return Promise.resolve({ success: true, results });
      }
      return Promise.resolve({});
    },
    connect: () => ({ onMessage: { addListener: noop }, postMessage: noop, disconnect: noop }),
    onMessage: { addListener: noop, removeListener: noop },
    getContexts: noop,
  },
  tabs: {
    query: noop, get: noop, sendMessage: noop, create: noop, update: noop,
    remove: noop, reload: noop, goBack: noop, goForward: noop,
    captureVisibleTab: noop,
    onUpdated: { addListener: noop },
    onActivated: { addListener: noop },
    onRemoved: { addListener: noop },
  },
  scripting: { executeScript: noop },
  bookmarks: { getTree: noop, search: noop },
  history: { search: noop },
  downloads: { download: noop },
  notifications: { create: noop },
  offscreen: { createDocument: noop, hasDocument: noop },
};

let applyFilePathLinks;
let createFileLinkContext;
let resolveWorkspaceAbsolutePath;

/** 只统计「取工作目录根」的探测请求 */
function statusDetailFetches() {
  return globalThis.fetch.mock.calls.filter(([url]) => String(url).includes('/api/status/detail')).length;
}

beforeAll(async () => {
  globalThis.fetch = vi.fn(async () => ({
    ok: true,
    json: async () => ({ success: true, workdir: '/work', homeDir: '/home/u' }),
  }));
  ({ applyFilePathLinks, createFileLinkContext } = await import('../../src/side_panel/markdown-render.js'));
  ({ resolveWorkspaceAbsolutePath } = await import('../../src/side_panel/workspace-panel.js'));
  // 预热路径解析的工作目录缓存：让后续每条消息的 resolveWorkspaceAbsolutePath 不再触发探测，
  // 这样 fetch 计数就只剩「applyFilePathLinks 自己发起的根探测」，可以直接断言次数
  await resolveWorkspaceAbsolutePath('warmup.txt');
});

beforeEach(() => {
  globalThis.fetch.mockClear();
  document.body.innerHTML = '';
});

function mountMessage(text) {
  const el = document.createElement('div');
  el.className = 'message assistant';
  el.innerHTML = `<div class="markdown-body"><p>${text}</p></div>`;
  document.body.appendChild(el);
  return el;
}

const PATH_TEXT = '见 src/side_panel/index.js 这个文件';

describe('D1 一轮内只探测一次', () => {
  test('3 条消息共享 ctx：探测 1 次，且每条都能生成链接', async () => {
    const els = [mountMessage(PATH_TEXT), mountMessage(PATH_TEXT), mountMessage(PATH_TEXT)];
    const ctx = createFileLinkContext({ sessionId: 's1', getSessionId: () => 's1' });

    await Promise.all(els.map(el => applyFilePathLinks(el, [], ctx)));

    expect(statusDetailFetches(), '整轮只探测一次根路径').toBe(1);
    for (const el of els) {
      expect(el.querySelectorAll('.chat-file-link').length, '文件链接仍要正常生成').toBe(1);
    }
  });
});

describe('D2 无 ctx 保持旧行为', () => {
  test('3 条消息各探测一次（单条恢复路径不共享）', async () => {
    const els = [mountMessage(PATH_TEXT), mountMessage(PATH_TEXT), mountMessage(PATH_TEXT)];

    await Promise.all(els.map(el => applyFilePathLinks(el, [])));

    expect(statusDetailFetches(), '单条路径仍是每条各探测一次').toBe(3);
    for (const el of els) {
      expect(el.querySelectorAll('.chat-file-link').length).toBe(1);
    }
  });
});

describe('D3 会话切换后本轮作废', () => {
  test('ctx 属于旧会话时不再探测、不产生链接', async () => {
    const el = mountMessage(PATH_TEXT);
    const ctx = createFileLinkContext({ sessionId: 's1', getSessionId: () => 's2' });

    await applyFilePathLinks(el, [], ctx);

    expect(statusDetailFetches()).toBe(0);
    expect(el.querySelectorAll('.chat-file-link').length).toBe(0);
  });

  test('会话未变化时正常转链', async () => {
    const el = mountMessage(PATH_TEXT);
    const ctx = createFileLinkContext({ sessionId: 's1', getSessionId: () => 's1' });
    await applyFilePathLinks(el, [], ctx);
    expect(el.querySelectorAll('.chat-file-link').length).toBe(1);
  });
});

describe('D4 同一 ctx 复用本轮探测', () => {
  test('同一 token 在两条消息里都出链接，且只探测一次', async () => {
    const ctx = createFileLinkContext({ sessionId: 's1', getSessionId: () => 's1' });
    const el1 = mountMessage(PATH_TEXT);
    const el2 = mountMessage(PATH_TEXT);

    await applyFilePathLinks(el1, [], ctx);
    await applyFilePathLinks(el2, [], ctx);

    expect(statusDetailFetches()).toBe(1);
    expect(el1.querySelectorAll('.chat-file-link').length).toBe(1);
    expect(el2.querySelectorAll('.chat-file-link').length).toBe(1);
  });
});
