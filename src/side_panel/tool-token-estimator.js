// side_panel/tool-token-estimator.js - 工具定义 token 估算（与后台真实下发口径一致）
//
// 后台请求体里 tools 是工具定义去掉 id 后的 JSON 序列化结果；
// 指示器原先按「工具数 × 200」估算，实测偏低约 30%，这里直接按真实定义序列化估算。
import { RAW_TOOLS } from '../background/constants.js';
import { RAG_TOOLS } from '../background/tools/rag-tools.js';
import { estimateTokens } from '../shared/token-counter.js';

const FALLBACK_PER_TOOL = 200;
let catalog = null;

function cleanToolJson(tool) {
  const { id, ...clean } = tool;
  return JSON.stringify(clean);
}

function buildCatalog() {
  const map = new Map();
  const list = [...(Array.isArray(RAW_TOOLS) ? RAW_TOOLS : []), ...(Array.isArray(RAG_TOOLS) ? RAG_TOOLS : [])];
  for (const tool of list) {
    if (!tool?.id) continue;
    try {
      map.set(tool.id, estimateTokens(cleanToolJson(tool)));
    } catch {
      map.set(tool.id, FALLBACK_PER_TOOL);
    }
  }
  return map;
}

/** 工具 id → 序列化 token 估算（进程内缓存） */
export function getToolTokenCatalog() {
  if (!catalog) catalog = buildCatalog();
  return catalog;
}

/**
 * 估算当前会话实际会下发的工具定义 token 总量
 * - agent 工具白名单：与后台 getTools 一致（enabledTools 与 agent.toolIds 取交集；绑定技能自动补 agent_skill）
 * - MCP 工具：按服务级 closed/excluded 过滤；优先用后台落库的 estimatedTokens，否则用本地目录/兜底值
 * 任何异常都返回保守兜底（不抛到调用方）
 * @param {Object} input
 * @returns {number}
 */
export function estimateActiveToolsTokens({
  useTools = false,
  enabledTools = [],
  activeAgentToolIds = null,
  activeAgentSkillIds = null,
  mcpTools = [],
  closedServerIds = [],
  excludedServerIds = [],
  flags = null,
} = {}) {
  try {
    if (!useTools) return 0;
    const map = getToolTokenCatalog();
    let ids = Array.isArray(enabledTools) ? enabledTools.filter(Boolean) : [];
    if (Array.isArray(activeAgentToolIds)) {
      const allowed = new Set(activeAgentToolIds);
      ids = ids.filter(id => allowed.has(id));
    }
    if (Array.isArray(activeAgentSkillIds) && activeAgentSkillIds.length > 0 && !ids.includes('agent_skill')) {
      ids = [...ids, 'agent_skill'];
    }
    if (flags?.ragToolsIntroduced !== true && Array.isArray(flags?.ragTools)) {
      // 与后台一致：尚未完成首次引入时，已注册的 RAG 知识库工具会被自动补发
      for (const tool of flags.ragTools) {
        const id = tool?.id;
        if (!id || ids.includes(id)) continue;
        if (map.has(id) || String(id).startsWith('knowledge_')) ids = [...ids, id];
      }
    }
    // 与后台 getTools 的动态过滤保持一致的可见性规则（拿不到标志时保持宽松口径）
    if (flags && typeof flags === 'object') {
      if (flags.enableImageInput !== true) ids = ids.filter(id => id !== 'read_image');
      if (flags.skillsEnabled === false) ids = ids.filter(id => id !== 'agent_skill');
      if (Number.isFinite(flags.pairedCount) && flags.pairedCount < 2) ids = ids.filter(id => id !== 'manage_agent');
      if (flags.webSearchAvailable === false) ids = ids.filter(id => id !== 'web_search');
      // Agent 未连通时后台隐藏所有 agent_* 与知识库工具
      if (flags.agentConnected === false) {
        ids = ids.filter(id => !String(id).startsWith('agent_') && !String(id).startsWith('knowledge_'));
      }
    }
    let total = 0;
    for (const id of ids) {
      total += map.get(id) ?? FALLBACK_PER_TOOL;
    }

    // MCP 全局开关未开启（后台要求严格 true）或 Agent 未连通时后台不会下发任何 MCP 工具
    if (flags && flags.mcpEnabled !== true) return total;
    if (flags && flags.agentConnected === false) return total;

    const closed = new Set(Array.isArray(closedServerIds) ? closedServerIds : []);
    const excluded = new Set(Array.isArray(excludedServerIds) ? excludedServerIds : []);
    for (const item of (Array.isArray(mcpTools) ? mcpTools : [])) {
      if (!item) continue;
      const serverId = item.serverId || 'unknown';
      if (closed.has(serverId) || excluded.has(serverId)) continue;
      const stored = Number(item.estimatedTokens);
      total += Number.isFinite(stored) && stored > 0
        ? stored
        : (map.get(item.id) ?? FALLBACK_PER_TOOL);
    }
    return total;
  } catch {
    // 兜底：仍按原口径给一个近似值，保证指示器不因估算失败中断
    try {
      const count = (Array.isArray(enabledTools) ? enabledTools.length : 0)
        + (Array.isArray(mcpTools) ? mcpTools.length : 0);
      return useTools ? count * FALLBACK_PER_TOOL : 0;
    } catch {
      return 0;
    }
  }
}
