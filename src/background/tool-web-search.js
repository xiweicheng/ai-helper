// web_search 工具：多搜索供应商适配 + 配置校验 + 结果归一化
// 注意：搜索结果属于不可信外部内容，调用方（tool-executor / react-loop）通过
// UNTRUSTED_CONTENT_TOOLS 统一做注入包装；本模块不负责包装。

import { t, registerTranslations } from '../shared/i18n.js';
import { decideNetworkAccess, classifyUrlTarget } from '../shared/network-scope.js';
import { normalizeWebSearchConfig, getWebSearchProvider } from '../shared/web-search-config.js';
import { getStoredConfig } from './config.js';
import { makeErrorResult } from './tool-helpers.js';

const SEARCH_TIMEOUT_MS = 15000;
const DEFAULT_MAX_RESULTS = 5;
const MAX_RESULTS_LIMIT = 10;
const TITLE_MAX_CHARS = 200;
const SNIPPET_MAX_CHARS = 300;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 100;

registerTranslations('zh', {
  toolWebSearch: {
    missingQuery: '缺少 query 参数',
    disabled: '联网搜索已在设置中关闭，请先在设置页「基础」→「联网搜索（WebSearch）」开启后再使用。',
    notConfigured: '联网搜索尚未配置：请前往设置页「基础」→「联网搜索（WebSearch）」选择搜索供应商并填写所需信息。',
    missingKey: '搜索供应商 {provider} 需要 API Key，请先在设置页配置。',
    missingEndpoint: '搜索服务地址未配置，请先在设置页填写搜索接口地址。',
    invalidEndpoint: '搜索服务地址格式无效（需以 http:// 或 https:// 开头）',
    schemeBlocked: '搜索服务地址协议不被允许: {scheme}',
    gateClosed: '搜索服务地址 {hostname} 属于本机/内网地址，但「内网地址访问」未开启。请到设置页「推理」开启并加入白名单，或改用公网搜索服务。',
    noAllowlistedHost: '搜索服务地址 {hostname} 属于本机/内网地址，但尚未配置内网访问白名单。',
    hostNotAllowlisted: '搜索服务地址 {hostname} 不在内网访问白名单中。',
    authFailed: '搜索服务鉴权失败（HTTP {status}），请检查 API Key 是否正确及是否有调用权限。',
    rateLimited: '搜索服务限流（HTTP 429），请稍后重试。',
    httpError: '搜索服务返回错误（HTTP {status}）。',
    timeout: '搜索请求超时（{timeout}ms），请检查网络或搜索服务地址是否可访问。',
    networkError: '搜索请求失败，请检查网络连接或搜索服务地址是否可访问。',
    invalidResponse: '搜索服务返回了无法解析的响应，请检查供应商配置或自定义接口的响应结构。',
    providerError: '搜索服务返回错误: {detail}',
    resultPathNotFound: '自定义搜索接口响应中未找到 Result Path「{path}」指向的结果数组。',
    noResults: '未找到相关搜索结果。可以尝试更换或缩短关键词。',
    results: '找到 {count} 条搜索结果（provider: {provider}）：\n{json}',
  },
});

registerTranslations('en', {
  toolWebSearch: {
    missingQuery: 'Missing query parameter',
    disabled: 'WebSearch is disabled in Settings. Enable it in Settings → Basic → WebSearch before using web_search.',
    notConfigured: 'Web search is not configured. Go to Settings → Basic → WebSearch, choose a search provider, and fill in the required fields.',
    missingKey: 'Search provider {provider} requires an API key. Configure it in Settings first.',
    missingEndpoint: 'Search endpoint is not configured. Fill in the search endpoint URL in Settings first.',
    invalidEndpoint: 'Invalid search endpoint URL (must start with http:// or https://)',
    schemeBlocked: 'Search endpoint scheme is not allowed: {scheme}',
    gateClosed: 'Search endpoint {hostname} is a local/private address but "Private network access" is disabled. Enable it and allowlist the host in Settings → Reasoning, or use a public search provider.',
    noAllowlistedHost: 'Search endpoint {hostname} is a local/private address but no private-network allowlist entries are configured.',
    hostNotAllowlisted: 'Search endpoint {hostname} is not in the private-network allowlist.',
    authFailed: 'Search provider authentication failed (HTTP {status}). Check the API key and permissions.',
    rateLimited: 'Search provider rate limit exceeded (HTTP 429). Retry later.',
    httpError: 'Search provider returned an error (HTTP {status}).',
    timeout: 'Search request timed out ({timeout}ms). Check the network or endpoint availability.',
    networkError: 'Search request failed. Check the network connection or endpoint availability.',
    invalidResponse: 'Search provider returned an unparseable response. Check the provider configuration or custom response shape.',
    providerError: 'Search provider returned an error: {detail}',
    resultPathNotFound: 'Could not find a result array at Result Path "{path}" in the custom search response.',
    noResults: 'No search results found. Try different or shorter keywords.',
    results: 'Found {count} search result(s) (provider: {provider}):\n{json}',
  },
});

class SearchError extends Error {
  constructor(code, params = {}) {
    super(code);
    this.name = 'SearchError';
    this.code = code;
    this.params = params;
  }
}

// ───────────────────────── 结果归一化 ─────────────────────────

const DEFAULT_MAPPING = {
  titleKeys: ['title', 'name', 'headline', 'heading'],
  urlKeys: ['url', 'link', 'href', 'displayUrl'],
  snippetKeys: ['snippet', 'description', 'content', 'summary', 'text', 'digest'],
};

function clipText(text, max) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function pickString(obj, keys) {
  for (const key of keys) {
    const v = obj?.[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

function normalizeResultUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const candidate = s.startsWith('//') ? `https:${s}` : s;
  const target = classifyUrlTarget(candidate);
  // 只接受公网 http/https 链接；内网/本机/非法协议一律丢弃（后续 fetch_url 闸门也不放行）
  if (!target.ok || target.isPrivate) return '';
  return new URL(candidate).toString();
}

function normalizeItems(items, mapping, maxResults) {
  const m = mapping || DEFAULT_MAPPING;
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') continue;
    const url = normalizeResultUrl(pickString(item, m.urlKeys));
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const title = clipText(pickString(item, m.titleKeys) || url, TITLE_MAX_CHARS);
    const snippet = clipText(pickString(item, m.snippetKeys), SNIPPET_MAX_CHARS);
    out.push({ title, url, snippet });
    if (out.length >= maxResults) break;
  }
  return out;
}

function looksLikeSearchItem(obj) {
  const keys = Object.keys(obj).map(k => k.toLowerCase());
  const hasUrl = keys.some(k => ['url', 'link', 'href'].includes(k));
  const hasTitle = keys.some(k => ['title', 'name', 'headline', 'heading'].includes(k));
  return hasUrl && hasTitle;
}

function findResultArray(node, depth = 0) {
  if (!node || depth > 5) return null;
  if (Array.isArray(node)) {
    return node.some(item => item && typeof item === 'object' && !Array.isArray(item) && looksLikeSearchItem(item))
      ? node
      : null;
  }
  if (typeof node !== 'object') return null;
  // 常见字段优先，避免误取无关数组
  for (const key of ['results', 'webPages', 'value', 'items', 'organic_results', 'organic', 'hits', 'data', 'response']) {
    if (key in node) {
      const found = findResultArray(node[key], depth + 1);
      if (found) return found;
    }
  }
  for (const value of Object.values(node)) {
    const found = findResultArray(value, depth + 1);
    if (found) return found;
  }
  return null;
}

function resolveDotPath(obj, path) {
  return String(path || '').split('.').filter(Boolean).reduce((acc, key) => (acc == null ? acc : acc[key]), obj);
}

function locateCustomResultArray(json, resultPath) {
  if (resultPath) {
    const direct = resolveDotPath(json, resultPath);
    if (Array.isArray(direct)) return direct;
    if (direct && typeof direct === 'object') {
      const nested = findResultArray(direct);
      if (nested) return nested;
    }
    throw new SearchError('resultPathNotFound', { path: resultPath });
  }
  if (Array.isArray(json)) return json;
  return findResultArray(json) || [];
}

// ───────────────────────── 供应商请求构造 ─────────────────────────

const BRAVE_FRESHNESS = { day: 'pd', week: 'pw', month: 'pm', year: 'py' };
const SERPER_TBS = { day: 'qdr:d', week: 'qdr:w', month: 'qdr:m', year: 'qdr:y' };

function buildSearxngBase(raw) {
  let s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) throw new SearchError('missingEndpoint');
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  let parsed;
  try { parsed = new URL(s); } catch { throw new SearchError('invalidEndpoint'); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SearchError('schemeBlocked', { scheme: parsed.protocol.replace(':', '') });
  }
  return /\/search$/i.test(s) ? s : `${s}/search`;
}

function buildCustomRequest(cfg, query, opts) {
  const template = String(cfg.endpoint || '').trim();
  if (!template) throw new SearchError('missingEndpoint');
  const method = cfg.method === 'POST' ? 'POST' : 'GET';
  const queryParam = cfg.queryParam || (method === 'GET' ? 'q' : 'query');
  // 必须带完整 scheme，避免 localhost:8080 之类被 URL 解析成自定义协议
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(template)) throw new SearchError('invalidEndpoint');
  const hasPlaceholder = template.includes('{query}');
  const probe = hasPlaceholder ? template.split('{query}').join('test') : template;
  let parsed;
  try { parsed = new URL(probe); } catch { throw new SearchError('invalidEndpoint'); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SearchError('schemeBlocked', { scheme: parsed.protocol.replace(':', '') });
  }

  let resolved = hasPlaceholder ? template.split('{query}').join(encodeURIComponent(query)) : template;
  const headers = { Accept: 'application/json' };
  let body;
  if (method === 'GET') {
    const u = new URL(resolved);
    if (!hasPlaceholder) u.searchParams.set(queryParam, query);
    if (cfg.countParam) u.searchParams.set(cfg.countParam, String(opts.maxResults));
    resolved = u.toString();
  } else {
    headers['Content-Type'] = 'application/json';
    const payload = { [queryParam]: query };
    if (cfg.countParam) payload[cfg.countParam] = opts.maxResults;
    body = JSON.stringify(payload);
    resolved = new URL(resolved).toString();
  }
  if (cfg.apiKey) {
    const headerName = cfg.authHeader || 'Authorization';
    headers[headerName] = cfg.authPrefix ? `${cfg.authPrefix} ${cfg.apiKey}` : cfg.apiKey;
  }
  return {
    url: resolved,
    options: { method, headers, ...(body ? { body } : {}) },
    extract: json => ({ items: locateCustomResultArray(json, cfg.resultPath), mapping: DEFAULT_MAPPING }),
  };
}

function buildSearchRequest(cfg, query, opts) {
  switch (cfg.provider) {
    case 'tavily': {
      const body = { query, max_results: opts.maxResults, search_depth: 'basic' };
      if (opts.recency !== 'any') body.time_range = opts.recency;
      return {
        url: 'https://api.tavily.com/search',
        options: {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(body),
        },
        extract: json => ({
          items: json?.results || [],
          mapping: { titleKeys: ['title'], urlKeys: ['url'], snippetKeys: ['content'] },
        }),
      };
    }

    case 'brave': {
      const u = new URL('https://api.search.brave.com/res/v1/web/search');
      u.searchParams.set('q', query);
      u.searchParams.set('count', String(opts.maxResults));
      if (opts.recency !== 'any') u.searchParams.set('freshness', BRAVE_FRESHNESS[opts.recency]);
      return {
        url: u.toString(),
        options: {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'X-Subscription-Token': cfg.apiKey,
          },
        },
        extract: json => ({
          items: json?.web?.results || json?.results || [],
          mapping: { titleKeys: ['title'], urlKeys: ['url'], snippetKeys: ['description'] },
        }),
      };
    }

    case 'serper': {
      const body = { q: query, num: opts.maxResults };
      if (opts.recency !== 'any') body.tbs = SERPER_TBS[opts.recency];
      return {
        url: 'https://google.serper.dev/search',
        options: {
          method: 'POST',
          headers: { 'X-API-KEY': cfg.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(body),
        },
        extract: json => ({
          items: json?.organic || [],
          mapping: { titleKeys: ['title'], urlKeys: ['link'], snippetKeys: ['snippet'] },
        }),
      };
    }

    case 'serpapi': {
      const u = new URL('https://serpapi.com/search.json');
      u.searchParams.set('engine', 'google');
      u.searchParams.set('q', query);
      u.searchParams.set('num', String(opts.maxResults));
      u.searchParams.set('api_key', cfg.apiKey);
      if (opts.recency !== 'any') u.searchParams.set('tbs', SERPER_TBS[opts.recency]);
      return {
        url: u.toString(),
        options: { method: 'GET', headers: { Accept: 'application/json' } },
        extract: json => ({
          items: json?.organic_results || [],
          mapping: { titleKeys: ['title'], urlKeys: ['link'], snippetKeys: ['snippet'] },
        }),
      };
    }

    case 'bocha': {
      const body = { query, count: opts.maxResults, summary: true };
      if (opts.recency !== 'any') {
        body.freshness = { day: 'oneDay', week: 'oneWeek', month: 'oneMonth', year: 'oneYear' }[opts.recency];
      }
      return {
        url: 'https://api.bochaai.com/v1/web-search',
        options: {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(body),
        },
        extract: json => {
          if (json && json.code !== undefined && Number(json.code) !== 200) {
            throw new SearchError('providerError', { detail: clipText(json.msg || json.message || '', 160) });
          }
          return {
            items: json?.data?.webPages?.value || json?.webPages?.value || [],
            mapping: {
              titleKeys: ['name', 'title'],
              urlKeys: ['url'],
              snippetKeys: ['snippet', 'summary', 'content'],
            },
          };
        },
      };
    }

    case 'zhipu': {
      const body = { search_engine: 'search_std', search_query: query, count: opts.maxResults };
      if (opts.recency !== 'any') {
        body.search_recency_filter = { day: 'oneDay', week: 'oneWeek', month: 'oneMonth', year: 'oneYear' }[opts.recency];
      }
      return {
        url: 'https://open.bigmodel.cn/api/paas/v4/web_search',
        options: {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(body),
        },
        extract: json => ({
          items: json?.search_result || [],
          mapping: { titleKeys: ['title'], urlKeys: ['link'], snippetKeys: ['content', 'summary'] },
        }),
      };
    }

    case 'deepseek': {
      const body = { query, count: opts.maxResults, need_content: false };
      return {
        url: 'https://api.deepseek.com/v1/tools/search',
        options: {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(body),
        },
        extract: json => ({
          items: json?.results || [],
          mapping: { titleKeys: ['title'], urlKeys: ['url'], snippetKeys: ['snippet', 'summary'] },
        }),
      };
    }

    case 'searxng': {
      const base = buildSearxngBase(cfg.endpoint);
      const u = new URL(base);
      u.searchParams.set('q', query);
      u.searchParams.set('format', 'json');
      if (opts.recency !== 'any') u.searchParams.set('time_range', opts.recency);
      return {
        url: u.toString(),
        options: { method: 'GET', headers: { Accept: 'application/json' } },
        extract: json => ({
          items: json?.results || [],
          mapping: { titleKeys: ['title'], urlKeys: ['url'], snippetKeys: ['content'] },
        }),
      };
    }

    case 'custom':
      return buildCustomRequest(cfg, query, opts);

    default:
      throw new SearchError('notConfigured');
  }
}

// ───────────────────────── 请求与缓存 ─────────────────────────

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function requestJson(url, options) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      if (res.status >= 500 && attempt === 0) {
        clearTimeout(timer);
        await sleep(400);
        continue;
      }
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          throw new SearchError('authFailed', { status: res.status });
        }
        if (res.status === 429) {
          throw new SearchError('rateLimited', { status: res.status });
        }
        throw new SearchError('httpError', { status: res.status });
      }
      const text = await res.text();
      try {
        return JSON.parse(text);
      } catch {
        throw new SearchError('invalidResponse');
      }
    } catch (e) {
      if (e instanceof SearchError) throw e;
      if (e?.name === 'AbortError') {
        throw new SearchError('timeout', { timeout: SEARCH_TIMEOUT_MS });
      }
      lastError = e;
      if (attempt === 0) {
        clearTimeout(timer);
        await sleep(400);
        continue;
      }
      throw new SearchError('networkError');
    } finally {
      clearTimeout(timer);
    }
  }
  if (lastError) throw new SearchError('networkError');
  throw new SearchError('networkError');
}

const searchCache = new Map();

export function clearWebSearchCache() {
  searchCache.clear();
}

function readCache(key) {
  const entry = searchCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    searchCache.delete(key);
    return null;
  }
  return entry.value;
}

function writeCache(key, value) {
  if (searchCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = searchCache.keys().next().value;
    searchCache.delete(oldestKey);
  }
  searchCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value });
}

function hashCacheSecret(secret) {
  let h = 5381;
  for (let i = 0; i < secret.length; i++) {
    h = ((h << 5) + h + secret.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}

function buildCacheKey(cfg, opts) {
  return JSON.stringify({
    provider: cfg.provider,
    endpoint: cfg.endpoint,
    // 不把密钥明文写进缓存键，但不同密钥之间不共享缓存
    keyed: cfg.apiKey ? hashCacheSecret(cfg.apiKey) : '',
    method: cfg.method,
    queryParam: cfg.queryParam,
    countParam: cfg.countParam,
    resultPath: cfg.resultPath,
    authHeader: cfg.authHeader,
    authPrefix: cfg.authPrefix,
    query: opts.query,
    maxResults: opts.maxResults,
    recency: opts.recency,
  });
}

// ───────────────────────── 错误处理 ─────────────────────────

const ERROR_MESSAGE_KEYS = new Set([
  'missingQuery', 'disabled', 'notConfigured', 'missingKey', 'missingEndpoint', 'invalidEndpoint',
  'schemeBlocked', 'gateClosed', 'noAllowlistedHost', 'hostNotAllowlisted',
  'authFailed', 'rateLimited', 'httpError', 'timeout', 'networkError',
  'invalidResponse', 'providerError', 'resultPathNotFound',
]);

const ERROR_CODE_MAP = {
  missingQuery: 'INVALID_ARGUMENT',
  disabled: 'WEB_SEARCH_DISABLED',
  notConfigured: 'WEB_SEARCH_NOT_CONFIGURED',
  missingKey: 'MISSING_API_KEY',
  missingEndpoint: 'MISSING_ENDPOINT',
  invalidEndpoint: 'INVALID_ENDPOINT',
  schemeBlocked: 'ENDPOINT_SCHEME_BLOCKED',
  gateClosed: 'PRIVATE_NETWORK_BLOCKED',
  noAllowlistedHost: 'PRIVATE_NETWORK_NOT_ALLOWLISTED',
  hostNotAllowlisted: 'PRIVATE_NETWORK_NOT_ALLOWLISTED',
  authFailed: 'AUTH_FAILED',
  rateLimited: 'RATE_LIMITED',
  httpError: 'HTTP_ERROR',
  timeout: 'TIMEOUT',
  networkError: 'NETWORK_ERROR',
  invalidResponse: 'INVALID_RESPONSE',
  providerError: 'PROVIDER_ERROR',
  resultPathNotFound: 'RESULT_PATH_NOT_FOUND',
};
const RETRYABLE_ERROR_KEYS = new Set(['rateLimited', 'timeout', 'networkError']);
const ERROR_HINT_MAP = {
  missingQuery: 'Provide a non-empty search query.',
  disabled: 'Enable WebSearch in settings first.',
  notConfigured: 'Configure a search provider and credentials in settings.',
  missingKey: 'Fill in the API key for the selected provider.',
  missingEndpoint: 'Fill in the search endpoint URL.',
  invalidEndpoint: 'Endpoint must start with http:// or https://.',
  schemeBlocked: 'Use an http:// or https:// endpoint.',
  gateClosed: 'Enable private network access and allowlist the host, or use a public provider.',
  noAllowlistedHost: 'Add the host to the private network allowlist, or use a public provider.',
  hostNotAllowlisted: 'Add the host to the private network allowlist, or use a public provider.',
  authFailed: 'Check the API key and provider permissions.',
  rateLimited: 'Retry later or switch to another provider.',
  httpError: 'Check provider status and request parameters.',
  timeout: 'Check network connectivity or the service endpoint.',
  networkError: 'Check network connectivity or the service endpoint.',
  invalidResponse: 'Check the provider response format or custom result path.',
  providerError: 'Check provider settings and request parameters.',
  resultPathNotFound: 'Check the custom Result Path setting.',
};

function failResult(message, toolCallId, meta = {}) {
  return makeErrorResult(meta.code || 'WEB_SEARCH_ERROR', message, {
    retryable: meta.retryable === true,
    hint: meta.hint || '',
    extra: { tool_call_id: toolCallId },
  });
}

function errorResult(error, toolCallId, cfg = null) {
  if (!(error instanceof SearchError)) {
    return failResult(t('toolWebSearch.networkError'), toolCallId, {
      code: ERROR_CODE_MAP.networkError,
      retryable: true,
      hint: ERROR_HINT_MAP.networkError,
    });
  }
  const params = { ...(error.params || {}) };
  if (params.detail && cfg?.apiKey) {
    const raw = String(cfg.apiKey);
    let detail = String(params.detail);
    if (raw) {
      detail = detail.split(raw).join('***');
      try {
        const encoded = encodeURIComponent(raw);
        if (encoded !== raw) detail = detail.split(encoded).join('***');
      } catch { /* ignore */ }
    }
    params.detail = detail;
  }
  const key = ERROR_MESSAGE_KEYS.has(error.code) ? error.code : 'networkError';
  return failResult(t(`toolWebSearch.${key}`, params), toolCallId, {
    code: ERROR_CODE_MAP[key] || 'WEB_SEARCH_ERROR',
    retryable: RETRYABLE_ERROR_KEYS.has(key),
    hint: ERROR_HINT_MAP[key] || '',
  });
}

function successResult(results, provider, toolCallId) {
  if (!results.length) {
    return { success: true, content: t('toolWebSearch.noResults'), results: [], provider, tool_call_id: toolCallId };
  }
  return {
    success: true,
    content: t('toolWebSearch.results', {
      count: results.length,
      provider,
      json: JSON.stringify(results, null, 2),
    }),
    results,
    provider,
    tool_call_id: toolCallId,
  };
}

// ───────────────────────── 工具入口 ─────────────────────────

export async function executeWebSearch(args = {}, toolCallId) {
  const queryRaw = typeof args.query === 'string' ? args.query.trim() : '';
  if (!queryRaw) {
    return failResult(t('toolWebSearch.missingQuery'), toolCallId, {
      code: ERROR_CODE_MAP.missingQuery,
      hint: ERROR_HINT_MAP.missingQuery,
    });
  }

  const maxResultsRaw = Number(args.maxResults);
  const maxResults = Number.isFinite(maxResultsRaw)
    ? Math.min(MAX_RESULTS_LIMIT, Math.max(1, Math.floor(maxResultsRaw)))
    : DEFAULT_MAX_RESULTS;
  const recency = ['day', 'week', 'month', 'year'].includes(args.recency) ? args.recency : 'any';
  const site = typeof args.site === 'string' ? args.site.trim() : '';
  const query = site ? `${queryRaw} site:${site}` : queryRaw;

  let stored;
  try {
    stored = await getStoredConfig();
  } catch {
    return failResult(t('toolWebSearch.notConfigured'), toolCallId, {
      code: ERROR_CODE_MAP.notConfigured,
      hint: ERROR_HINT_MAP.notConfigured,
    });
  }
  const cfg = normalizeWebSearchConfig(stored.webSearchConfig);
  if (!cfg.enabled) {
    return failResult(t('toolWebSearch.disabled'), toolCallId, {
      code: ERROR_CODE_MAP.disabled,
      hint: ERROR_HINT_MAP.disabled,
    });
  }
  const providerDef = getWebSearchProvider(cfg.provider);
  if (!cfg.provider || !providerDef) {
    return failResult(t('toolWebSearch.notConfigured'), toolCallId, {
      code: ERROR_CODE_MAP.notConfigured,
      hint: ERROR_HINT_MAP.notConfigured,
    });
  }
  if (providerDef.needsKey && !cfg.apiKey) {
    return failResult(t('toolWebSearch.missingKey', { provider: cfg.provider }), toolCallId, {
      code: ERROR_CODE_MAP.missingKey,
      hint: ERROR_HINT_MAP.missingKey,
    });
  }
  if (providerDef.needsEndpoint && !cfg.endpoint) {
    return failResult(t('toolWebSearch.missingEndpoint'), toolCallId, {
      code: ERROR_CODE_MAP.missingEndpoint,
      hint: ERROR_HINT_MAP.missingEndpoint,
    });
  }

  const opts = { query, maxResults, recency };
  let request;
  try {
    request = buildSearchRequest(cfg, query, opts);
  } catch (e) {
    return errorResult(e, toolCallId, cfg);
  }

  // 自定义/SearXNG 端点受统一内网访问策略约束；公网固定端点直接放行
  const decision = decideNetworkAccess(request.url, {
    enabled: stored.reactConfig?.networkAccessEnabled === true,
    allowedHosts: stored.reactConfig?.allowedNetworkHosts || [],
  });
  if (!decision.allowed) {
    const reason = ['schemeBlocked', 'gateClosed', 'noAllowlistedHost', 'hostNotAllowlisted', 'invalidEndpoint'].includes(decision.reason)
      ? decision.reason
      : 'networkError';
    return failResult(t(`toolWebSearch.${reason}`, {
      hostname: decision.hostname || '',
      scheme: decision.scheme || '',
      url: clipText(cfg.endpoint, 120),
    }), toolCallId, {
      code: ERROR_CODE_MAP[reason] || 'WEB_SEARCH_ERROR',
      hint: ERROR_HINT_MAP[reason] || '',
    });
  }

  const cacheKey = buildCacheKey(cfg, opts);
  const cached = readCache(cacheKey);
  if (cached) return successResult(cached.results, cached.provider, toolCallId);

  try {
    const json = await requestJson(request.url, request.options);
    const spec = request.extract(json);
    const results = normalizeItems(spec.items, spec.mapping, maxResults);
    writeCache(cacheKey, { results, provider: cfg.provider });
    return successResult(results, cfg.provider, toolCallId);
  } catch (e) {
    console.debug(`[WebSearch] provider=${cfg.provider} failed: ${e?.code || 'unknown'}`);
    return errorResult(e, toolCallId, cfg);
  }
}
