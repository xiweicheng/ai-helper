// side_panel/agent-store.js - Agent 数据持久化
import { BUILTIN_AGENTS, generateAgentId } from '../shared/agent-defaults.js';
import { t, registerTranslations } from '../shared/i18n.js';

registerTranslations('zh', {
  agentStore: {
    unnamedAgent: '未命名Agent',
  },
});
registerTranslations('en', {
  agentStore: {
    unnamedAgent: 'Unnamed Agent',
  },
});

const STORAGE_KEY = 'customAgents';
const ACTIVE_KEY = 'activeAssistantId';
const LEGACY_ACTIVE_KEY = 'activeAgentId';

let migratedActiveKey = false;

async function migrateLegacyActiveKey() {
  if (migratedActiveKey) return;
  migratedActiveKey = true;

  const result = await chrome.storage.local.get([LEGACY_ACTIVE_KEY, ACTIVE_KEY]);
  const legacyValue = result[LEGACY_ACTIVE_KEY];
  const newValue = result[ACTIVE_KEY];

  if (legacyValue && !newValue && !legacyValue.startsWith('pa_')) {
    await chrome.storage.local.set({ [ACTIVE_KEY]: legacyValue });
    await chrome.storage.local.remove(LEGACY_ACTIVE_KEY);
  }
}

/**
 * 获取所有 Agent（内置 + 用户自定义）
 * @returns {Promise<Array>}
 */
export async function getAllAgents() {
  const result = await chrome.storage.local.get([STORAGE_KEY]);
  const customAgents = result[STORAGE_KEY] || [];
  return [...BUILTIN_AGENTS, ...customAgents];
}

/**
 * 仅获取用户自定义的 Agent
 * @returns {Promise<Array>}
 */
export async function getCustomAgents() {
  const result = await chrome.storage.local.get([STORAGE_KEY]);
  return result[STORAGE_KEY] || [];
}

/**
 * 切换到助手绑定的厂商 + 模型（面板联动切厂商）。
 * 仅当助手配置了跨厂商模型（providerProfileId）时切激活厂商；否则不动作，保持当前厂商。
 * @param {object} agent
 * @returns {Promise<void>}
 */
export async function activateAgentProvider(agent) {
  if (!agent || !agent.providerProfileId) return;
  const { applyProfileWithModel } = await import('../shared/model-profiles.js');
  await applyProfileWithModel(agent.providerProfileId, agent.model || '');
}

/**
 * 根据 ID 获取单个 Agent
 * @param {string} agentId
 * @returns {Promise<Object|null>}
 */
export async function getAgent(agentId) {
  if (!agentId) return null;
  const all = await getAllAgents();
  return all.find(a => a.id === agentId) || null;
}

/**
 * 创建新的自定义 Agent
 * @param {Object} agentData - 不含 id 的 Agent 数据
 * @returns {Promise<Object>}
 */
export async function createAgent(agentData) {
  const agents = await getCustomAgents();
  const newAgent = {
    id: generateAgentId(),
    name: agentData.name || t('agentStore.unnamedAgent'),
    description: agentData.description || '',
    icon: agentData.icon || '🤖',
    systemPrompt: agentData.systemPrompt || '',
    toolIds: agentData.toolIds || null,  // null = 继承全局
    skillIds: agentData.skillIds || null, // null = 继承全部启用技能
    mcpExcludedServerIds: agentData.mcpExcludedServerIds ?? null, // MCP 服务排除列表（服务级 deny-list）
    isBuiltin: false,
    allowSubDispatch: agentData.allowSubDispatch !== undefined ? agentData.allowSubDispatch : false,
    model: agentData.model || null,
    providerProfileId: agentData.providerProfileId || null,
    temperature: agentData.temperature !== undefined ? agentData.temperature : null,
    topP: agentData.topP !== undefined ? agentData.topP : null,
    reasoningEffort: agentData.reasoningEffort !== undefined ? agentData.reasoningEffort : null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  agents.push(newAgent);
  await chrome.storage.local.set({ [STORAGE_KEY]: agents });
  return newAgent;
}

/**
 * 更新已有的自定义 Agent
 * @param {string} agentId
 * @param {Object} updates
 * @returns {Promise<Object|null>}
 */
export async function updateAgent(agentId, updates) {
  const agents = await getCustomAgents();
  const idx = agents.findIndex(a => a.id === agentId);
  if (idx === -1) return null;
  
  agents[idx] = {
    ...agents[idx],
    ...updates,
    id: agentId,  // id 不可变
    isBuiltin: false,  // 不可变
    updatedAt: new Date().toISOString(),
  };
  await chrome.storage.local.set({ [STORAGE_KEY]: agents });
  return agents[idx];
}

/**
 * 删除自定义 Agent
 * @param {string} agentId
 * @returns {Promise<boolean>}
 */
export async function deleteAgent(agentId) {
  const agents = await getCustomAgents();
  const idx = agents.findIndex(a => a.id === agentId);
  if (idx === -1) return false;
  
  agents.splice(idx, 1);
  await chrome.storage.local.set({ [STORAGE_KEY]: agents });

  // 如果删除的 Agent 是当前选中的，重置为默认
  const result = await chrome.storage.local.get([ACTIVE_KEY]);
  if (result[ACTIVE_KEY] === agentId) {
    await chrome.storage.local.remove(ACTIVE_KEY);
  }
  
  return true;
}

/**
 * 获取当前选中的 Agent ID
 * @returns {Promise<string|null>}
 */
export async function getActiveAgentId() {
  await migrateLegacyActiveKey();
  const result = await chrome.storage.local.get([ACTIVE_KEY]);
  return result[ACTIVE_KEY] || null;
}

/**
 * 设置当前选中的 Agent ID
 * @param {string|null} agentId
 */
export async function setActiveAgentId(agentId) {
  if (agentId) {
    await chrome.storage.local.set({ [ACTIVE_KEY]: agentId });
  } else {
    await chrome.storage.local.remove(ACTIVE_KEY);
  }
}

/**
 * 从模板创建 Agent
 * @param {Object} template
 * @returns {Promise<Object>}
 */
export async function createAgentFromTemplate(template) {
  return createAgent({
    name: template.name,
    icon: template.icon,
    description: template.description,
    systemPrompt: template.systemPrompt,
    toolIds: template.toolIds ? [...template.toolIds] : null,
    allowSubDispatch: template.allowSubDispatch || false,
  });
}
