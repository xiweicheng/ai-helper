// 工具预筛选目录：分类分组 + 结构化摘要（用途 / Actions / 关键参数）
import { describe, test, expect, vi, beforeAll } from 'vitest';

vi.mock('../../src/background/config.js', () => ({ getStoredConfig: vi.fn() }));
vi.mock('../../src/background/tool-executor.js', () => ({ fetchWithRetry: vi.fn() }));
vi.mock('../../src/shared/chat-client.js', () => ({
  callChatCompletion: vi.fn(),
  resolveUseStream: vi.fn(),
}));

let buildToolSelectionCatalog;
let buildPreselectPrompt;

beforeAll(async () => {
  ({ buildToolSelectionCatalog, buildPreselectPrompt } = await import('../../src/background/tool-preselector.js'));
});

const tool = (over = {}) => ({
  id: 'demo_tool',
  category: 'page_interaction',
  type: 'function',
  function: {
    name: 'demo_tool',
    description: 'Demo description.',
    parameters: { type: 'object', properties: {}, required: [] },
    ...(over.function || {}),
  },
  ...over,
});

describe('buildToolSelectionCatalog 分类分组', () => {
  test('按固定分类顺序输出分组标题，并保留分类内工具顺序', () => {
    const catalog = buildToolSelectionCatalog([
      tool({ id: 'b', function: { name: 'b_demo', description: 'B' } }),
      { id: 'search', category: 'content_extraction', function: { name: 'search_demo', description: 'Search', parameters: { properties: {} } } },
      tool({ id: 'a', function: { name: 'a_demo', description: 'A' } }),
    ]);
    expect(catalog).toMatch(/## Page Interaction\n- b_demo\n[\s\S]*## Content Extraction/);
    expect(catalog.indexOf('## Page Interaction')).toBeLessThan(catalog.indexOf('## Content Extraction'));
    expect(catalog.indexOf('- b_demo')).toBeLessThan(catalog.indexOf('- a_demo'));
  });

  test('工具对象无 category 时按内置映射/动态前缀回退分类（getTools 输出即无 category）', () => {
    const catalog = buildToolSelectionCatalog([
      { id: 'manage_storage', type: 'function', function: { name: 'manage_storage', description: 'Storage' } },
      { id: 'mcp_srv_tool', type: 'function', function: { name: 'mcp_srv_tool', description: 'MCP' } },
      { id: 'knowledge_doc', type: 'function', function: { name: 'knowledge_doc', description: 'RAG' } },
    ]);
    expect(catalog).toContain('## Storage & Cookies');
    expect(catalog).toContain('## MCP Tools');
    expect(catalog).toContain('## Knowledge Base');
    expect(catalog).not.toContain('## Other');
  });

  test('动态工具分类（MCP / Knowledge / 未知分类）追加在固定分类之后', () => {
    const catalog = buildToolSelectionCatalog([
      { id: 'mcp_x', category: 'mcp', function: { name: 'mcp_x', description: 'MCP tool', parameters: { properties: {} } } },
      { id: 'rag_x', category: 'knowledge', function: { name: 'rag_x', description: 'RAG tool', parameters: { properties: {} } } },
      { id: 'weird', category: 'custom_category', function: { name: 'weird', description: 'Weird tool', parameters: { properties: {} } } },
      tool({ id: 'page', function: { name: 'page_demo', description: 'Page tool' } }),
    ]);
    expect(catalog.indexOf('## Page Interaction')).toBeLessThan(catalog.indexOf('## MCP Tools'));
    expect(catalog.indexOf('## MCP Tools')).toBeLessThan(catalog.indexOf('## Knowledge Base'));
    expect(catalog.indexOf('## Knowledge Base')).toBeLessThan(catalog.indexOf('## Custom Category'));
  });
});

describe('buildToolSelectionCatalog 结构化摘要', () => {
  test('action 工具展示完整 Actions 枚举，而非只截取前 3 个参数名', () => {
    const debugLike = tool({
      id: 'debug_page',
      category: 'debug_dev',
      function: {
        name: 'debug_page',
        description: 'Advanced page debugging via CDP; use only when normal tools are insufficient.',
        parameters: {
          type: 'object',
          required: ['action'],
          properties: {
            action: { type: 'string', enum: ['attach', 'detach', 'evaluate', 'input', 'network', 'console', 'screenshot', 'emulate'], description: 'Debugger action to perform.' },
            tabId: { type: 'integer', description: 'Target tab ID.' },
            expression: { type: 'string', description: 'JS source to run in page context.' },
            networkMode: { type: 'string', enum: ['start', 'collect', 'stop'], description: 'Network capture mode.' },
            consoleMode: { type: 'string', enum: ['start', 'collect', 'stop'], description: 'Console capture mode.' },
            screenshotMode: { type: 'string', enum: ['analyze', 'download', 'both'], description: 'Screenshot mode.' },
            emulateTarget: { type: 'string', enum: ['ua', 'viewport', 'geolocation', 'timezone', 'colorScheme', 'reset'], description: 'Emulation target.' },
          },
        },
      },
    });
    const catalog = buildToolSelectionCatalog([debugLike]);
    expect(catalog).toContain('Actions*: attach | detach | evaluate | input | network | console | screenshot | emulate');
    expect(catalog).toContain('networkMode');
    expect(catalog).toContain('consoleMode');
    expect(catalog).toContain('screenshotMode');
    expect(catalog).toContain('emulateTarget');
    expect(catalog).toContain('expression');
    // 通用定位参数不进入摘要
    expect(catalog).not.toContain('tabId');
    // action 为必填，标明 required 标记
    expect(catalog).toMatch(/Actions\*:/);
  });

  test('非 action 工具展示用途和关键参数（required 带 *，优先能力参数）', () => {
    const searchInPage = tool({
      id: 'search_in_page',
      category: 'content_extraction',
      function: {
        name: 'search_in_page',
        description: 'Search text in the current page. Returns matches with context.',
        parameters: {
          type: 'object',
          required: ['query'],
          properties: {
            tabId: { type: 'integer', description: 'Tab id.' },
            query: { type: 'string', description: 'Search keyword or regex.' },
            mode: { type: 'string', enum: ['literal', 'regex'], description: 'Match mode.' },
            caseSensitive: { type: 'boolean', description: 'Case sensitive.' },
            contextLength: { type: 'integer', description: 'Context characters.' },
            maxResults: { type: 'integer', description: 'Max results.' },
            highlight: { type: 'boolean', description: 'Highlight matches.' },
          },
        },
      },
    });
    const catalog = buildToolSelectionCatalog([searchInPage]);
    expect(catalog).toContain('Use: Search text in the current page. Returns matches with context.');
    expect(catalog).toContain('query*');
    expect(catalog).toContain('mode (literal/regex; Match mode.)');
    expect(catalog).not.toContain('tabId');
    expect(catalog).not.toContain('Actions');
  });

  test('manage_cookies 展示全部 action 和关键参数，header 缺失时安全降级', () => {
    const cookies = tool({
      id: 'manage_cookies',
      category: 'storage_management',
      function: {
        name: 'manage_cookies',
        description: 'Get/set/remove/clear/list browser cookies',
        parameters: {
          type: 'object',
          required: ['action'],
          properties: {
            action: { type: 'string', enum: ['get', 'set', 'remove', 'clear', 'list'], description: 'get: read; set: write; remove: delete; clear: all; list: list all' },
            name: { type: 'string' },
            value: { type: 'string', description: 'Required for set' },
            domain: { type: 'string', description: 'Target domain' },
            path: { type: 'string' },
          },
        },
      },
    });
    const weird = { id: 'weird', category: 'misc', function: { name: 'weird' } };
    const catalog = buildToolSelectionCatalog([cookies, weird]);
    expect(catalog).toContain('Actions*: get | set | remove | clear | list — get: read; set: write; remove: delete; clear: all; list: list all');
    expect(catalog).toContain('name');
    expect(catalog).toContain('value (Required for set)');
    expect(catalog).toContain('domain (Target domain)');
    expect(catalog).toContain('- weird');
    expect(catalog).toContain('## Misc');
  });

  test('长描述按首句/长度压缩，控制预筛选提示词体积', () => {
    const longDesc = 'First sentence explains the purpose clearly and stays concise. ' + 'Extra detail '.repeat(120);
    const catalog = buildToolSelectionCatalog([tool({ function: { name: 'long_tool', description: longDesc } })]);
    expect(catalog).toContain('Use: First sentence explains the purpose clearly and stays concise.');
    expect(catalog.length).toBeLessThan(500);
    expect(catalog).not.toContain('Extra detail Extra detail Extra detail Extra detail');
  });

  test('buildPreselectPrompt 使用分组目录并保留原有输出协议', () => {
    const prompt = buildPreselectPrompt([tool({ function: { name: 'demo_tool', description: 'Demo description.' } })]);
    expect(prompt).toContain('Available tools (grouped by category; * marks a required action or parameter):');
    expect(prompt).toContain('## Page Interaction');
    expect(prompt).toContain('- demo_tool');
    expect(prompt).toContain('{"type": "tools", "data": ["tool_name_1", "tool_name_2"]}');
  });
});
