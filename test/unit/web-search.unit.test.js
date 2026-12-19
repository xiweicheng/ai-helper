// web_search 工具单元测试：配置归一化 / schema / 供应商适配 / 错误处理 / 安全边界
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../src/background/config.js', () => ({
  getStoredConfig: vi.fn(),
}));

const { executeWebSearch, clearWebSearchCache } = await import('../../src/background/tool-web-search.js');
const { getStoredConfig } = await import('../../src/background/config.js');
const { normalizeWebSearchConfig, isWebSearchConfigured, isWebSearchEnabled, isWebSearchAvailable, WEB_SEARCH_PROVIDERS } = await import('../../src/shared/web-search-config.js');
const { RAW_TOOLS } = await import('../../src/background/constants.js');
const { UNTRUSTED_CONTENT_TOOLS, KNOWN_SAFE_TOOLS } = await import('../../src/shared/untrusted-content.js');

let fetchMock;

function mockSearchConfig(cfg, reactConfig = {}) {
  getStoredConfig.mockResolvedValue({
    webSearchConfig: normalizeWebSearchConfig(cfg),
    reactConfig: { networkAccessEnabled: false, allowedNetworkHosts: [], ...reactConfig },
  });
}

function jsonResponse(body, status = 200) {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
  };
}

beforeEach(() => {
  clearWebSearchCache();
  getStoredConfig.mockReset();
  fetchMock = vi.fn();
  globalThis.fetch = fetchMock;
});

describe('web_search schema 与分类', () => {
  const tool = RAW_TOOLS.find(t => t.id === 'web_search');

  it('工具定义存在、只读可并行、无需确认', () => {
    expect(tool).toBeTruthy();
    expect(tool.category).toBe('network_request');
    expect(tool.execution).toBe('background');
    expect(tool.parallelizable).toBe(true);
    expect(tool.requiresConfirmation).toBe(false);
    expect(tool.function.parameters.required).toEqual(['query']);
    const props = tool.function.parameters.properties;
    expect(props.maxResults.minimum).toBe(1);
    expect(props.maxResults.maximum).toBe(10);
    expect(props.recency.enum).toEqual(['any', 'day', 'week', 'month', 'year']);
    expect(props.query.description).toBeTruthy();
    expect(props.site.description).toBeTruthy();
  });

  it('归类为不可信外部内容（不进入安全白名单）', () => {
    expect(UNTRUSTED_CONTENT_TOOLS.has('web_search')).toBe(true);
    expect(KNOWN_SAFE_TOOLS.has('web_search')).toBe(false);
  });
});

describe('WebSearch 配置归一化与可用性判定', () => {
  it('提供国内/国外/自建/自定义供应商', () => {
    const ids = WEB_SEARCH_PROVIDERS.map(p => p.id);
    expect(ids).toEqual(expect.arrayContaining(['tavily', 'brave', 'serper', 'serpapi', 'bocha', 'zhipu', 'deepseek', 'searxng', 'custom']));
  });

  it('normalizeWebSearchConfig 填充默认值并剔除非法 provider', () => {
    const cfg = normalizeWebSearchConfig({ provider: 'tavily', apiKey: 'k' });
    expect(cfg.provider).toBe('tavily');
    expect(cfg.method).toBe('GET');
    expect(cfg.authHeader).toBe('Authorization');
    expect(cfg.authPrefix).toBe('Bearer');

    expect(normalizeWebSearchConfig({ provider: 'unknown' }).provider).toBe('');
    expect(normalizeWebSearchConfig({ provider: 'custom', method: 'POST', authPrefix: '' }).authPrefix).toBe('');
  });

  it('normalize 保留已知供应商的 providerKeys 并过滤未知项', () => {
    const cfg = normalizeWebSearchConfig({
      provider: 'tavily',
      apiKey: 'active',
      providerKeys: { tavily: 'enc-a', brave: 'enc-b', unknown: 'x', custom: '' },
    });
    expect(cfg.providerKeys).toEqual({ tavily: 'enc-a', brave: 'enc-b' });
  });

  it('isWebSearchEnabled 处理总开关与旧配置兼容', () => {
    expect(isWebSearchEnabled({})).toBe(false);
    expect(isWebSearchEnabled({ enabled: false, provider: 'tavily', apiKey: 'k' })).toBe(false);
    expect(isWebSearchEnabled({ enabled: true, provider: '' })).toBe(true);
    // 旧配置无 enabled 字段：有供应商视为开启
    expect(isWebSearchEnabled({ provider: 'tavily', apiKey: 'k' })).toBe(true);
    expect(isWebSearchEnabled({ provider: '' })).toBe(false);
  });

  it('isWebSearchAvailable 要求总开关开启且供应商配置完整（显示门控同口径）', () => {
    expect(isWebSearchAvailable({})).toBe(false);
    expect(isWebSearchAvailable({ enabled: true })).toBe(false);
    expect(isWebSearchAvailable({ enabled: true, provider: 'tavily' })).toBe(false);
    expect(isWebSearchAvailable({ enabled: true, provider: 'tavily', apiKey: '' })).toBe(false);
    expect(isWebSearchAvailable({ enabled: false, provider: 'tavily', apiKey: 'k' })).toBe(false);
    expect(isWebSearchAvailable({ enabled: true, provider: 'tavily', apiKey: 'k' })).toBe(true);
    expect(isWebSearchAvailable({ enabled: true, provider: 'searxng', endpoint: 'http://localhost:8080' })).toBe(true);
    expect(isWebSearchAvailable({ enabled: true, provider: 'custom', endpoint: '' })).toBe(false);
  });

  it('isWebSearchConfigured 按供应商所需字段判定', () => {
    expect(isWebSearchConfigured({})).toBe(false);
    expect(isWebSearchConfigured({ provider: 'tavily' })).toBe(false);
    expect(isWebSearchConfigured({ provider: 'tavily', apiKey: 'k' })).toBe(true);
    expect(isWebSearchConfigured({ provider: 'bocha', apiKey: 'k' })).toBe(true);
    expect(isWebSearchConfigured({ provider: 'searxng' })).toBe(false);
    expect(isWebSearchConfigured({ provider: 'searxng', endpoint: 'http://localhost:8080' })).toBe(true);
    expect(isWebSearchConfigured({ provider: 'custom' })).toBe(false);
    expect(isWebSearchConfigured({ provider: 'custom', endpoint: 'https://api.example.com/search' })).toBe(true);
  });
});

describe('web_search 前置校验', () => {
  it('缺少 query 返回失败', async () => {
    const res = await executeWebSearch({ query: '   ' }, 'tc-1');
    expect(res.success).toBe(false);
    expect(res.content).toContain('query');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('总开关关闭时返回禁用提示且不发起请求', async () => {
    mockSearchConfig({ enabled: false, provider: 'tavily', apiKey: 'k' });
    const res = await executeWebSearch({ query: 'test' }, 'tc-1');
    expect(res.success).toBe(false);
    expect(res.content).toContain('关闭');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('未配置供应商返回引导配置提示', async () => {
    mockSearchConfig({ enabled: true });
    const res = await executeWebSearch({ query: 'test' }, 'tc-1');
    expect(res.success).toBe(false);
    expect(res.content).toContain('尚未配置');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('需要 Key 的供应商缺少 Key 返回失败', async () => {
    mockSearchConfig({ provider: 'tavily' });
    const res = await executeWebSearch({ query: 'test' }, 'tc-1');
    expect(res.success).toBe(false);
    expect(res.content).toContain('API Key');
  });

  it('自定义/SearXNG 缺少地址返回失败', async () => {
    mockSearchConfig({ provider: 'searxng' });
    const res = await executeWebSearch({ query: 'test' }, 'tc-1');
    expect(res.success).toBe(false);
    expect(res.content).toContain('地址');
  });

  it('自定义地址格式非法或被协议限制时失败，且错误信息不回显可能含密钥的地址', async () => {
    mockSearchConfig({ provider: 'custom', endpoint: 'not a url?token=ENDPOINT-SECRET' });
    const bad = await executeWebSearch({ query: 'test' }, 'tc-1');
    expect(bad.success).toBe(false);
    expect(bad.content).toContain('格式无效');
    expect(bad.content).not.toContain('ENDPOINT-SECRET');

    mockSearchConfig({ provider: 'custom', endpoint: 'ftp://example.com/search' });
    const scheme = await executeWebSearch({ query: 'test' }, 'tc-1');
    expect(scheme.success).toBe(false);
    expect(scheme.content).toContain('协议');

    mockSearchConfig({ provider: 'custom', endpoint: 'localhost:8080/search' });
    const noScheme = await executeWebSearch({ query: 'test' }, 'tc-1');
    expect(noScheme.success).toBe(false);
    expect(noScheme.content).toContain('格式无效');
  });
});

describe('内置供应商适配', () => {
  it('tavily：POST + Bearer + max_results/time_range + 结果归一化/去重/过滤/截断 + 缓存', async () => {
    mockSearchConfig({ provider: 'tavily', apiKey: 'tv-key' });
    fetchMock.mockResolvedValue(jsonResponse({
      results: [
        { title: 'A', url: 'https://example.com/a', content: 'snippet A' },
        { title: 'Dup', url: 'https://example.com/a', content: 'dup' },
        { title: 'Private', url: 'http://127.0.0.1/x', content: 'nope' },
        { title: 'Bad', url: 'ftp://example.com/x', content: 'nope' },
        { title: 'Long', url: 'https://example.com/long', content: 'x'.repeat(1000) },
      ],
    }));

    const res = await executeWebSearch({
      query: 'hello',
      maxResults: 99,
      recency: 'week',
      site: 'docs.python.org',
    }, 'tc-1');

    expect(res.success).toBe(true);
    expect(res.provider).toBe('tavily');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.tavily.com/search');
    expect(options.method).toBe('POST');
    expect(options.headers.Authorization).toBe('Bearer tv-key');
    const body = JSON.parse(options.body);
    expect(body.query).toBe('hello site:docs.python.org');
    expect(body.max_results).toBe(10); // 99 被钳制到上限 10
    expect(body.time_range).toBe('week');

    expect(res.results).toHaveLength(2);
    expect(res.results[0]).toEqual({ title: 'A', url: 'https://example.com/a', snippet: 'snippet A' });
    expect(res.results[1].snippet.length).toBeLessThanOrEqual(301);
    expect(res.results[1].snippet).toContain('…');
    expect(res.content).toContain('https://example.com/a');
    expect(res.content).not.toContain('127.0.0.1');
    expect(res.content).not.toContain('ftp://');

    // 相同参数命中内存缓存
    const cached = await executeWebSearch({
      query: 'hello',
      maxResults: 99,
      recency: 'week',
      site: 'docs.python.org',
    }, 'tc-2');
    expect(cached.success).toBe(true);
    expect(cached.results).toEqual(res.results);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 更换 API Key 后不应复用到前一个 Key 的缓存
    mockSearchConfig({ provider: 'tavily', apiKey: 'tv-key-2' });
    fetchMock.mockResolvedValue(jsonResponse({ results: [] }));
    await executeWebSearch({
      query: 'hello',
      maxResults: 99,
      recency: 'week',
      site: 'docs.python.org',
    }, 'tc-3');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('brave：GET 查询参数 + X-Subscription-Token + freshness 映射', async () => {
    mockSearchConfig({ provider: 'brave', apiKey: 'br-key' });
    fetchMock.mockResolvedValue(jsonResponse({
      web: { results: [{ title: 'B', url: 'https://example.com/b', description: 'desc B' }] },
    }));

    const res = await executeWebSearch({ query: 'brave query', maxResults: 3, recency: 'day' }, 'tc-1');
    expect(res.success).toBe(true);
    const [url, options] = fetchMock.mock.calls[0];
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe('https://api.search.brave.com/res/v1/web/search');
    expect(u.searchParams.get('q')).toBe('brave query');
    expect(u.searchParams.get('count')).toBe('3');
    expect(u.searchParams.get('freshness')).toBe('pd');
    expect(options.headers['X-Subscription-Token']).toBe('br-key');
    expect(res.results[0]).toEqual({ title: 'B', url: 'https://example.com/b', snippet: 'desc B' });
  });

  it('serper：POST + X-API-KEY + tbs 映射', async () => {
    mockSearchConfig({ provider: 'serper', apiKey: 'sp-key' });
    fetchMock.mockResolvedValue(jsonResponse({
      organic: [{ title: 'S', link: 'https://example.com/s', snippet: 'snip S' }],
    }));

    const res = await executeWebSearch({ query: 'serper', maxResults: 2, recency: 'month' }, 'tc-1');
    expect(res.success).toBe(true);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://google.serper.dev/search');
    expect(options.headers['X-API-KEY']).toBe('sp-key');
    const body = JSON.parse(options.body);
    expect(body).toEqual({ q: 'serper', num: 2, tbs: 'qdr:m' });
    expect(res.results[0]).toEqual({ title: 'S', url: 'https://example.com/s', snippet: 'snip S' });
  });

  it('serpapi：GET 带 api_key 与 tbs，解析 organic_results', async () => {
    mockSearchConfig({ provider: 'serpapi', apiKey: 'sa-key' });
    fetchMock.mockResolvedValue(jsonResponse({
      organic_results: [{ title: 'P', link: 'https://example.com/p', snippet: 'snip P' }],
    }));

    const res = await executeWebSearch({ query: 'serpapi', maxResults: 4, recency: 'year' }, 'tc-1');
    expect(res.success).toBe(true);
    const [url] = fetchMock.mock.calls[0];
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe('https://serpapi.com/search.json');
    expect(u.searchParams.get('engine')).toBe('google');
    expect(u.searchParams.get('q')).toBe('serpapi');
    expect(u.searchParams.get('num')).toBe('4');
    expect(u.searchParams.get('api_key')).toBe('sa-key');
    expect(u.searchParams.get('tbs')).toBe('qdr:y');
    expect(res.results[0].url).toBe('https://example.com/p');
  });

  it('bocha（国内）：POST Bearer + freshness + data.webPages.value 解析，summary 兜底', async () => {
    mockSearchConfig({ provider: 'bocha', apiKey: 'bc-key' });
    fetchMock.mockResolvedValue(jsonResponse({
      code: 200,
      data: {
        webPages: {
          value: [
            { name: '博查结果', url: 'https://example.com/bocha', summary: '摘要内容' },
            { name: '无摘要', url: 'https://example.com/bocha2', snippet: '' },
          ],
        },
      },
    }));

    const res = await executeWebSearch({ query: '博查', maxResults: 2, recency: 'day' }, 'tc-1');
    expect(res.success).toBe(true);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.bochaai.com/v1/web-search');
    expect(options.headers.Authorization).toBe('Bearer bc-key');
    const body = JSON.parse(options.body);
    expect(body).toEqual({ query: '博查', count: 2, summary: true, freshness: 'oneDay' });
    expect(res.results[0]).toEqual({ title: '博查结果', url: 'https://example.com/bocha', snippet: '摘要内容' });
    expect(res.results[1]).toEqual({ title: '无摘要', url: 'https://example.com/bocha2', snippet: '' });
  });

  it('bocha code!=200 时返回 providerError，且错误信息中密钥被脱敏', async () => {
    mockSearchConfig({ provider: 'bocha', apiKey: 'SECRET-BOCHA-KEY' });
    fetchMock.mockResolvedValue(jsonResponse({
      code: 401,
      msg: 'invalid key SECRET-BOCHA-KEY',
    }));
    const res = await executeWebSearch({ query: 'x' }, 'tc-1');
    expect(res.success).toBe(false);
    expect(res.content).toContain('invalid key');
    expect(res.content).not.toContain('SECRET-BOCHA-KEY');
    expect(res.content).toContain('***');
  });

  it('zhipu（国内）：POST Bearer + search_query/count/recency，解析 search_result', async () => {
    mockSearchConfig({ provider: 'zhipu', apiKey: 'zp-key' });
    fetchMock.mockResolvedValue(jsonResponse({
      search_result: [{ title: '智谱结果', link: 'https://example.com/zhipu', content: '内容 Z' }],
    }));

    const res = await executeWebSearch({ query: '智谱', maxResults: 3, recency: 'week' }, 'tc-1');
    expect(res.success).toBe(true);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://open.bigmodel.cn/api/paas/v4/web_search');
    expect(options.headers.Authorization).toBe('Bearer zp-key');
    const body = JSON.parse(options.body);
    expect(body).toEqual({
      search_engine: 'search_std',
      search_query: '智谱',
      count: 3,
      search_recency_filter: 'oneWeek',
    });
    expect(res.results[0]).toEqual({ title: '智谱结果', url: 'https://example.com/zhipu', snippet: '内容 Z' });
  });

  it('deepseek（国内）：POST Bearer + query/count/need_content，解析 results 并优先 snippet', async () => {
    mockSearchConfig({ provider: 'deepseek', apiKey: 'ds-key' });
    fetchMock.mockResolvedValue(jsonResponse({
      results: [
        { title: 'DS', url: 'https://example.com/ds', snippet: '短摘要', summary: '长摘要' },
        { title: 'OnlySummary', url: 'https://example.com/ds2', snippet: '', summary: '备用摘要' },
      ],
    }));

    const res = await executeWebSearch({ query: 'DeepSeek 发布', maxResults: 3, recency: 'week' }, 'tc-1');
    expect(res.success).toBe(true);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.deepseek.com/v1/tools/search');
    expect(options.method).toBe('POST');
    expect(options.headers.Authorization).toBe('Bearer ds-key');
    const body = JSON.parse(options.body);
    // DeepSeek Search API 不支持时间范围参数，recency 不应被强行发送
    expect(body).toEqual({ query: 'DeepSeek 发布', count: 3, need_content: false });
    expect(res.results[0]).toEqual({ title: 'DS', url: 'https://example.com/ds', snippet: '短摘要' });
    expect(res.results[1]).toEqual({ title: 'OnlySummary', url: 'https://example.com/ds2', snippet: '备用摘要' });
  });

  it('searxng：默认补齐 /search?format=json&time_range，且受内网访问闸门约束', async () => {
    mockSearchConfig({ provider: 'searxng', endpoint: 'http://searx.local:8080' });
    const blocked = await executeWebSearch({ query: 'selfhosted' }, 'tc-1');
    expect(blocked.success).toBe(false);
    expect(blocked.content).toContain('searx.local');
    expect(fetchMock).not.toHaveBeenCalled();

    mockSearchConfig(
      { provider: 'searxng', endpoint: 'http://searx.local:8080/' },
      { networkAccessEnabled: true, allowedNetworkHosts: ['searx.local'] }
    );
    fetchMock.mockResolvedValue(jsonResponse({
      results: [{ title: 'SX', url: 'https://example.com/sx', content: 'content sx' }],
    }));
    const res = await executeWebSearch({ query: 'selfhosted', recency: 'day' }, 'tc-1');
    expect(res.success).toBe(true);
    const [url] = fetchMock.mock.calls[0];
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe('http://searx.local:8080/search');
    expect(u.searchParams.get('q')).toBe('selfhosted');
    expect(u.searchParams.get('format')).toBe('json');
    expect(u.searchParams.get('time_range')).toBe('day');
    expect(res.results[0]).toEqual({ title: 'SX', url: 'https://example.com/sx', snippet: 'content sx' });
  });

  it('searxng 未写协议时默认补 http://', async () => {
    mockSearchConfig(
      { provider: 'searxng', endpoint: 'localhost:8080' },
      { networkAccessEnabled: true, allowedNetworkHosts: ['localhost'] }
    );
    fetchMock.mockResolvedValue(jsonResponse({ results: [] }));
    const res = await executeWebSearch({ query: 'x' }, 'tc-1');
    expect(res.success).toBe(true);
    expect(res.content).toContain('未找到');
    expect(fetchMock.mock.calls[0][0]).toContain('http://localhost:8080/search');
  });
});

describe('自定义搜索接口', () => {
  it('GET：自动拼接查询/数量参数，支持自定义鉴权 Header/裸 Key，按 resultPath 与字段别名解析', async () => {
    mockSearchConfig({
      provider: 'custom',
      endpoint: 'https://api.example.com/search?lang=en',
      method: 'GET',
      queryParam: 'keyword',
      countParam: 'limit',
      authHeader: 'X-API-KEY',
      authPrefix: '',
      apiKey: 'custom-key',
      resultPath: 'data.items',
    });
    fetchMock.mockResolvedValue(jsonResponse({
      data: {
        items: [{ heading: 'Custom', link: 'https://example.com/c', digest: 'custom snippet' }],
      },
    }));

    const res = await executeWebSearch({ query: 'foo', maxResults: 2 }, 'tc-1');
    expect(res.success).toBe(true);
    const [url, options] = fetchMock.mock.calls[0];
    const u = new URL(url);
    expect(u.searchParams.get('lang')).toBe('en');
    expect(u.searchParams.get('keyword')).toBe('foo');
    expect(u.searchParams.get('limit')).toBe('2');
    expect(options.method).toBe('GET');
    expect(options.headers['X-API-KEY']).toBe('custom-key');
    expect(res.results[0]).toEqual({ title: 'Custom', url: 'https://example.com/c', snippet: 'custom snippet' });
  });

  it('POST：JSON body 使用 queryParam/countParam，{query} 占位符与自动识别常见响应结构', async () => {
    mockSearchConfig({
      provider: 'custom',
      endpoint: 'https://api.example.com/v1/search',
      method: 'POST',
      queryParam: 'search_query',
      countParam: 'size',
      apiKey: 'pk',
    });
    fetchMock.mockResolvedValue(jsonResponse({
      data: {
        webPages: {
          value: [{ name: 'N', url: 'https://example.com/n', summary: 'S' }],
        },
      },
    }));

    const res = await executeWebSearch({ query: 'bar', maxResults: 2 }, 'tc-1');
    expect(res.success).toBe(true);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.example.com/v1/search');
    expect(options.method).toBe('POST');
    expect(options.headers.Authorization).toBe('Bearer pk');
    expect(JSON.parse(options.body)).toEqual({ search_query: 'bar', size: 2 });
    expect(res.results[0]).toEqual({ title: 'N', url: 'https://example.com/n', snippet: 'S' });
  });

  it('placeholder {query} 在 GET 路径中正确编码', async () => {
    mockSearchConfig({
      provider: 'custom',
      endpoint: 'https://api.example.com/search/{query}',
      method: 'GET',
    });
    fetchMock.mockResolvedValue(jsonResponse([{ title: 'Z', url: 'https://example.com/z', snippet: 'zs' }]));
    const res = await executeWebSearch({ query: 'a b', maxResults: 1 }, 'tc-1');
    expect(res.success).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.com/search/a%20b');
    expect(res.results[0].url).toBe('https://example.com/z');
  });

  it('resultPath 未命中时返回明确失败', async () => {
    mockSearchConfig({
      provider: 'custom',
      endpoint: 'https://api.example.com/search',
      resultPath: 'data.missing',
    });
    fetchMock.mockResolvedValue(jsonResponse({ data: { results: [] } }));
    const res = await executeWebSearch({ query: 'x' }, 'tc-1');
    expect(res.success).toBe(false);
    expect(res.content).toContain('data.missing');
  });

  it('自定义内网地址在总闸关闭时被拒绝；开启并加入白名单后放行', async () => {
    mockSearchConfig({ provider: 'custom', endpoint: 'http://192.168.1.5/search' });
    const blocked = await executeWebSearch({ query: 'x' }, 'tc-1');
    expect(blocked.success).toBe(false);
    expect(blocked.content).toContain('192.168.1.5');
    expect(fetchMock).not.toHaveBeenCalled();

    mockSearchConfig(
      { provider: 'custom', endpoint: 'http://192.168.1.5/search' },
      { networkAccessEnabled: true, allowedNetworkHosts: ['192.168.1.5'] }
    );
    fetchMock.mockResolvedValue(jsonResponse({ results: [] }));
    const ok = await executeWebSearch({ query: 'x' }, 'tc-2');
    expect(ok.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('错误处理与脱敏', () => {
  it('401/403 映射为鉴权失败，错误信息不包含 API Key', async () => {
    mockSearchConfig({ provider: 'tavily', apiKey: 'SUPER-SECRET' });
    fetchMock.mockResolvedValue(jsonResponse({ error: 'unauthorized' }, 401));
    const res = await executeWebSearch({ query: 'x' }, 'tc-1');
    expect(res.success).toBe(false);
    expect(res.content).toContain('401');
    expect(res.content).not.toContain('SUPER-SECRET');
    expect(res.errorCode).toBe('AUTH_FAILED');
    expect(res.retryable).toBe(false);
    expect(res.hint).toContain('API key');
  });

  it('429 映射为限流提示', async () => {
    mockSearchConfig({ provider: 'tavily', apiKey: 'k' });
    fetchMock.mockResolvedValue(jsonResponse({}, 429));
    const res = await executeWebSearch({ query: 'x' }, 'tc-1');
    expect(res.success).toBe(false);
    expect(res.content).toContain('429');
    expect(res.errorCode).toBe('RATE_LIMITED');
    expect(res.retryable).toBe(true);
  });

  it('5xx 触发一次重试后返回错误', async () => {
    mockSearchConfig({ provider: 'tavily', apiKey: 'k' });
    fetchMock.mockImplementation(async () => jsonResponse({}, 500));
    const res = await executeWebSearch({ query: 'x' }, 'tc-1');
    expect(res.success).toBe(false);
    expect(res.content).toContain('500');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('非 JSON 响应返回无法解析提示', async () => {
    mockSearchConfig({ provider: 'tavily', apiKey: 'k' });
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => '<html>not json</html>' });
    const res = await executeWebSearch({ query: 'x' }, 'tc-1');
    expect(res.success).toBe(false);
    expect(res.content).toContain('无法解析');
  });

  it('网络异常重试一次后返回网络失败', async () => {
    mockSearchConfig({ provider: 'tavily', apiKey: 'k' });
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const res = await executeWebSearch({ query: 'x' }, 'tc-1');
    expect(res.success).toBe(false);
    expect(res.content).toContain('搜索请求失败');
    expect(res.errorCode).toBe('NETWORK_ERROR');
    expect(res.retryable).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
