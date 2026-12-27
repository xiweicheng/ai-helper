// shared/model-profiles.js - 模型厂商配置（多配置记忆与切换）
//
// 设计：modelProfiles 保存多套厂商配置（地址/Key/模型列表/选中模型），
// activeProfileId 标记当前激活项。扁平键（apiBase/apiKey/modelName/customModels）
// 保留为“激活配置的运行时投影”——所有既有调用链（background/会话/Agent）零改动。
// 切换配置时由本模块统一把配置字段写回扁平键，避免数据分叉。

import { encodeSecret, decodeSecret } from './secret.js';

const PROFILES_KEY = 'modelProfiles';
const ACTIVE_PROFILE_KEY = 'activeProfileId';

// 迁移初始配置的固定 id（两端并发迁移时幂等，不会产生重复条目）
const LEGACY_PROFILE_ID = 'profile-legacy-default';

// 历史硬编码预设模型（迁移时快照进配置的完整模型列表）
const LEGACY_PRESET_MODELS = ['deepseek-v4-pro', 'deepseek-v4-flash'];

export const DEFAULT_API_BASE = 'https://api.deepseek.com';
export const DEFAULT_MODEL_NAME = 'deepseek-v4-pro';

// 预设厂商域名 → 配置默认名映射
const VENDOR_NAME_RULES = [
  [/api\.deepseek\.com/i, 'DeepSeek'],
  [/hunyuan\.cloud\.tencent\.com/i, '腾讯混元'],
  [/dashscope\.aliyuncs\.com/i, '阿里云百炼'],
  [/qianfan\.baidubce\.com/i, '百度千帆'],
  [/ark\.cn-beijing\.volces\.com/i, '火山方舟'],
  [/open\.bigmodel\.cn/i, '智谱 GLM'],
  [/api\.moonshot\.cn/i, 'Moonshot'],
  [/api\.stepfun\.com/i, '阶跃星辰'],
  [/api\.minimaxi\.com/i, 'MiniMax'],
  [/spark-api-open\.xf-yun\.com/i, '讯飞星火'],
  [/api\.baichuan-ai\.com/i, '百川智能'],
  [/api\.siliconflow\.cn/i, '硅基流动'],
  [/api\.openai\.com/i, 'OpenAI'],
  [/api\.anthropic\.com/i, 'Anthropic'],
  [/generativelanguage\.googleapis\.com/i, 'Google Gemini'],
  [/openrouter\.ai/i, 'OpenRouter'],
  [/api\.groq\.com/i, 'Groq'],
  [/api\.mistral\.ai/i, 'Mistral'],
];

/**
 * 生成配置 id（优先 crypto.randomUUID，兜底时间戳+随机串）
 */
function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `p-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 从 apiBase 提取主机名（用于列表右侧提示）
 * @param {string} apiBase
 * @returns {string}
 */
export function getHostFromApiBase(apiBase) {
  const raw = String(apiBase || '').trim();
  if (!raw) return '';
  try {
    return new URL(raw).hostname;
  } catch {
    return raw.replace(/^https?:\/\//i, '').split('/')[0];
  }
}

/**
 * 从 apiBase 推导配置默认名（预设厂商映射，未知域名回退主机名）
 * @param {string} apiBase
 * @returns {string}
 */
export function deriveProfileName(apiBase) {
  const raw = String(apiBase || '').trim();
  if (!raw) return '';
  for (const [re, name] of VENDOR_NAME_RULES) {
    if (re.test(raw)) return name;
  }
  return getHostFromApiBase(raw);
}

/**
 * 模型列表归一化：兼容旧格式（字符串）与新格式（{name, contextWindow}）
 * @param {Array} list
 * @returns {Array<{name: string, contextWindow: number}>}
 */
export function normalizeModels(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    if (typeof item === 'string' && item) {
      out.push({ name: item, contextWindow: 0 });
    } else if (item && typeof item === 'object' && item.name) {
      out.push({ name: item.name, contextWindow: item.contextWindow || 0 });
    }
  }
  return out;
}

/**
 * 名称排序比较器：不区分大小写（固定 zh 排序规则，Node 与 Chrome 的 ICU 行为一致）；
 * 汉字组整体排在拉丁字母前、组内按拼音，拉丁字母按字母序。
 * 用于厂商 / 模型下拉列表的展示排序，仅影响渲染顺序，不改变配置存储顺序
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareByName(a, b) {
  return String(a || '').toLowerCase().localeCompare(String(b || '').toLowerCase(), 'zh');
}

/**
 * 读取完整配置状态
 * @returns {Promise<{profiles: Array, activeProfileId: string}>}
 */
export async function getState() {
  const result = await chrome.storage.local.get([PROFILES_KEY, ACTIVE_PROFILE_KEY]);
  const rawProfiles = Array.isArray(result[PROFILES_KEY]) ? result[PROFILES_KEY] : [];
  // 磁盘密文 → 内存明文（兼容旧版）
  const profiles = rawProfiles.map(p => p.apiKey ? { ...p, apiKey: decodeSecret(p.apiKey) } : p);
  return { profiles, activeProfileId: result[ACTIVE_PROFILE_KEY] || '' };
}

/**
 * 将 profiles 数组混淆后返回可直接写盘的副本
 */
function _encodeProfiles(profiles) {
  return profiles.map(p => p.apiKey ? { ...p, apiKey: encodeSecret(p.apiKey) } : p);
}

/**
 * 获取当前激活配置对象（无则返回 null）
 * @param {{profiles: Array, activeProfileId: string}} [state]
 * @returns {Promise<object|null>}
 */
export async function getActiveProfile(state) {
  const s = state || await getState();
  return s.profiles.find(p => p.id === s.activeProfileId) || null;
}

/**
 * 按请求应用厂商配置覆盖（单轮临时模型可跨厂商）。
 * apiParams.providerProfileId 指向 modelProfiles 中的某条已配置厂商，
 * 请求级使用该厂商的 apiBase / apiKey，不改动当前激活配置与存储。
 * 覆盖失败（厂商已删除/读取异常）时保持原 config 不变。
 * @param {Object} config 请求配置对象（会被原地修改并返回）
 * @param {Object|null} apiParams
 * @returns {Promise<Object>}
 */
export async function applyProviderOverride(config, apiParams) {
  const profileId = apiParams && apiParams.providerProfileId;
  if (!profileId || !config) return config;
  try {
    const state = await getState();
    const profile = state.profiles.find(p => p.id === profileId);
    if (profile) {
      config.apiBase = profile.apiBase || DEFAULT_API_BASE;
      config.apiKey = profile.apiKey || '';
    }
  } catch (e) {
    // 读取失败时回落当前激活配置，避免阻断本次请求
  }
  return config;
}

/**
 * 校验模型名是否属于指定配置的可用模型（选中的模型名或模型列表内）
 * 用于「历史模型名 + 当前厂商连接」错配场景的运行时一致性校验（如定时任务
 * 执行时宿主会话/Agent 携带的可能仍是旧厂商的模型名）。
 * @param {string} modelName
 * @param {object|null} profile
 * @returns {boolean}
 */
export function isModelInProfile(modelName, profile) {
  if (!modelName || !profile) return false;
  if (modelName === profile.modelName) return true;
  return normalizeModels(profile.models).some((m) => m.name === modelName);
}

/**
 * 解析助手模型应使用的厂商配置（兼容多厂商之前创建的旧助手）。
 * 旧助手只有 model、没有 providerProfileId：
 *   1. 助手显式绑定的厂商存在时，始终优先使用绑定厂商；
 *   2. 未绑定（或绑定厂商已删除）时，默认沿用当前激活厂商（主会话当前厂商）；
 *   3. 若当前激活厂商不包含该模型，而恰好只有一个已配置厂商包含它，则用该厂商补齐；
 *   4. 仍无法确定时回落当前激活厂商，模型仍保留助手原来的模型名（由调用方按兜底下发）。
 * @param {{profiles: Array, activeProfileId: string}} state modelProfiles 状态
 * @param {Object|null} agent 助手定义
 * @param {string} [model] 本次实际要用的模型名，缺省取 agent.model
 * @returns {{profileId: string, profile: Object|null, fallbackToActive: boolean}}
 */
export function resolveAgentProviderFromState(state, agent, model) {
  const profiles = Array.isArray(state?.profiles) ? state.profiles : [];
  const active = profiles.find(p => p.id === state.activeProfileId) || null;
  const explicitId = agent && agent.providerProfileId;
  if (explicitId) {
    const bound = profiles.find(p => p.id === explicitId);
    if (bound) return { profileId: bound.id || '', profile: bound, fallbackToActive: false };
  }
  const targetModel = model || (agent && agent.model) || '';
  if (targetModel) {
    if (active && isModelInProfile(targetModel, active)) {
      return { profileId: active.id || '', profile: active, fallbackToActive: true };
    }
    const matches = profiles.filter(p => isModelInProfile(targetModel, p));
    if (matches.length === 1) {
      return { profileId: matches[0].id || '', profile: matches[0], fallbackToActive: false };
    }
  }
  return { profileId: active ? (active.id || '') : '', profile: active, fallbackToActive: true };
}

/**
 * resolveAgentProviderFromState 的异步便捷版本（内部读取 modelProfiles 状态）。
 * 读取异常时回落当前激活配置（profile 为 null），不阻断请求。
 * @param {Object|null} agent
 * @param {string} [model]
 * @returns {Promise<{profileId: string, profile: Object|null, fallbackToActive: boolean}>}
 */
export async function resolveAgentProvider(agent, model) {
  try {
    return resolveAgentProviderFromState(await getState(), agent, model);
  } catch {
    return { profileId: '', profile: null, fallbackToActive: true };
  }
}

// ---- 采样参数能力（推理模型的温度互斥与推理强度） ----

// 模型能力按「家族 + 版本号」解析，不写死具体型号：
// 同一家族后续发布的新版本（gpt-5.2 → gpt-6 → gpt-6.2-astra → gpt-6.3-astra …）自动生效。
// gpt-5-chat-latest / gpt-5.2-chat 这类非推理对话变体不纳入固定采样/推理强度。

/**
 * 解析 GPT 家族模型名，返回主版本号；非 GPT 或非推理变体返回 null
 * 兼容带路径前缀（openai/gpt-6.3-astra）与点版本号（gpt-5.6 / gpt-6.2-sol）
 * @param {string} name
 * @returns {{version: number}|null}
 */
function parseGptFamily(name) {
  const m = name.match(/(?:^|[/:])gpt-(\d+(?:\.\d+)*)(?=$|[-_.])/i);
  if (!m) return null;
  const rest = name.slice(m.index + m[0].length);
  if (/^[-_.]chat(?:$|[-_.])/i.test(rest)) return null;
  return { version: parseFloat(m[1]) };
}

/**
 * 解析 OpenAI o 系模型版本号（o1 / o3-mini / o4 / o5 …）；非 o 系返回 null
 * @param {string} name
 * @returns {number|null}
 */
function parseOSeriesVersion(name) {
  const m = name.match(/(?:^|[/:])o(\d+)(?=$|[-_.])/i);
  return m ? parseInt(m[1], 10) : null;
}

/**
 * 解析 Gemini 家族版本号（gemini-2.5-pro / google/gemini-3.1-flash …）；
 * 低于 2.5 的旧型号（1.5 / 2.0）无推理强度能力，返回 null
 * @param {string} name
 * @returns {number|null}
 */
function parseGeminiVersion(name) {
  const m = name.match(/(?:^|[/:])gemini[-_](\d+(?:\.\d+)*)(?=$|[-_.])/i);
  if (!m) return null;
  const version = parseFloat(m[1]);
  return version >= 2.5 ? version : null;
}

/** 推理强度档位（固定值，不接受任意字符串，避免下发上游不认的枚举） */
export const REASONING_EFFORT_LEVELS = ['low', 'medium', 'high'];

/**
 * 模型是否强制使用默认采样参数（temperature/top_p 不可调）
 * o1/o3/o4 及后续 o 系、GPT-5 及以上推理模型对非默认采样参数会直接 400
 * @param {string} modelName
 * @returns {boolean}
 */
export function isFixedSamplingModel(modelName) {
  const name = String(modelName || '').trim();
  if (!name) return false;
  const gpt = parseGptFamily(name);
  if (gpt) return gpt.version >= 5;
  const oVer = parseOSeriesVersion(name);
  if (oVer !== null) return oVer >= 1;
  return false;
}

/**
 * 模型是否支持 reasoning_effort 档位（UI 是否展示推理强度选择器）
 * - GPT-5 及以上（含 5.x / 6.x 新版）支持；
 * - o 系从 o3 起支持（o1-mini / o1-preview 不接受该参数，整体排除 o1 系）；
 * - Claude 原生用 thinking/effort，但本扩展统一走 OpenAI 兼容 /chat/completions，
 *   中转层可能支持 reasoning_effort；不支持时由 400 兜底剥离并记住该模型；
 * - Gemini 2.5+ 与 Grok：原生参数与 OpenAI 不完全一致，但 OpenAI 兼容中转/网关
 *   可能支持 reasoning_effort；不支持时同样由 400 兜底剥离并记住。
 * @param {string} modelName
 * @returns {boolean}
 */
export function supportsReasoningEffort(modelName) {
  const name = String(modelName || '').trim();
  if (!name) return false;
  const gpt = parseGptFamily(name);
  if (gpt) return gpt.version >= 5;
  const oVer = parseOSeriesVersion(name);
  if (oVer !== null) return oVer >= 3;
  if (/(?:^|[/:])claude[-_.]/i.test(name)) return true;
  if (parseGeminiVersion(name) !== null) return true;
  // Grok 家族（grok-3 / grok-4-fast-reasoning / grok-4.20 等）：通过 OpenAI 兼容中转尝试下发
  if (/(?:^|[/:])grok[-_.]/i.test(name)) return true;
  return false;
}

/**
 * 档位归一化：只接受 low/medium/high，其余（含历史脏值）一律视为未设置
 * @param {string} value
 * @returns {string|null}
 */
export function normalizeReasoningEffort(value) {
  const v = String(value || '').trim().toLowerCase();
  return REASONING_EFFORT_LEVELS.includes(v) ? v : null;
}

// 本扩展生命周期内被上游拒绝过 reasoning_effort 的模型：记住后不再注入，
// 避免「模型名命中能力表但上游不认该参数」时每次调用都多一次 400 往返
const rejectedReasoningModels = new Set();

/**
 * 记录某模型的上游拒绝了 reasoning_effort
 * @param {string} modelName
 */
export function markReasoningRejected(modelName) {
  const name = String(modelName || '').trim();
  if (name) rejectedReasoningModels.add(name);
}

/**
 * 请求体收口：按模型能力收敛所有「与模型强相关」的采样字段（原地修改并返回）。
 * 主循环与辅助调用（chat-client 收口）所有 /chat/completions 请求体发出前都过一遍：
 *   1. 强制默认温度的模型：剔除 temperature/top_p；
 *   2. 同上模型不接受 max_tokens，同语义字段迁移为 max_completion_tokens；
 *   3. 支持档位的模型：注入 reasoning_effort（调用方不传则不下发，跟随模型默认）。
 * @param {Object} body 请求体（需含 model）
 * @param {{reasoningEffort?: string}} [opts]
 * @returns {Object} 同一个 body
 */
export function finalizeModelBody(body, { reasoningEffort } = {}) {
  if (!body) return body;
  if (isFixedSamplingModel(body.model)) {
    delete body.temperature;
    delete body.top_p;
    if (body.max_tokens !== undefined) {
      body.max_completion_tokens = body.max_tokens;
      delete body.max_tokens;
    }
  }
  if (supportsReasoningEffort(body.model)) {
    const effort = normalizeReasoningEffort(reasoningEffort);
    const name = String(body.model || '').trim();
    // 上游已明确拒绝过该参数的模型不再注入（本生命周期内），避免重复 400 往返
    if (effort && !rejectedReasoningModels.has(name)) body.reasoning_effort = effort;
  }
  return body;
}

// 上游「参数级」拒绝的措辞（OpenAI: Unsupported parameter / 部分网关: unknown field / invalid param）
const PARAM_REJECTION_HINTS = ['unsupported', 'not support', 'unknown', 'unrecognized', 'unexpected', 'invalid'];

/**
 * 判断 400 是否属于「上游不认识 reasoning_effort」的参数级拒绝，用于剥离该字段后重试一次。
 * 只认 400 + 正文明确提到 reasoning 的错误：模型名错误、余额不足、内容审核等
 * 同类 400 不在此列，避免把它们重试成双倍延迟。
 * @param {number} status
 * @param {string} errorText
 * @returns {boolean}
 */
export function isReasoningParamRejection(status, errorText) {
  if (status !== 400) return false;
  const text = String(errorText || '').toLowerCase();
  if (!text.includes('reasoning')) return false;
  return PARAM_REJECTION_HINTS.some((hint) => text.includes(hint));
}

/**
 * 迁移旧数据并确保配置状态就绪（幂等，可在多个页面并发调用）
 * @param {{fallbackName?: string}} [opts]
 * @returns {Promise<{profiles: Array, activeProfileId: string, migrated: boolean}>}
 */
export async function ensureProfilesMigrated(opts = {}) {
  let state = await getState();

  if (state.profiles.length === 0) {
    // 用当前扁平键 + 预设模型快照构造初始配置
    const flat = await chrome.storage.local.get([
      'apiBase', 'apiKey', 'modelName', 'customModels', 'deletedPresetModels',
    ]);
    const deletedPresets = Array.isArray(flat.deletedPresetModels) ? flat.deletedPresetModels : [];
    const models = [];
    const indexOf = new Map();
    for (const name of LEGACY_PRESET_MODELS) {
      if (!deletedPresets.includes(name)) {
        indexOf.set(name, models.length);
        models.push({ name, contextWindow: 0 });
      }
    }
    for (const item of normalizeModels(flat.customModels)) {
      if (indexOf.has(item.name)) {
        if (item.contextWindow > 0) models[indexOf.get(item.name)].contextWindow = item.contextWindow;
      } else {
        indexOf.set(item.name, models.length);
        models.push(item);
      }
    }

    const apiBase = flat.apiBase || DEFAULT_API_BASE;
    const now = Date.now();
    const profile = {
      id: LEGACY_PROFILE_ID,
      name: deriveProfileName(apiBase) || opts.fallbackName || 'AI',
      apiBase,
      apiKey: decodeSecret(flat.apiKey) || '',
      modelName: flat.modelName || DEFAULT_MODEL_NAME,
      models,
      createdAt: now,
      updatedAt: now,
    };

    // 二次读取防并发双写：另一端已写入则直接采用
    const recheck = await getState();
    if (recheck.profiles.length > 0) {
      return repairActiveId(recheck);
    }

    await chrome.storage.local.set({
      [PROFILES_KEY]: _encodeProfiles([profile]),
      [ACTIVE_PROFILE_KEY]: profile.id,
      // 同步扁平键：迁移后 customModels 即配置的完整模型列表（投影保持一致）
      customModels: models,
    });
    return { profiles: [profile], activeProfileId: profile.id, migrated: true };
  }

  return repairActiveId(state);
}

/**
 * 修复 activeProfileId 缺失/失效的情况
 */
async function repairActiveId(state) {
  const valid = state.profiles.some(p => p.id === state.activeProfileId);
  if (valid) return { ...state, migrated: false };
  const activeProfileId = state.profiles[0].id;
  await chrome.storage.local.set({ [ACTIVE_PROFILE_KEY]: activeProfileId });
  return { profiles: state.profiles, activeProfileId, migrated: false };
}

/**
 * 切换激活配置：把配置字段同步回扁平键（立即生效）
 * @param {string} id
 * @returns {Promise<object|null>} 切换后的配置对象
 */
export async function applyProfile(id) {
  const state = await getState();
  const profile = state.profiles.find(p => p.id === id);
  if (!profile) return null;

  await chrome.storage.local.set({
    apiBase: profile.apiBase || DEFAULT_API_BASE,
    apiKey: encodeSecret(profile.apiKey) || '',
    modelName: profile.modelName || DEFAULT_MODEL_NAME,
    customModels: normalizeModels(profile.models),
    [ACTIVE_PROFILE_KEY]: profile.id,
  });
  return profile;
}

/**
 * 切换激活配置并指定选中模型（单次写入，避免中间态触发 storage 监听把助手模型覆盖成配置默认模型）。
 * 用于「切换到绑定了跨厂商模型的助手」时联动切厂商 + 模型。
 * @param {string} id 目标配置 id
 * @param {string} [modelName] 为空时回退到配置默认模型
 * @returns {Promise<object|null>}
 */
export async function applyProfileWithModel(id, modelName) {
  const state = await getState();
  const profile = state.profiles.find(p => p.id === id);
  if (!profile) return null;
  await chrome.storage.local.set({
    apiBase: profile.apiBase || DEFAULT_API_BASE,
    apiKey: encodeSecret(profile.apiKey) || '',
    modelName: modelName || profile.modelName || DEFAULT_MODEL_NAME,
    customModels: normalizeModels(profile.models),
    [ACTIVE_PROFILE_KEY]: profile.id,
  });
  return profile;
}

/**
 * 更新激活配置的字段（如保存配置时同步地址/Key/模型名/模型列表）
 * @param {object} patch - 允许的字段：name/apiBase/apiKey/modelName/models
 * @returns {Promise<object|null>} 更新后的配置对象
 */
export async function updateActiveProfile(patch) {
  const state = await getState();
  const profile = state.profiles.find(p => p.id === state.activeProfileId);
  if (!profile) return null;

  const next = {
    ...profile,
    updatedAt: Date.now(),
  };
  if (patch.name !== undefined) next.name = String(patch.name).trim() || profile.name;
  if (patch.apiBase !== undefined) next.apiBase = patch.apiBase;
  if (patch.apiKey !== undefined) next.apiKey = patch.apiKey;
  if (patch.modelName !== undefined) next.modelName = patch.modelName;
  if (patch.models !== undefined) next.models = normalizeModels(patch.models);

  const profiles = state.profiles.map(p => (p.id === profile.id ? next : p));
  await chrome.storage.local.set({ [PROFILES_KEY]: _encodeProfiles(profiles) });
  return next;
}

/**
 * 同步激活配置的模型列表（模型增删改后调用）
 * @param {Array} models
 */
export function syncActiveProfileModels(models) {
  return updateActiveProfile({ models });
}

/**
 * 同步激活配置的选中模型（切换模型时调用）
 * @param {string} modelName
 */
export function updateActiveProfileModelName(modelName) {
  return updateActiveProfile({ modelName });
}

/**
 * 新建配置
 * @param {object} data - {name, apiBase, apiKey, modelName, models}
 * @param {{activate?: boolean}} [opts]
 * @returns {Promise<object>} 新配置对象
 */
export async function createProfile(data = {}, opts = {}) {
  const state = await getState();
  const now = Date.now();
  const profile = {
    id: generateId(),
    name: String(data.name || '').trim() || deriveProfileName(data.apiBase) || 'AI',
    apiBase: data.apiBase !== undefined ? data.apiBase : DEFAULT_API_BASE,
    apiKey: data.apiKey || '',
    modelName: data.modelName || DEFAULT_MODEL_NAME,
    models: normalizeModels(data.models),
    createdAt: now,
    updatedAt: now,
  };

  const profiles = [...state.profiles, profile];
  const payload = { [PROFILES_KEY]: _encodeProfiles(profiles) };
  if (opts.activate !== false) {
    payload[ACTIVE_PROFILE_KEY] = profile.id;
    payload.apiBase = profile.apiBase || DEFAULT_API_BASE;
    payload.apiKey = encodeSecret(profile.apiKey) || '';
    payload.modelName = profile.modelName;
    payload.customModels = profile.models;
  }
  await chrome.storage.local.set(payload);
  return profile;
}

/**
 * 重命名配置
 * @param {string} id
 * @param {string} name
 * @returns {Promise<boolean>} 是否重命名成功
 */
export async function renameProfile(id, name) {
  const newName = String(name || '').trim();
  if (!newName) return false;
  const state = await getState();
  const target = state.profiles.find(p => p.id === id);
  if (!target) return false;

  const profiles = state.profiles.map(p => (
    p.id === id ? { ...p, name: newName, updatedAt: Date.now() } : p
  ));
  await chrome.storage.local.set({ [PROFILES_KEY]: _encodeProfiles(profiles) });
  return true;
}

/**
 * 删除配置（至少保留一个；删除激活项时自动激活剩余第一个并同步扁平键）
 * @param {string} id
 * @returns {Promise<{deleted: boolean, reason?: string, activeProfileId: string, nextActive?: object|null}>}
 */
export async function deleteProfile(id) {
  const state = await getState();
  if (state.profiles.length <= 1) {
    return { deleted: false, reason: 'last', activeProfileId: state.activeProfileId };
  }
  const target = state.profiles.find(p => p.id === id);
  if (!target) {
    return { deleted: false, reason: 'not-found', activeProfileId: state.activeProfileId };
  }

  const profiles = state.profiles.filter(p => p.id !== id);
  let activeProfileId = state.activeProfileId;
  let nextActive = null;
  if (activeProfileId === id) {
    activeProfileId = profiles[0].id;
    nextActive = profiles[0];
  }

  const payload = { [PROFILES_KEY]: _encodeProfiles(profiles), [ACTIVE_PROFILE_KEY]: activeProfileId };
  if (nextActive) {
    payload.apiBase = nextActive.apiBase || DEFAULT_API_BASE;
    payload.apiKey = encodeSecret(nextActive.apiKey) || '';
    payload.modelName = nextActive.modelName || DEFAULT_MODEL_NAME;
    payload.customModels = normalizeModels(nextActive.models);
  }
  await chrome.storage.local.set(payload);
  return { deleted: true, activeProfileId, nextActive };
}

/**
 * 判断是否为“空白默认配置”（自动迁移生成、从未被用户配置过）
 */
function isPristineDefault(p) {
  return !!p
    && !p.apiKey
    && (!p.apiBase || p.apiBase === DEFAULT_API_BASE)
    && (!p.modelName || p.modelName === DEFAULT_MODEL_NAME);
}

/**
 * 导入合并用：按 id 对齐合并厂商配置
 * - 新 id：追加
 * - 同 id：文件条目 updatedAt 较新则覆盖，否则忽略（保留本机）；
 *   例外：本机条目为空白默认配置时不阻挡同 id 导入（新环境迁移场景）
 * - 无 id 的条目：无法对齐，跳过
 * @param {Array} localProfiles - 本机现有配置
 * @param {Array} incomingProfiles - 导入文件中的配置
 * @returns {Array} 合并后的配置列表（不修改原数组）
 */
export function mergeProfiles(localProfiles, incomingProfiles) {
  const merged = Array.isArray(localProfiles) ? localProfiles.map(p => ({ ...p })) : [];
  if (!Array.isArray(incomingProfiles)) return merged;

  for (const inc of incomingProfiles) {
    if (!inc || !inc.id) continue;
    const idx = merged.findIndex(p => p.id === inc.id);
    if (idx === -1) {
      merged.push({ ...inc });
      continue;
    }
    const fileTs = Number(inc.updatedAt) || 0;
    const localTs = Number(merged[idx].updatedAt) || 0;
    if (fileTs > localTs || isPristineDefault(merged[idx])) {
      const next = { ...inc };
      // 不含密钥导出时文件 apiKey 为空：继承本机密钥，避免误清
      if (!next.apiKey && merged[idx].apiKey) next.apiKey = merged[idx].apiKey;
      merged[idx] = next;
    }
    // 文件条目不更新（老文件）：忽略，保留本机
  }
  return merged;
}

/**
 * 导出用：剥离配置中的密钥
 * @param {Array} profiles
 * @returns {Array}
 */
export function stripProfileSecrets(profiles) {
  if (!Array.isArray(profiles)) return [];
  return profiles.map(p => ({ ...p, apiKey: '' }));
}
