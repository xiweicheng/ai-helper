// gettools-websearch-gate.unit.test.js - WebSearch 总开关 + 配置完整度 + 工具勾选三重门控
import { describe, it, expect, beforeEach, vi } from 'vitest';

const noop = () => {};

let store = {};
let setCalls = [];

globalThis.chrome = {
  storage: {
    local: {
      get: (keys, cb) => {
        const out = {};
        // 模拟 Chrome storage 的序列化隔离：返回深拷贝，原地修改 result 不会写回存储
        for (const k of [].concat(keys)) if (k in store) out[k] = structuredClone(store[k]);
        if (typeof cb === 'function') { cb(out); return; }
        return Promise.resolve(out);
      },
      set: (obj, cb) => {
        setCalls.push(structuredClone(obj));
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
const { BUILTIN_TOOLS } = await import('../../src/background/constants.js');

const ids = () => getTools().then(tools => tools.map(t => t.function.name));
const allToolIds = () => BUILTIN_TOOLS.map(t => t.id);

beforeEach(() => {
  setCalls = [];
  store = {
    enableImageInput: false,
    pairedAgents: [],
    mcpEnabled: false,
    skillsEnabled: false,
  };
});

describe('web_search 三重门控（总开关 + 供应商配置 + 工具勾选）', () => {
  it('未配置时不下发', async () => {
    expect(await ids()).not.toContain('web_search');
  });

  it('总开关开启 + 配置完整 + 工具勾选时下发', async () => {
    store.enabledTools = allToolIds();
    store.webSearchConfig = { enabled: true, provider: 'tavily', apiKey: 'test-key' };
    expect(await ids()).toContain('web_search');
  });

  it('总开关关闭时，即使已配置且勾选也不下发', async () => {
    store.enabledTools = allToolIds();
    store.webSearchConfig = { enabled: false, provider: 'tavily', apiKey: 'test-key' };
    expect(await ids()).not.toContain('web_search');
  });

  it('总开关开启且已配置，但工具配置未勾选时不下发（尊重勾选）', async () => {
    store.enabledTools = allToolIds().filter(id => id !== 'web_search');
    store.webSearchConfig = { enabled: true, provider: 'tavily', apiKey: 'test-key' };
    expect(await ids()).not.toContain('web_search');
    // 门控不应偷偷改写用户的启用列表
    expect(setCalls).toEqual([]);
    expect(store.enabledTools).not.toContain('web_search');
  });

  it('无历史启用列表时默认不包含 web_search（需用户在工具配置中显式勾选）', async () => {
    store.webSearchConfig = { enabled: true, provider: 'tavily', apiKey: 'test-key' };
    expect(await ids()).not.toContain('web_search');
  });

  it('总开关开启但供应商缺少 Key 时不下发', async () => {
    store.enabledTools = allToolIds();
    store.webSearchConfig = { enabled: true, provider: 'tavily', apiKey: '' };
    expect(await ids()).not.toContain('web_search');
  });

  it('总开关开启但未选择供应商时不下发', async () => {
    store.enabledTools = allToolIds();
    store.webSearchConfig = { enabled: true, provider: '' };
    expect(await ids()).not.toContain('web_search');
  });

  it('SearXNG 仅需 endpoint，配合总开关与勾选后下发', async () => {
    store.enabledTools = allToolIds();
    store.webSearchConfig = { enabled: true, provider: 'searxng', endpoint: 'http://localhost:8080' };
    expect(await ids()).toContain('web_search');
  });

  it('自定义供应商需 endpoint 才下发', async () => {
    store.enabledTools = allToolIds();
    store.webSearchConfig = { enabled: true, provider: 'custom', endpoint: '' };
    expect(await ids()).not.toContain('web_search');
    store.webSearchConfig = { enabled: true, provider: 'custom', endpoint: 'https://api.example.com/search' };
    expect(await ids()).toContain('web_search');
  });

  it('旧配置缺少 enabled 字段时：已选供应商视为开启（兼容迁移）', async () => {
    store.enabledTools = allToolIds();
    store.webSearchConfig = { provider: 'bocha', apiKey: 'k' };
    expect(await ids()).toContain('web_search');
  });

  it('门控只影响 web_search：默认配置仍包含其他内置工具', async () => {
    const list = await ids();
    expect(list).toContain('fetch_url');
    expect(list).toContain('page_content');
    expect(await ids()).not.toContain('web_search');
  });
});
