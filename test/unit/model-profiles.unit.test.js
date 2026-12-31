// @vitest-environment jsdom
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  getState,
  getActiveProfile,
  isModelInProfile,
  resolveAgentProviderFromState,
  isFixedSamplingModel,
  supportsReasoningEffort,
  isDeepSeekModel,
  isKimiK3Model,
  getReasoningEffortLevels,
  getDefaultReasoningEffort,
  resolveReasoningLevel,
  requiresReasoningContentHistory,
  finalizeModelBody,
  isReasoningParamRejection,
  attachReasoningContentToHistory,
  ensureProfilesMigrated,
  applyProfile,
  updateActiveProfile,
  syncActiveProfileModels,
  updateActiveProfileModelName,
  createProfile,
  renameProfile,
  deleteProfile,
  stripProfileSecrets,
  mergeProfiles,
  deriveProfileName,
  getHostFromApiBase,
  normalizeModels,
  compareByName,
  DEFAULT_API_BASE,
  DEFAULT_MODEL_NAME,
} from '../../src/shared/model-profiles.js';
import { decodeSecret } from '../../src/shared/secret.js';

const LEGACY_ID = 'profile-legacy-default';

// ===== chrome.storage.local 内存 mock =====
let store = {};

function mockStorage(initial = {}) {
  store = { ...initial };
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: (keys) => {
          const list = Array.isArray(keys) ? keys : Object.keys(store);
          const result = {};
          for (const k of list) {
            if (store[k] !== undefined) result[k] = store[k];
          }
          return Promise.resolve(result);
        },
        set: (obj) => {
          Object.assign(store, obj);
          return Promise.resolve();
        },
      },
    },
  });
}

beforeEach(() => {
  mockStorage();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ensureProfilesMigrated（迁移）', () => {
  test('无配置时用扁平键 + 预设快照 + customModels 构造初始配置', async () => {
    mockStorage({
      apiBase: 'https://api.moonshot.cn/v1',
      apiKey: 'sk-1',
      modelName: 'kimi-k2',
      customModels: ['kimi-k2', { name: 'deepseek-v4-pro', contextWindow: 128000 }],
    });

    const result = await ensureProfilesMigrated();

    expect(result.migrated).toBe(true);
    expect(result.profiles).toHaveLength(1);
    const profile = result.profiles[0];
    expect(profile.id).toBe(LEGACY_ID);
    expect(profile.name).toBe('Moonshot');
    expect(profile.apiBase).toBe('https://api.moonshot.cn/v1');
    expect(profile.apiKey).toBe('sk-1');
    expect(profile.modelName).toBe('kimi-k2');
    // 预设快照 + 自定义模型合并（预设原有项保留 contextWindow 覆盖）
    expect(profile.models).toEqual([
      { name: 'deepseek-v4-pro', contextWindow: 128000 },
      { name: 'deepseek-v4-flash', contextWindow: 0 },
      { name: 'kimi-k2', contextWindow: 0 },
    ]);
    expect(store.activeProfileId).toBe(LEGACY_ID);
    // 扁平 customModels 已同步为完整列表（投影一致）
    expect(store.customModels).toEqual(profile.models);
  });

  test('消费 deletedPresetModels（被删预设不进入快照）', async () => {
    mockStorage({
      apiBase: 'https://api.openai.com/v1',
      customModels: [{ name: 'gpt-4o', contextWindow: 128000 }],
      deletedPresetModels: ['deepseek-v4-flash'],
    });

    const result = await ensureProfilesMigrated();

    expect(result.profiles[0].name).toBe('OpenAI');
    expect(result.profiles[0].models).toEqual([
      { name: 'deepseek-v4-pro', contextWindow: 0 },
      { name: 'gpt-4o', contextWindow: 128000 },
    ]);
  });

  test('幂等：二次调用不重复创建（migrated=false）', async () => {
    mockStorage({ apiKey: 'k' });

    const first = await ensureProfilesMigrated();
    const second = await ensureProfilesMigrated();

    expect(second.migrated).toBe(false);
    expect(second.profiles).toHaveLength(1);
    expect(second.profiles[0].id).toBe(first.profiles[0].id);
  });

  test('activeProfileId 缺失/失效时修复为第一个', async () => {
    mockStorage({
      modelProfiles: [{ id: 'a', name: 'A', apiBase: DEFAULT_API_BASE, models: [] }],
      activeProfileId: 'missing',
    });

    const result = await ensureProfilesMigrated();

    expect(result.activeProfileId).toBe('a');
    expect(store.activeProfileId).toBe('a');
  });

  test('无扁平键时使用默认地址与模型名', async () => {
    const result = await ensureProfilesMigrated();

    expect(result.profiles[0].apiBase).toBe(DEFAULT_API_BASE);
    expect(result.profiles[0].modelName).toBe(DEFAULT_MODEL_NAME);
  });
});

describe('applyProfile（切换即同步扁平键）', () => {
  test('切换配置把字段写回扁平键并更新 activeProfileId', async () => {
    const p1 = await createProfile({
      name: 'A',
      apiBase: 'https://api.deepseek.com',
      apiKey: 'sk-a',
      modelName: 'm-a',
      models: [{ name: 'm-a', contextWindow: 1000 }],
    });
    await createProfile({
      name: 'B',
      apiBase: 'https://api.openai.com/v1',
      apiKey: 'sk-b',
      modelName: 'm-b',
      models: [{ name: 'm-b', contextWindow: 2000 }],
    });

    const switched = await applyProfile(p1.id);

    expect(switched.id).toBe(p1.id);
    expect(store.apiBase).toBe('https://api.deepseek.com');
    expect(decodeSecret(store.apiKey)).toBe('sk-a');
    expect(store.modelName).toBe('m-a');
    expect(store.customModels).toEqual([{ name: 'm-a', contextWindow: 1000 }]);
    expect(store.activeProfileId).toBe(p1.id);
  });

  test('未知 id 返回 null 且不改变存储', async () => {
    mockStorage({ apiBase: 'https://api.deepseek.com', apiKey: 'k' });

    const result = await applyProfile('nope');

    expect(result).toBeNull();
    expect(store.apiBase).toBe('https://api.deepseek.com');
    expect(store.activeProfileId).toBeUndefined();
  });
});

describe('updateActiveProfile / 同步函数', () => {
  test('只更新激活项，其他配置不受影响', async () => {
    const p1 = await createProfile({ name: 'A', apiBase: 'https://a.com', models: [] }, { activate: false });
    const p2 = await createProfile({ name: 'B', apiBase: 'https://b.com', models: [] });

    await syncActiveProfileModels([{ name: 'm1', contextWindow: 0 }]);
    await updateActiveProfileModelName('m1');
    await updateActiveProfile({ apiKey: 'sk-new' });

    const a = store.modelProfiles.find(p => p.id === p1.id);
    const b = store.modelProfiles.find(p => p.id === p2.id);
    expect(a.models).toEqual([]);
    expect(a.modelName).toBe(DEFAULT_MODEL_NAME);
    expect(b.models).toEqual([{ name: 'm1', contextWindow: 0 }]);
    expect(b.modelName).toBe('m1');
    expect(decodeSecret(b.apiKey)).toBe('sk-new');
  });

  test('getActiveProfile 返回激活项', async () => {
    const p = await createProfile({ name: 'A' });

    const active = await getActiveProfile();

    expect(active.id).toBe(p.id);
    const state = await getState();
    expect(state.profiles).toHaveLength(1);
  });
});

describe('deleteProfile（删除保护与自动切换）', () => {
  test('不可删除最后一个配置', async () => {
    const p1 = await createProfile({ name: 'A' });

    const result = await deleteProfile(p1.id);

    expect(result).toMatchObject({ deleted: false, reason: 'last' });
    expect(store.modelProfiles).toHaveLength(1);
  });

  test('删除激活项后自动激活剩余第一个并同步扁平键', async () => {
    const p1 = await createProfile({
      name: 'A',
      apiBase: 'https://a.com',
      apiKey: 'k-a',
      modelName: 'ma',
      models: [{ name: 'ma', contextWindow: 0 }],
    }, { activate: false });
    const p2 = await createProfile({
      name: 'B',
      apiBase: 'https://b.com',
      apiKey: 'k-b',
      modelName: 'mb',
      models: [{ name: 'mb', contextWindow: 0 }],
    });

    const result = await deleteProfile(p2.id);

    expect(result.deleted).toBe(true);
    expect(result.activeProfileId).toBe(p1.id);
    expect(store.activeProfileId).toBe(p1.id);
    expect(store.apiBase).toBe('https://a.com');
    expect(decodeSecret(store.apiKey)).toBe('k-a');
    expect(store.modelName).toBe('ma');
    expect(store.customModels).toEqual([{ name: 'ma', contextWindow: 0 }]);
  });

  test('删除非激活项不改变扁平键', async () => {
    const p1 = await createProfile({ name: 'A', apiBase: 'https://a.com', models: [] }, { activate: false });
    const p2 = await createProfile({ name: 'B', apiBase: 'https://b.com', models: [] });

    const result = await deleteProfile(p1.id);

    expect(result.deleted).toBe(true);
    expect(result.activeProfileId).toBe(p2.id);
    expect(store.apiBase).toBe('https://b.com');
  });
});

describe('renameProfile', () => {
  test('重命名成功 / 空名与未知 id 返回 false', async () => {
    const p1 = await createProfile({ name: 'A' });

    expect(await renameProfile(p1.id, '  B  ')).toBe(true);
    expect(store.modelProfiles[0].name).toBe('B');
    expect(await renameProfile(p1.id, '   ')).toBe(false);
    expect(await renameProfile('nope', 'C')).toBe(false);
  });
});

describe('stripProfileSecrets', () => {
  test('逐配置剥离 apiKey 且不修改原数组', () => {
    const profiles = [{ id: 'a', name: 'A', apiKey: 'sk-1' }, { id: 'b', name: 'B', apiKey: 'sk-2' }];

    const stripped = stripProfileSecrets(profiles);

    expect(stripped[0].apiKey).toBe('');
    expect(stripped[1].apiKey).toBe('');
    expect(profiles[0].apiKey).toBe('sk-1');
    expect(stripProfileSecrets(null)).toEqual([]);
  });
});

describe('mergeProfiles（导入合并）', () => {
  const local = [
    { id: 'a', name: 'A', apiKey: 'sk-local-a', updatedAt: 100 },
    { id: 'b', name: 'B', apiKey: 'sk-local-b', updatedAt: 200 },
  ];

  test('新 id 追加；同 id 较新覆盖；较旧忽略', () => {
    const merged = mergeProfiles(local, [
      { id: 'b', name: 'B-new', apiKey: 'sk-file-b', updatedAt: 300 },
      { id: 'a', name: 'A-old', apiKey: 'sk-file-a', updatedAt: 50 },
      { id: 'c', name: 'C', apiKey: 'sk-file-c', updatedAt: 10 },
    ]);

    expect(merged.map(p => p.name)).toEqual(['A', 'B-new', 'C']);
    expect(merged.find(p => p.id === 'a').name).toBe('A');
  });

  test('同 id 覆盖时文件 apiKey 为空则继承本机密钥（不含密钥导出）', () => {
    const merged = mergeProfiles(local, [
      { id: 'b', name: 'B-new', apiKey: '', updatedAt: 300 },
    ]);

    expect(merged.find(p => p.id === 'b').apiKey).toBe('sk-local-b');
  });

  test('本机为空白默认配置时不阻挡同 id 导入（新环境迁移场景）', () => {
    const merged = mergeProfiles(
      [{ id: LEGACY_ID, name: 'DeepSeek', apiBase: DEFAULT_API_BASE, apiKey: '', modelName: DEFAULT_MODEL_NAME, updatedAt: 999 }],
      [{ id: LEGACY_ID, name: '我的中转', apiBase: 'https://my.proxy.com/v1', apiKey: 'sk-x', modelName: 'gpt-4o', updatedAt: 10 }],
    );

    expect(merged[0].name).toBe('我的中转');
    expect(merged[0].apiBase).toBe('https://my.proxy.com/v1');
  });

  test('无 id 条目跳过；空/非法输入容错；不修改原数组', () => {
    const merged = mergeProfiles(local, [{ name: 'no-id' }, null]);

    expect(merged).toHaveLength(2);
    expect(mergeProfiles(null, null)).toEqual([]);
    expect(local[0].name).toBe('A');
  });
});

describe('工具函数', () => {
  test('deriveProfileName：预设域名映射与未知域名回退', () => {
    expect(deriveProfileName('https://api.deepseek.com')).toBe('DeepSeek');
    expect(deriveProfileName('https://api.openai.com/v1')).toBe('OpenAI');
    expect(deriveProfileName('https://dashscope.aliyuncs.com/compatible-mode/v1')).toBe('阿里云百炼');
    expect(deriveProfileName('https://my.proxy.example.com/v1')).toBe('my.proxy.example.com');
    expect(deriveProfileName('')).toBe('');
  });

  test('getHostFromApiBase：合法 URL 与非法输入', () => {
    expect(getHostFromApiBase('https://api.deepseek.com/v1')).toBe('api.deepseek.com');
    expect(getHostFromApiBase('')).toBe('');
  });

  test('normalizeModels：字符串/对象混合与非法项过滤', () => {
    expect(normalizeModels(['a', { name: 'b', contextWindow: 5 }, null, {}, ''])).toEqual([
      { name: 'a', contextWindow: 0 },
      { name: 'b', contextWindow: 5 },
    ]);
    expect(normalizeModels('not-array')).toEqual([]);
  });

  test('compareByName：不区分大小写字母序，中文按拼音（排在英文前后均按拼音校准）', () => {
    const list = ['openai', 'DeepSeek', '阿里云百炼', 'deepseek-v4-pro', 'GLM-5'];
    expect([...list].sort(compareByName)).toEqual([
      '阿里云百炼',
      'DeepSeek',
      'deepseek-v4-pro',
      'GLM-5',
      'openai',
    ]);
  });

  test('compareByName：大小写混排与前缀短名优先，非法输入容错', () => {
    expect(['b-model', 'A-Model', 'a-model-x'].sort(compareByName)).toEqual(['A-Model', 'a-model-x', 'b-model']);
    expect(compareByName(undefined, 'x')).toBeLessThan(0);
    expect(compareByName('x', null)).toBeGreaterThan(0);
  });
});

describe('isModelInProfile（模型与配置一致性校验）', () => {
  const profile = {
    id: 'p1',
    name: 'A',
    modelName: 'm-default',
    models: [{ name: 'm-a', contextWindow: 0 }, { name: 'm-b', contextWindow: 8 }],
  };

  test('命中选择的模型名或列表内模型均通过', () => {
    expect(isModelInProfile('m-default', profile)).toBe(true);
    expect(isModelInProfile('m-a', profile)).toBe(true);
    expect(isModelInProfile('m-b', profile)).toBe(true);
  });

  test('不在配置内（如旧厂商的历史模型名）返回 false', () => {
    expect(isModelInProfile('deepseek-flash', profile)).toBe(false);
  });

  test('兼容字符串格式模型列表（旧数据）', () => {
    expect(isModelInProfile('legacy', { modelName: 'x', models: ['legacy'] })).toBe(true);
  });

  test('空输入安全返回 false', () => {
    expect(isModelInProfile(null, profile)).toBe(false);
    expect(isModelInProfile('m-a', null)).toBe(false);
    expect(isModelInProfile('m-a', {})).toBe(false);
    expect(isModelInProfile('m-a', undefined)).toBe(false);
  });
});

describe('resolveAgentProviderFromState（助手厂商解析 / 旧助手兼容）', () => {
  const state = {
    activeProfileId: 'p-active',
    profiles: [
      { id: 'p-active', name: '当前厂商', apiBase: 'https://active', apiKey: 'ka', modelName: 'active-model', models: [] },
      { id: 'p-old', name: '老厂商', apiBase: 'https://old', apiKey: 'ko', modelName: 'old-default', models: [{ name: 'old-model' }] },
      { id: 'p-dup1', name: 'D1', modelName: 'shared', models: [{ name: 'shared-model' }] },
      { id: 'p-dup2', name: 'D2', modelName: 'shared', models: [{ name: 'shared-model' }] },
    ],
  };

  test('助手显式绑定厂商时优先使用绑定厂商', () => {
    const r = resolveAgentProviderFromState(state, { providerProfileId: 'p-old', model: 'active-model' });
    expect(r.profileId).toBe('p-old');
    expect(r.fallbackToActive).toBe(false);
  });

  test('旧助手未绑定厂商：默认沿用当前激活厂商并保留原模型', () => {
    const r = resolveAgentProviderFromState(state, { model: 'active-model' });
    expect(r.profileId).toBe('p-active');
    expect(r.fallbackToActive).toBe(true);
  });

  test('旧助手未绑定厂商且激活厂商无此模型：唯一匹配到其它厂商时补齐', () => {
    const r = resolveAgentProviderFromState(state, { model: 'old-model' });
    expect(r.profileId).toBe('p-old');
    expect(r.fallbackToActive).toBe(false);
  });

  test('多个厂商包含同名模型时回落当前激活厂商兜底', () => {
    const r = resolveAgentProviderFromState(state, { model: 'shared-model' });
    expect(r.profileId).toBe('p-active');
    expect(r.fallbackToActive).toBe(true);
  });

  test('完全匹配不到模型时回落当前激活厂商', () => {
    const r = resolveAgentProviderFromState(state, { model: 'unknown-model' });
    expect(r.profileId).toBe('p-active');
    expect(r.fallbackToActive).toBe(true);
  });

  test('显式绑定厂商已删除时回落到旧助手兜底逻辑', () => {
    const r = resolveAgentProviderFromState(state, { providerProfileId: 'p-gone', model: 'old-model' });
    expect(r.profileId).toBe('p-old');
    expect(r.fallbackToActive).toBe(false);
  });
});

describe('模型能力识别（家族 + 版本号，不写死具体型号）', () => {
  test('GPT-5 / 5.x / 6.x 新版本自动支持推理强度与固定采样', () => {
    for (const name of [
      'gpt-5', 'gpt-5-mini', 'gpt-5.1', 'gpt-5.6',
      'gpt-6', 'gpt-6.2', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.3-astra',
      'openai/gpt-6.3-astra', 'azure/gpt-5.2-2026',
    ]) {
      expect(supportsReasoningEffort(name), name).toBe(true);
      expect(isFixedSamplingModel(name), name).toBe(true);
    }
  });

  test('GPT-5 以下的旧模型与 chat 变体不纳入', () => {
    for (const name of ['gpt-4o', 'gpt-4.1', 'gpt-5-chat-latest', 'gpt-5.2-chat', 'chatgpt-4o-latest']) {
      expect(supportsReasoningEffort(name), name).toBe(false);
      expect(isFixedSamplingModel(name), name).toBe(false);
    }
  });

  test('o 系：o1 固定采样但不支持 reasoning_effort，o3 起两者都支持', () => {
    expect(isFixedSamplingModel('o1')).toBe(true);
    expect(isFixedSamplingModel('o1-mini')).toBe(true);
    expect(supportsReasoningEffort('o1')).toBe(false);
    expect(supportsReasoningEffort('o1-preview')).toBe(false);
    for (const name of ['o3', 'o3-mini', 'o4-mini', 'o5', 'openai/o3-deep-research']) {
      expect(supportsReasoningEffort(name), name).toBe(true);
      expect(isFixedSamplingModel(name), name).toBe(true);
    }
  });

  test('Claude 最新代系纳入推理强度识别（是否真正生效由 400 兜底决定）', () => {
    for (const name of [
      'claude-opus-4-8', 'claude-sonnet-5-5', 'claude-opus-5-6',
      'claude-fable-5-2', 'anthropic/claude-sonnet-5-5',
    ]) {
      expect(supportsReasoningEffort(name), name).toBe(true);
      expect(isFixedSamplingModel(name), name).toBe(false);
    }
  });

  test('Gemini 2.5+ 与 Grok 家族纳入推理强度识别（不改变固定采样判断）', () => {
    for (const name of [
      'gemini-2.5-pro', 'gemini-3-pro', 'google/gemini-3.1-flash',
      'models/gemini-2.5-flash', 'grok-3', 'grok-4', 'grok-4-fast-reasoning',
      'grok-4.20', 'xai/grok-4.1-fast-reasoning', 'grok-5',
    ]) {
      expect(supportsReasoningEffort(name), name).toBe(true);
      expect(isFixedSamplingModel(name), name).toBe(false);
    }
    expect(supportsReasoningEffort('gemini-1.5-pro')).toBe(false);
    expect(supportsReasoningEffort('gemini-2.0-flash')).toBe(false);
  });

  test('resolveReasoningLevel：非法/跨模型遗留档位回落到模型默认档位，保证始终有选中项', () => {
    // 请求值合法：原样使用
    expect(resolveReasoningLevel('gpt-5', 'high')).toBe('high');
    // 无固定默认记录的模型（GPT/Gemini/Claude/Grok）：跨模型遗留 max / 旧 off 兜底取「中」
    expect(resolveReasoningLevel('gpt-5', 'max')).toBe('medium');
    expect(resolveReasoningLevel('gemini-2.5-pro', 'off')).toBe('medium');
    expect(resolveReasoningLevel('grok-4', '')).toBe('medium');
    // 有固定默认的模型：回落到各自默认档位
    expect(resolveReasoningLevel('deepseek-v4-pro', 'off')).toBe('high');
    expect(resolveReasoningLevel('kimi-k3.1-pro', 'medium')).toBe('max');
    expect(resolveReasoningLevel('glm-5.2', 'low')).toBe('max');
    // 不支持推理强度的模型返回空串
    expect(resolveReasoningLevel('gpt-4o', 'high')).toBe('');
    expect(resolveReasoningLevel('', 'medium')).toBe('');
  });

  test('DeepSeek 纳入推理强度识别并使用专属三档（不提供关闭思考）', () => {
    for (const name of ['deepseek-v4-pro', 'deepseek-flash', 'DeepSeek-V3.2', 'deepseek/deepseek-v4-pro']) {
      expect(isDeepSeekModel(name), name).toBe(true);
      expect(supportsReasoningEffort(name), name).toBe(true);
      expect(isFixedSamplingModel(name), name).toBe(false);
      expect(getReasoningEffortLevels(name)).toEqual(['low', 'high', 'max']);
    }
    expect(isDeepSeekModel('qwen-max')).toBe(false);
    expect(isDeepSeekModel('deepseek')).toBe(false);
    expect(getReasoningEffortLevels('gpt-5')).toEqual(['low', 'medium', 'high']);
  });

  test('DeepSeek 请求体：未设置不下发新参数，medium 归并为 high，off 不再关闭思考，思考时剔除温度', () => {
    const base = () => ({ model: 'deepseek-flash', temperature: 0.6, top_p: 0.9, messages: [] });

    // 未设置档位：不下发 thinking/reasoning_effort（默认即思考），温度不生效仍剔除，避免辅助调用新增不兼容参数
    let body = finalizeModelBody(base(), {});
    expect(body.thinking).toBeUndefined();
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.temperature).toBeUndefined();
    expect(body.top_p).toBeUndefined();

    // 选 high：下发 enabled + high
    body = finalizeModelBody(base(), { reasoningEffort: 'high' });
    expect(body.thinking).toEqual({ type: 'enabled' });
    expect(body.reasoning_effort).toBe('high');

    // 选 max：原样下发
    body = finalizeModelBody(base(), { reasoningEffort: 'max' });
    expect(body.reasoning_effort).toBe('max');

    // 旧值 / 助手级 medium 按官方映射归并为 high
    body = finalizeModelBody(base(), { reasoningEffort: 'medium' });
    expect(body.thinking).toEqual({ type: 'enabled' });
    expect(body.reasoning_effort).toBe('high');

    // 历史遗留 off：视为未设置，不再下发 disabled（思考模式始终开启），温度仍剔除
    body = finalizeModelBody(base(), { reasoningEffort: 'off' });
    expect(body.thinking).toBeUndefined();
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.temperature).toBeUndefined();
    expect(body.top_p).toBeUndefined();

    // 非 DeepSeek 模型不受影响；通用模型非法/跨模型遗留档位下发与界面一致的兜底档位
    body = finalizeModelBody({ model: 'grok-4', temperature: 0.6, messages: [] }, { reasoningEffort: 'high' });
    expect(body.reasoning_effort).toBe('high');
    expect(body.thinking).toBeUndefined();
    expect(body.temperature).toBe(0.6);
    body = finalizeModelBody({ model: 'grok-4', messages: [] }, { reasoningEffort: 'max' });
    expect(body.reasoning_effort).toBe('medium');
    // 调用方未传档位（辅助调用）时不下发，跟随服务端默认
    body = finalizeModelBody({ model: 'grok-4', messages: [] }, {});
    expect(body.reasoning_effort).toBeUndefined();
  });

  test('400 参数级拒绝判定：仅匹配参数名本身，不误伤 reasoning_content 缺失', () => {
    expect(isReasoningParamRejection(400, "Unsupported parameter: 'reasoning_effort'")).toBe(true);
    expect(isReasoningParamRejection(400, 'Unrecognized request argument supplied: thinking')).toBe(true);
    expect(isReasoningParamRejection(400, '不支持的参数: thinking')).toBe(true);
    expect(isReasoningParamRejection(400, '未知参数 reasoning_effort')).toBe(true);
    expect(isReasoningParamRejection(400, 'Missing `reasoning_content` field in the assistant message at message index 2')).toBe(false);
    expect(isReasoningParamRejection(401, 'unsupported reasoning_effort')).toBe(false);
  });

  test('DeepSeek 档位别名按官方映射表归并（minimal→low、xhigh→high、ultra→max）', () => {
    const mk = () => ({ model: 'deepseek-flash', messages: [] });
    expect(finalizeModelBody(mk(), { reasoningEffort: 'minimal' }).reasoning_effort).toBe('low');
    expect(finalizeModelBody(mk(), { reasoningEffort: 'xhigh' }).reasoning_effort).toBe('high');
    expect(finalizeModelBody(mk(), { reasoningEffort: 'ultra' }).reasoning_effort).toBe('max');
  });

  test('DeepSeek 思考模式带 tools：为缺失 reasoning_content 的历史 assistant 补齐空串且不删已有空串', () => {
    const mk = () => ({
      model: 'deepseek-flash',
      tools: [{ type: 'function', function: { name: 'plan_task' } }],
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'a' },
        { role: 'assistant', content: 'b', reasoning_content: '' },
        { role: 'assistant', content: 'c', reasoning_content: 'thought' },
      ],
    });

    const body = finalizeModelBody(mk(), { reasoningEffort: 'high' });
    expect(body.messages[0].reasoning_content).toBeUndefined();
    expect(body.messages[1].reasoning_content).toBe('');
    expect(body.messages[2].reasoning_content).toBe('');
    expect(body.messages[3].reasoning_content).toBe('thought');

    // 不带 tools：没有回传要求，不注入多余字段
    const noTools = mk();
    delete noTools.tools;
    expect(finalizeModelBody(noTools, { reasoningEffort: 'high' }).messages[1].reasoning_content).toBeUndefined();

    // 历史遗留 off：视为未设置，思考仍默认开启，带 tools 仍需回填 reasoning_content
    expect(finalizeModelBody(mk(), { reasoningEffort: 'off' }).messages[1].reasoning_content).toBe('');
  });

  test('历史 reasoning_content 回填：仅映射 assistant 且不覆盖已有字段', () => {
    const messages = [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello', reasoningContent: 'think' },
      { role: 'assistant', content: 'x', reasoningContent: 'think2', reasoning_content: 'already' },
      { role: 'assistant', content: 'no-think' },
    ];
    const mapped = attachReasoningContentToHistory(messages);
    expect(mapped[1].reasoning_content).toBe('think');
    expect(mapped[2].reasoning_content).toBe('already');
    expect(mapped[3].reasoning_content).toBeUndefined();
    expect(mapped[0].reasoning_content).toBeUndefined();
  });

  test('Kimi K3 系列：支持 reasoning_effort（无 thinking 字段）、温度固定、默认 max', () => {
    for (const name of ['kimi-k3', 'kimi-k3.1-pro', 'moonshot/kimi-k3.1-pro-highspeed']) {
      expect(isKimiK3Model(name), name).toBe(true);
      expect(supportsReasoningEffort(name), name).toBe(true);
      expect(isFixedSamplingModel(name), name).toBe(true);
      expect(getReasoningEffortLevels(name), name).toEqual(['low', 'high', 'max']);
      expect(getDefaultReasoningEffort(name), name).toBe('max');
    }
    // K3.2-flash 同样只暴露三档（不收窄默认状态造成的意外中档）
    expect(getReasoningEffortLevels('kimi-k3.2-flash')).toEqual(['low', 'high', 'max']);
    // K2 系列不支持 reasoning_effort，但 K2.5+ 温度固定
    expect(supportsReasoningEffort('kimi-k2.6')).toBe(false);
    expect(supportsReasoningEffort('kimi-k2.7-code')).toBe(false);
    expect(isFixedSamplingModel('kimi-k2.6')).toBe(true);
    expect(isFixedSamplingModel('kimi-k2.7-code')).toBe(true);
    expect(requiresReasoningContentHistory('kimi-k3.1-pro')).toBe(true);
    expect(requiresReasoningContentHistory('kimi-k2.7-code')).toBe(true);
    expect(requiresReasoningContentHistory('kimi-k2.6')).toBe(false);
  });

  test('Kimi 请求体：剔除固定温度、保留 max_tokens、仅下发合法 reasoning_effort', () => {
    const mk = (model = 'kimi-k3.1-pro') => ({ model, temperature: 0.7, top_p: 0.9, max_tokens: 1000, messages: [] });

    let body = finalizeModelBody(mk(), { reasoningEffort: 'low' });
    expect(body.temperature).toBeUndefined();
    expect(body.top_p).toBeUndefined();
    expect(body.max_tokens).toBe(1000);
    expect(body.max_completion_tokens).toBeUndefined();
    expect(body.reasoning_effort).toBe('low');
    expect(body.thinking).toBeUndefined();

    // 默认/非法档位不下发，跟随服务端默认 max；off 不生效（K3 不能关闭思考）
    body = finalizeModelBody(mk(), { reasoningEffort: 'medium' });
    expect(body.reasoning_effort).toBeUndefined();
    body = finalizeModelBody(mk(), { reasoningEffort: 'off' });
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.thinking).toBeUndefined();
  });

  test('GLM-5.2+：统一强制思考，档位白名单下发', () => {
    // GLM-5.3/5.4 强制思考，仅 low/high/max，默认 max
    for (const name of ['glm-5.4', 'glm-5.3', 'zhipu/glm-5.3-flash', 'glm-5.3-flashx']) {
      expect(supportsReasoningEffort(name), name).toBe(true);
      expect(isFixedSamplingModel(name), name).toBe(false);
      expect(getReasoningEffortLevels(name), name).toEqual(['low', 'high', 'max']);
      expect(getDefaultReasoningEffort(name), name).toBe('max');
    }
    // GLM-5.2 统一强制思考（不提供关闭），低/中映射为 high，无独立轻档
    expect(getReasoningEffortLevels('glm-5.2')).toEqual(['high', 'max']);
    // 5.2 以下不支持 reasoning_effort
    expect(supportsReasoningEffort('glm-5.1')).toBe(false);
    expect(supportsReasoningEffort('glm-5')).toBe(false);
    expect(supportsReasoningEffort('glm-4.6')).toBe(false);

    const mk = (model) => ({ model, temperature: 0.8, top_p: 0.9, messages: [] });

    // 5.3：思考开启 + 指定档位，温度保留
    let body = finalizeModelBody(mk('glm-5.3'), { reasoningEffort: 'low' });
    expect(body.thinking).toEqual({ type: 'enabled' });
    expect(body.reasoning_effort).toBe('low');
    expect(body.temperature).toBe(0.8);

    // 5.3 传 off 不得下发 disabled（会 400），也不注入任何参数，跟随默认 max
    body = finalizeModelBody(mk('glm-5.3'), { reasoningEffort: 'off' });
    expect(body.thinking).toBeUndefined();
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.temperature).toBe(0.8);

    // 5.2：历史遗留 off 不再下发 disabled（统一强制思考），也不注入任何参数；high/max 正常下发
    body = finalizeModelBody(mk('glm-5.2'), { reasoningEffort: 'off' });
    expect(body.thinking).toBeUndefined();
    expect(body.reasoning_effort).toBeUndefined();
    body = finalizeModelBody(mk('glm-5.2'), { reasoningEffort: 'high' });
    expect(body.thinking).toEqual({ type: 'enabled' });
    expect(body.reasoning_effort).toBe('high');
    body = finalizeModelBody(mk('glm-5.2'), { reasoningEffort: 'max' });
    expect(body.reasoning_effort).toBe('max');

    // 未选/不适用档位（如全局遗留 medium 或辅助调用未传）→ 完全不下发，避免不兼容调用失败
    body = finalizeModelBody(mk('glm-5.2'), { reasoningEffort: 'medium' });
    expect(body.thinking).toBeUndefined();
    expect(body.reasoning_effort).toBeUndefined();
    body = finalizeModelBody(mk('glm-5.3'), {});
    expect(body.thinking).toBeUndefined();
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.temperature).toBe(0.8);

    expect(requiresReasoningContentHistory('glm-5.3')).toBe(true);
    expect(requiresReasoningContentHistory('glm-4.5')).toBe(true);
    expect(requiresReasoningContentHistory('glm-4')).toBe(false);
  });

  test('Qwen 混合思考模型：Qwen4 与 Qwen3.8 按官方映射下发 enable_thinking + reasoning_effort', () => {
    for (const name of ['qwen4-max', 'qwen4-35b-a3b', 'alibaba/qwen4-max']) {
      expect(supportsReasoningEffort(name), name).toBe(true);
      expect(isFixedSamplingModel(name), name).toBe(false);
      expect(getReasoningEffortLevels(name), name).toEqual(['low', 'high', 'max']);
      expect(getDefaultReasoningEffort(name), name).toBe('high');
      expect(requiresReasoningContentHistory(name), name).toBe(true);
    }
    for (const name of ['qwen3.8-max', 'qwen3.8-flash', 'qwen3.8-27b', 'qwen3.8-2.4t-a95b', 'qwen3.8-omni-flash', 'qwen3.6-flash']) {
      expect(supportsReasoningEffort(name), name).toBe(true);
      expect(getReasoningEffortLevels(name), name).toEqual(['low', 'medium', 'max']);
      expect(getDefaultReasoningEffort(name), name).toBe('max');
    }
    expect(requiresReasoningContentHistory('qwen3.8-max')).toBe(true);
    expect(requiresReasoningContentHistory('qwen4-max')).toBe(true);
    expect(requiresReasoningContentHistory('qwen3.6-flash')).toBe(false);

    // 无 reasoning_effort 的别名 / 旧代际不显示档位，避免下发不被接受的值
    for (const name of ['qwen-max', 'qwen-plus', 'qwen-flash', 'qwen-turbo', 'qwen3-max', 'qwen3.5-plus', 'qwen2.5-72b', 'qwen-vl-max']) {
      expect(supportsReasoningEffort(name), name).toBe(false);
    }

    const mk = (model) => ({ model, temperature: 0.7, top_p: 0.8, messages: [], thinking_budget: 4096 });

    // Qwen4：高 → high，极高 → xhigh；温度保留
    let body = finalizeModelBody(mk('qwen4-max'), { reasoningEffort: 'high' });
    expect(body.enable_thinking).toBe(true);
    expect(body.reasoning_effort).toBe('high');
    expect(body.thinking_budget).toBeUndefined();
    expect(body.temperature).toBe(0.7);
    expect(body.thinking).toBeUndefined();

    body = finalizeModelBody(mk('qwen4-max'), { reasoningEffort: 'max' });
    expect(body.reasoning_effort).toBe('xhigh');
    // 历史遗留 off：不再关闭思考，不下发任何思考开关
    body = finalizeModelBody(mk('qwen4-max'), { reasoningEffort: 'off' });
    expect(body.enable_thinking).toBeUndefined();
    expect(body.reasoning_effort).toBeUndefined();

    // Qwen4 不适用档位（如全局遗留 medium）→ 不下发思考参数，跟随默认 high
    body = finalizeModelBody(mk('qwen4-max'), { reasoningEffort: 'medium' });
    expect(body.enable_thinking).toBeUndefined();
    expect(body.reasoning_effort).toBeUndefined();

    // Qwen3.8：轻/中/极高 → low/medium/xhigh
    body = finalizeModelBody(mk('qwen3.8-max'), { reasoningEffort: 'low' });
    expect(body.enable_thinking).toBe(true);
    expect(body.reasoning_effort).toBe('low');
    body = finalizeModelBody(mk('qwen3.8-max'), { reasoningEffort: 'medium' });
    expect(body.reasoning_effort).toBe('medium');
    body = finalizeModelBody(mk('qwen3.8-max'), { reasoningEffort: 'max' });
    expect(body.reasoning_effort).toBe('xhigh');
    body = finalizeModelBody(mk('qwen3.8-max'), { reasoningEffort: 'off' });
    expect(body.enable_thinking).toBeUndefined();
    expect(body.reasoning_effort).toBeUndefined();
  });

  test('阶跃星辰 / MiniMax / 腾讯混元：按官方档位表下发 reasoning_effort，未设置不注入参数', () => {
    const mk = (model) => ({ model, temperature: 0.7, top_p: 0.8, messages: [] });

    // 阶跃星辰：Step 5 四档（极高→max）；Preview / 3.7 Flash 三档；3.5 Flash 两档
    for (const name of ['step-5', 'stepfun/step-5']) {
      expect(supportsReasoningEffort(name), name).toBe(true);
      expect(getReasoningEffortLevels(name), name).toEqual(['low', 'medium', 'high', 'max']);
      expect(getDefaultReasoningEffort(name), name).toBe('medium');
    }
    expect(getReasoningEffortLevels('step-5-preview')).toEqual(['low', 'medium', 'high']);
    expect(getReasoningEffortLevels('step-3.7-flash')).toEqual(['low', 'medium', 'high']);
    expect(getReasoningEffortLevels('step-3.5-flash')).toEqual(['low', 'high']);
    expect(getReasoningEffortLevels('step-3.5-flash-2603')).toEqual(['low', 'high']);
    expect(getDefaultReasoningEffort('step-3.5-flash-2603')).toBe('high');
    expect(supportsReasoningEffort('step-2')).toBe(false);

    let body = finalizeModelBody(mk('step-5'), { reasoningEffort: 'medium' });
    expect(body.reasoning_effort).toBe('medium');
    body = finalizeModelBody(mk('step-5'), { reasoningEffort: 'max' });
    expect(body.reasoning_effort).toBe('max');
    // Step 5 Preview 不支持 max → 不下发，跟随服务端默认
    body = finalizeModelBody(mk('step-5-preview'), { reasoningEffort: 'max' });
    expect(body.reasoning_effort).toBeUndefined();
    body = finalizeModelBody(mk('step-3.7-flash'), { reasoningEffort: 'high' });
    expect(body.reasoning_effort).toBe('high');
    // 3.5 Flash 不支持 medium → 不下发
    body = finalizeModelBody(mk('step-3.5-flash-2603'), { reasoningEffort: 'medium' });
    expect(body.reasoning_effort).toBeUndefined();
    body = finalizeModelBody(mk('step-3.5-flash-2603'), { reasoningEffort: 'low' });
    expect(body.reasoning_effort).toBe('low');
    // 未传档位（辅助调用）不注入任何新参数
    body = finalizeModelBody(mk('step-5'), {});
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.temperature).toBe(0.7);

    // MiniMax M4 / M4-Highspeed / M3.1-Flash：四档，始终思考不可关闭（off/非法档位不传任何开关）
    for (const name of ['MiniMax-M4', 'MiniMax-M4-Highspeed', 'MiniMax-M3.1-Flash', 'minimax-m3.1-flash']) {
      expect(supportsReasoningEffort(name), name).toBe(true);
      expect(getReasoningEffortLevels(name), name).toEqual(['low', 'medium', 'high', 'max']);
      expect(getDefaultReasoningEffort(name), name).toBe('max');
    }
    expect(supportsReasoningEffort('MiniMax-M3')).toBe(false);
    body = finalizeModelBody(mk('MiniMax-M4'), { reasoningEffort: 'high' });
    expect(body.reasoning_effort).toBe('high');
    expect(body.thinking).toBeUndefined();
    expect(body.enable_thinking).toBeUndefined();
    body = finalizeModelBody(mk('MiniMax-M4'), { reasoningEffort: 'off' });
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.thinking).toBeUndefined();
    body = finalizeModelBody(mk('MiniMax-M4'), {});
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.temperature).toBe(0.7);

    // 腾讯混元：统一按档位控制、不再提供关闭思考；Hy4 只有高，Hy3 为轻/高；默认高
    for (const name of ['hy4', 'hy4-flash', 'tencent/hy4']) {
      expect(supportsReasoningEffort(name), name).toBe(true);
      expect(getReasoningEffortLevels(name), name).toEqual(['high']);
      expect(getDefaultReasoningEffort(name), name).toBe('high');
      expect(requiresReasoningContentHistory(name), name).toBe(true);
    }
    expect(getReasoningEffortLevels('hy3')).toEqual(['low', 'high']);
    expect(requiresReasoningContentHistory('hy3')).toBe(true);
    expect(supportsReasoningEffort('hy2')).toBe(false);
    body = finalizeModelBody(mk('hy4'), { reasoningEffort: 'high' });
    expect(body.reasoning_effort).toBe('high');
    // 历史遗留 off：不再下发 no_think，不下发任何档位
    body = finalizeModelBody(mk('hy4'), { reasoningEffort: 'off' });
    expect(body.reasoning_effort).toBeUndefined();
    // Hy4 不支持 low/medium → 不下发
    body = finalizeModelBody(mk('hy4'), { reasoningEffort: 'low' });
    expect(body.reasoning_effort).toBeUndefined();
    body = finalizeModelBody(mk('hy3'), { reasoningEffort: 'low' });
    expect(body.reasoning_effort).toBe('low');
    body = finalizeModelBody(mk('hy3'), { reasoningEffort: 'off' });
    expect(body.reasoning_effort).toBeUndefined();
    // 未传档位（全局默认 medium 对混元不适用）→ 完全不下发
    body = finalizeModelBody(mk('hy4'), { reasoningEffort: 'medium' });
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.temperature).toBe(0.7);
  });
});
