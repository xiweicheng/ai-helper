// @vitest-environment jsdom
// @ 选择器搜索合并列表（renderMergedAtList）默认选中全局第一项（对齐 / 弹窗行为）：
// 1) 无论命中的首类为助手/网页/知识库/代理，首项都带 selected class 且 state 索引为 0（可直接回车）
// 2) 多类命中时仅全局第一项选中，不会每类各选一个
// 3) 过滤词变更后重新渲染，选中回到新的第一项
// 4) 无命中时显示空态且索引重置为 -1
import { describe, test, expect, beforeAll, beforeEach } from 'vitest';

const noop = () => {};

// 可变数据源：各用例按需覆盖（customAgents / pairedAgents / knowledgeCollections / tabs）
const storeData = {};
let tabsData = [];

globalThis.chrome = {
  storage: {
    local: {
      get: (keys, cb) => {
        const result = {};
        const list = Array.isArray(keys) ? keys : (keys ? [keys] : []);
        list.forEach((k) => {
          if (k in storeData) result[k] = storeData[k];
        });
        if (typeof cb === 'function') cb(result);
        return Promise.resolve(result);
      },
      set: noop,
      remove: noop,
    },
    onChanged: { addListener: noop },
    session: { set: () => Promise.resolve(), get: () => Promise.resolve({}), remove: () => Promise.resolve() },
  },
  runtime: {
    lastError: null,
    getManifest: () => ({ content_scripts: [{ js: [] }] }),
    getURL: (p) => p,
    sendMessage: (msg, cb) => {
      // renderMergedAtList 经 background 转发 RAG_LIST_COLLECTIONS
      if (msg && msg.type === 'RAG_LIST_COLLECTIONS' && typeof cb === 'function') {
        cb({ success: true, collections: storeData.knowledgeCollections || [] });
        return Promise.resolve({});
      }
      if (typeof cb === 'function') cb({});
      return Promise.resolve({});
    },
    connect: () => ({ onMessage: { addListener: noop }, postMessage: noop, disconnect: noop }),
    onMessage: { addListener: noop, removeListener: noop },
    getContexts: noop,
  },
  tabs: {
    query: (q, cb) => {
      if (typeof cb === 'function') {
        cb(tabsData);
        return undefined;
      }
      return Promise.resolve(tabsData);
    },
    get: noop, sendMessage: noop, create: noop, update: noop,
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

// 代理在线探测（pingAgent）在 jsdom 中无真实网络：统一拒绝，避免真实请求
globalThis.fetch = () => Promise.reject(new Error('no-network-in-test'));

let selector;
let state;

beforeAll(async () => {
  selector = await import('../../src/side_panel/agent-at-selector.js');
  state = (await import('../../src/side_panel/state.js')).default;
});

beforeEach(async () => {
  storeData.ragEnabled = true;
  storeData.customAgents = [{ id: 'ag-writer', name: '写作助手', description: '文案写作' }];
  storeData.knowledgeCollections = [{ id: 'kb-1', name: '知识库一', documentCount: 1, chunkCount: 2 }];
  storeData.pairedAgents = [{ id: 'px-1', name: '本地代理一', url: 'http://127.0.0.1:8001' }];
  tabsData = [{ id: 1, title: '示例页面', url: 'https://example.com/', active: true }];

  document.body.innerHTML = `
    <textarea id="userInput"></textarea>
    <div id="agentAtSelector" style="display: none;">
      <div class="prompt-dropdown" id="agentAtDropdown">
        <div id="agentAtList"></div>
        <div id="agentPageList" style="display: none;"></div>
        <div id="agentProxyList" style="display: none;"></div>
        <div id="agentKnowledgeList" style="display: none;"></div>
      </div>
    </div>
  `;
  state.knowledgeRefs = [];

  // 刷新模块级知识库缓存到本用例数据（renderMergedAtList 内部走缓存）
  await selector.fetchKnowledgeCollections(true);
});

const mergedItems = () => [...document.querySelectorAll('#agentAtList .prompt-item')];
const selectedItems = () => [...document.querySelectorAll('#agentAtList .prompt-item.selected')];

describe('@ 搜索合并列表：默认选中全局第一项', () => {
  test('命中助手为首类：助手项默认选中，索引为 0', async () => {
    await selector.showAgentAtSelector('写作');
    const items = mergedItems();
    expect(items).toHaveLength(1);
    expect(items[0].dataset.type).toBe('agent');
    expect(items[0].classList.contains('selected')).toBe(true);
    expect(state.selectedAgentAtIndex).toBe(0);
  });

  test('命中网页为首类：网页项默认选中（此前无 selected 的回归点）', async () => {
    await selector.showAgentAtSelector('示例页面');
    const items = mergedItems();
    expect(items).toHaveLength(1);
    expect(items[0].dataset.type).toBe('page');
    expect(items[0].classList.contains('selected')).toBe(true);
    expect(state.selectedAgentAtIndex).toBe(0);
  });

  test('命中知识库为首类：知识库项默认选中（此前无 selected 的回归点）', async () => {
    await selector.showAgentAtSelector('知识库');
    const items = mergedItems();
    expect(items).toHaveLength(1);
    expect(items[0].dataset.type).toBe('knowledge');
    expect(items[0].classList.contains('selected')).toBe(true);
    expect(state.selectedAgentAtIndex).toBe(0);
  });

  test('命中代理为首类：代理项默认选中', async () => {
    // 代理 Tab 需要至少 2 个可切换代理才展示（单代理无切换意义会隐藏）
    storeData.pairedAgents = [
      { id: 'px-1', name: '本地代理一', url: 'http://127.0.0.1:8001' },
      { id: 'px-2', name: '远端代理二', url: 'http://127.0.0.1:8002' },
    ];
    await selector.showAgentAtSelector('本地代理');
    const items = mergedItems();
    expect(items).toHaveLength(1);
    expect(items[0].dataset.type).toBe('proxy');
    expect(items[0].classList.contains('selected')).toBe(true);
    expect(state.selectedAgentAtIndex).toBe(0);
  });

  test('仅 1 个代理（无切换项）时不出现在聚合搜索结果中', async () => {
    // beforeEach 中只有 1 个配对代理
    storeData.pairedAgents = [{ id: 'px-1', name: '本地代理一', url: 'http://127.0.0.1:8001' }];
    await selector.showAgentAtSelector('本地代理');
    expect(mergedItems()).toHaveLength(0);
    expect(state.selectedAgentAtIndex).toBe(-1);
  });

  test('多类命中：仅全局第一项选中，不会每类各选一个', async () => {
    storeData.customAgents = [{ id: 'ag-a', name: '共词助手', description: '' }];
    tabsData = [{ id: 1, title: '共词页面', url: 'https://a.example/', active: true }];

    await selector.showAgentAtSelector('共词');
    const items = mergedItems();
    expect(items).toHaveLength(2);
    expect(items[0].dataset.type).toBe('agent');
    expect(items[1].dataset.type).toBe('page');

    const selected = selectedItems();
    expect(selected).toHaveLength(1);
    expect(selected[0]).toBe(items[0]);
    expect(state.selectedAgentAtIndex).toBe(0);
  });

  test('过滤词从命中助手切到命中网页：选中回到新的第一项', async () => {
    storeData.customAgents = [{ id: 'ag-a', name: '共词助手', description: '' }];
    tabsData = [{ id: 1, title: '共词页面', url: 'https://a.example/', active: true }];

    await selector.showAgentAtSelector('共词');
    expect(mergedItems()).toHaveLength(2);

    await selector.showAgentAtSelector('页面');
    const items = mergedItems();
    expect(items).toHaveLength(1);
    expect(items[0].dataset.type).toBe('page');
    expect(items[0].classList.contains('selected')).toBe(true);
    expect(state.selectedAgentAtIndex).toBe(0);
  });

  test('无命中：显示空态且索引重置为 -1', async () => {
    await selector.showAgentAtSelector('zzz-不存在');
    expect(document.querySelector('#agentAtList .prompt-empty')).toBeTruthy();
    expect(state.selectedAgentAtIndex).toBe(-1);
  });
});

describe('getAtFilterText：只取 @ 到光标之间、不含空白的过滤词', () => {
  test('正常过滤：@ag → ag', () => {
    expect(selector.getAtFilterText('@ag', 3)).toBe('ag');
  });

  test('@ 后紧跟换行 + 下方文字 → 空（换行结束匹配，下方内容不参与搜索）', () => {
    // 复现：上面行输入 @ 并换行，下面行有内容；切 Tab 不应把「换行 + 下方文字」当搜索词
    expect(selector.getAtFilterText('@\nfdfddfg', '@\nfdfddfg'.length)).toBe('');
  });

  test('@ 后输入空格 → 空（空格结束匹配）', () => {
    expect(selector.getAtFilterText('@ag ', 4)).toBe('');
  });

  test('光标紧跟 @ 之后 → 空过滤词（展示 Tab 列表而非搜索）', () => {
    expect(selector.getAtFilterText('@', 1)).toBe('');
  });

  test('中间行触发：上方下方内容都不参与，只取触发符到光标之间', () => {
    const value = '前缀\n@kb\n下面还有';
    const caret = value.indexOf('\n下面'); // 光标停在 @kb 之后、换行之前
    expect(selector.getAtFilterText(value, caret)).toBe('kb');
  });

  test('@ 不在词首（如邮箱 a@b）→ 不触发，空过滤词', () => {
    expect(selector.getAtFilterText('a@b', 3)).toBe('');
  });

  test('无 @ → 空过滤词', () => {
    expect(selector.getAtFilterText('普通文本', 4)).toBe('');
  });

  test('caret 非法时回退到文末：@ag → ag', () => {
    expect(selector.getAtFilterText('@ag', undefined)).toBe('ag');
    expect(selector.getAtFilterText('@ag', 999)).toBe('ag');
  });
});

describe('@ 模型列表：列出全部已配置厂商并支持跨厂商临时指定', () => {
  const seedProfiles = () => {
    storeData.modelProfiles = [
      {
        id: 'p-ds', name: 'DeepSeek', apiBase: 'https://api.deepseek.com', apiKey: 'k1',
        modelName: 'deepseek-v4-pro', models: [{ name: 'deepseek-v4-pro', contextWindow: 0 }],
      },
      {
        id: 'p-or', name: 'OpenRouter', apiBase: 'https://openrouter.ai/api', apiKey: 'k2',
        modelName: 'claude-sonnet', models: [{ name: 'claude-sonnet', contextWindow: 0 }, { name: 'gpt-4o', contextWindow: 0 }],
      },
    ];
    storeData.activeProfileId = 'p-ds';
    storeData.customModels = [{ name: 'deepseek-v4-pro', contextWindow: 0 }];
    state.currentModel = 'deepseek-v4-pro';
  };

  test('getAvailableModels 汇总所有厂商的模型并携带厂商信息', async () => {
    seedProfiles();
    const models = await selector.getAvailableModels();
    expect(models.map(m => `${m.providerName}/${m.name}`)).toEqual([
      'DeepSeek/deepseek-v4-pro',
      'OpenRouter/claude-sonnet',
      'OpenRouter/gpt-4o',
    ]);
    expect(models.find(m => m.name === 'deepseek-v4-pro').isActiveProfile).toBe(true);
    expect(models.find(m => m.name === 'claude-sonnet').profileId).toBe('p-or');
  });

  test('聚合搜索可按厂商名命中模型，选中后临时指定携带厂商信息', async () => {
    seedProfiles();
    state.turnOverrides = null;
    await selector.showAgentAtSelector('OpenRouter');
    const item = mergedItems().find(i => i.dataset.type === 'model');
    expect(item).toBeTruthy();
    expect(item.dataset.profileId).toBe('p-or');
    expect(item.dataset.modelName).toBe('claude-sonnet');
    item.click();
    expect(state.turnOverrides).toEqual({
      agent: null,
      model: { name: 'claude-sonnet', profileId: 'p-or', providerName: 'OpenRouter' },
    });
    state.turnOverrides = null;
    delete storeData.modelProfiles;
    delete storeData.activeProfileId;
  });
});
