// WebSearch 配置与供应商元数据（background / options / config-io 共用，纯函数无副作用）

export const WEB_SEARCH_PROVIDERS = [
  { id: 'tavily', labelKey: 'webSearch.providerTavily', needsKey: true, needsEndpoint: false },
  { id: 'brave', labelKey: 'webSearch.providerBrave', needsKey: true, needsEndpoint: false },
  { id: 'serper', labelKey: 'webSearch.providerSerper', needsKey: true, needsEndpoint: false },
  { id: 'serpapi', labelKey: 'webSearch.providerSerpapi', needsKey: true, needsEndpoint: false },
  { id: 'bocha', labelKey: 'webSearch.providerBocha', needsKey: true, needsEndpoint: false },
  { id: 'zhipu', labelKey: 'webSearch.providerZhipu', needsKey: true, needsEndpoint: false },
  { id: 'deepseek', labelKey: 'webSearch.providerDeepseek', needsKey: true, needsEndpoint: false },
  { id: 'searxng', labelKey: 'webSearch.providerSearxng', needsKey: false, needsEndpoint: true },
  { id: 'custom', labelKey: 'webSearch.providerCustom', needsKey: false, needsEndpoint: true },
];

export const DEFAULT_WEB_SEARCH_CONFIG = {
  enabled: false,
  provider: '',
  apiKey: '',
  endpoint: '',
  method: 'GET',
  queryParam: '',
  authHeader: 'Authorization',
  authPrefix: 'Bearer',
  countParam: '',
  resultPath: '',
};

export function getWebSearchProvider(id) {
  return WEB_SEARCH_PROVIDERS.find(p => p.id === id) || null;
}

/**
 * 归一化 webSearchConfig（apiKey 保持存储原样，由调用方决定是否 decodeSecret）
 */
export function normalizeWebSearchConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const provider = getWebSearchProvider(src.provider) ? src.provider : '';
  // 旧配置兼容：历史数据没有 enabled 字段时，已选供应商视为已开启；全新/未配置默认关闭
  const enabled = (src.enabled !== undefined && src.enabled !== null)
    ? (src.enabled === true || src.enabled === 'true')
    : Boolean(provider);
  // 按供应商维度记住各自 API Key（值为编码后密文），只保留已知供应商
  const providerKeys = {};
  if (src.providerKeys && typeof src.providerKeys === 'object' && !Array.isArray(src.providerKeys)) {
    for (const p of WEB_SEARCH_PROVIDERS) {
      const value = src.providerKeys[p.id];
      if (typeof value === 'string' && value) providerKeys[p.id] = value;
    }
  }
  return {
    enabled,
    provider,
    apiKey: typeof src.apiKey === 'string' ? src.apiKey : '',
    providerKeys,
    endpoint: typeof src.endpoint === 'string' ? src.endpoint.trim() : '',
    method: src.method === 'POST' ? 'POST' : 'GET',
    queryParam: typeof src.queryParam === 'string' ? src.queryParam.trim() : '',
    authHeader: typeof src.authHeader === 'string' && src.authHeader.trim() ? src.authHeader.trim() : 'Authorization',
    authPrefix: src.authPrefix !== undefined ? String(src.authPrefix || '').trim() : 'Bearer',
    countParam: typeof src.countParam === 'string' ? src.countParam.trim() : '',
    resultPath: typeof src.resultPath === 'string' ? src.resultPath.trim() : '',
  };
}

/**
 * WebSearch 总开关是否开启（用于控制工具可见性/工具列表展示）
 */
export function isWebSearchEnabled(raw) {
  return normalizeWebSearchConfig(raw).enabled === true;
}

/**
 * 是否已具备调用条件（apiKey 应为解码后的明文）
 */
export function isWebSearchConfigured(raw) {
  const cfg = normalizeWebSearchConfig(raw);
  const def = getWebSearchProvider(cfg.provider);
  if (!def) return false;
  if (def.needsKey && !cfg.apiKey) return false;
  if (def.needsEndpoint && !cfg.endpoint) return false;
  return true;
}

/**
 * WebSearch 是否可以生效：总开关开启且供应商配置完整
 * 用于侧栏工具列表/助手工具目录的显示门控（与 background 下发条件同口径）。
 * raw 可为存储配置（apiKey 为密文，仅判非空，无需解码）。
 */
export function isWebSearchAvailable(raw) {
  const cfg = normalizeWebSearchConfig(raw);
  return cfg.enabled === true && isWebSearchConfigured(cfg);
}
