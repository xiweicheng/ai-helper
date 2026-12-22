// gettools-agent-scope.unit.test.js - 助手作用域下的工具基线 + 子助手连通性放行
//
// 背景（现场故障）：子助手派发后报「没有工具」，但助手编辑器里明明勾选了工具。
// 两条成因都在 getTools：
// ① 旧的全局 enabledTools 是 default 助手的历史基线，却被当成所有助手的基线取交集 ——
//    别的助手的关闭项会把本助手已勾选的工具整组清零；
// ② 子助手派发时重新做一次 5s 连通性探测，长任务把代理压满时一超时就把 agent_* 整组摘掉，
//    而父任务此刻正在用同一批工具。
import { describe, it, expect, beforeEach, vi } from 'vitest';

const noop = () => {};

let store = {};

globalThis.chrome = {
  storage: {
    local: {
      get: (keys, cb) => {
        const out = {};
        for (const k of [].concat(keys)) if (k in store) out[k] = structuredClone(store[k]);
        if (typeof cb === 'function') { cb(out); return; }
        return Promise.resolve(out);
      },
      set: (obj, cb) => {
        for (const [k, v] of Object.entries(obj)) store[k] = structuredClone(v);
        if (typeof cb === 'function') cb();
        return Promise.resolve();
      },
    },
    onChanged: { addListener: noop },
    session: { set: () => Promise.resolve(), get: () => Promise.resolve({}), remove: () => Promise.resolve() },
  },
  runtime: {
    lastError: null,
    getManifest: () => ({ content_scripts: [{ js: [] }] }),
    getURL: (p) => p,
    sendMessage: (msg, cb) => { if (typeof cb === 'function') cb({}); return Promise.resolve({}); },
    connect: () => ({ onMessage: { addListener: noop }, postMessage: noop, disconnect: noop }),
    onMessage: { addListener: noop },
  },
  tabs: {
    query: noop, get: noop, sendMessage: noop, create: noop, update: noop,
    remove: noop, reload: noop, captureVisibleTab: noop, onUpdated: { addListener: noop },
  },
  scripting: { executeScript: noop },
  notifications: { create: noop },
};

vi.mock('../../src/background/local-agent-client.js', () => ({
  execCommand: vi.fn(),
  execCommandWait: vi.fn(),
  createExecWebSocket: vi.fn(),
  stopCommand: vi.fn(),
  isAgentPaired: vi.fn(() => Promise.resolve(false)),
  getActiveAgent: vi.fn(async () => null),
  setAgentReachable: vi.fn(),
  checkAgentHealth: vi.fn(async () => false),
  writeFile: vi.fn(),
  downloadFile: vi.fn(),
}));

vi.mock('../../src/background/config.js', () => ({
  getStoredConfig: vi.fn(),
  getChatConfig: vi.fn(() => Promise.resolve({ customModelMap: {} })),
}));

vi.mock('../../src/background/stream-controller.js', () => ({
  sendAgentStream: vi.fn(),
  sendAgentStreamDone: vi.fn(),
}));

const { getTools } = await import('../../src/background/tool-executor.js');

const names = (tools) => tools.map(t => t.function?.name || t.id);

beforeEach(() => {
  store = {
    enableImageInput: false,
    pairedAgents: [],
    mcpEnabled: false,
    skillsEnabled: false,
  };
});

describe('助手作用域下的工具基线', () => {
  it('子助手没有自己的工具键时，不被别的助手残留的全局 enabledTools=[] 清零', async () => {
    // 现场：旧版本残留的全局配置是空数组（另一个助手的历史选择）
    store.enabledTools = [];
    const tools = await getTools(['page_content'], 'research-agent', null, null, null);
    expect(names(tools)).toContain('page_content');
  });

  it('子助手自己的工具键优先于任何基线', async () => {
    store.enabledTools = ['page_content', 'extract_data'];
    store['agentEnabledTools_research-agent'] = ['extract_data'];
    const tools = await getTools(['page_content', 'extract_data'], 'research-agent', null, null, null);
    expect(names(tools)).toEqual(['extract_data']);
  });

  it('default 作用域仍尊重旧全局 enabledTools（显式全部禁用不得被改回全启用）', async () => {
    store.enabledTools = [];
    const tools = await getTools(['page_content'], 'default', null, null, null);
    expect(names(tools)).not.toContain('page_content');
  });

  it('未指定 agent 时沿用旧全局 enabledTools', async () => {
    store.enabledTools = ['page_content'];
    const tools = await getTools(null, null, null, null, null);
    expect(names(tools)).toContain('page_content');
    expect(names(tools)).not.toContain('extract_data');
  });
});

describe('子助手派发跳过连通性探测', () => {
  it('代理不可达时，默认仍会摘掉 agent_* 工具', async () => {
    store.enabledTools = ['agent_file'];
    const tools = await getTools(['agent_file'], 'research-agent', null, null, null);
    expect(names(tools)).not.toContain('agent_file');
  });

  it('assumeAgentConnected=true 时保留 agent_* 工具（父任务正在用同一批工具）', async () => {
    store.enabledTools = ['agent_file'];
    const tools = await getTools(['agent_file'], 'research-agent', null, null, null, { assumeAgentConnected: true });
    expect(names(tools)).toContain('agent_file');
  });
});
