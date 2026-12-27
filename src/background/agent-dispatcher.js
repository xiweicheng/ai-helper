// background/agent-dispatcher.js - Sub-Agent 调度执行器
import { callApiNonStream, reactLoop } from './react-loop.js';
import { recordTokenUsage } from './token-recorder.js';
import { getTools } from './tool-executor.js';
import { getStoredConfig } from './config.js';
import { incrementDialogApiCallCount, getDialogApiCallCount } from './state.js';
import { MAX_SUBAGENT_DEPTH, getSubagentDepth, setSubagentDepth, clearSubagentDepth } from './subagent-depth.js';
import { BUILTIN_AGENTS } from '../shared/agent-defaults.js';
import * as AgentClient from './local-agent-client.js';
import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';
import { truncateByTokens } from '../shared/token-counter.js';
import { getEffectiveWorkdir } from '../shared/workdir-scope.js';
import { resolveAgentProvider } from '../shared/model-profiles.js';

// 注册 agentDispatcher 命名空间翻译
registerTranslations('zh', {
  agentDispatcher: {
    depthLimitReached: '子代理嵌套层级已达上限（最多 {max} 层，当前 {current} 层）。请直接使用你自己的工具完成任务，不要再派发给其他子代理。',
  },
});
registerTranslations('en', {
  agentDispatcher: {
    depthLimitReached: 'Sub-agent nesting depth limit reached (max {max}, current {current}). Please complete the task directly using your own tools instead of dispatching to another sub-agent.',
  },
});

// 嵌套深度状态统一收敛到 subagent-depth.js 的共享计数器：
// dispatch_task 子代理与 plan_task 子任务登记/查询同一份深度数据，
// 杜绝“在 plan 子任务里再 dispatch_task”从深度 0 重新起算导致的多层失控。
// MAX_SUBAGENT_DEPTH = 2：主任务 0，一级子代理 1，二级子代理 2（到此不能再 dispatch）。

/**
 * 从浏览器存储中读取 Agent 定义
 * @param {string} agentId
 * @returns {Promise<Object|null>}
 */
async function loadAgent(agentId) {
  const builtin = BUILTIN_AGENTS.find(a => a.id === agentId);
  if (builtin) return builtin;

  // 用户自定义 Agent
  const result = await chrome.storage.local.get(['customAgents']);
  const customAgents = result.customAgents || [];
  return customAgents.find(a => a.id === agentId) || null;
}

/**
 * 构建子 Agent 的系统提示词（含技能过滤）
 * @param {Object} agent 子代理定义
 * @param {string} workdir 主会话的有效工作目录（子代理继承主会话目录）
 * @param {string|null} sessionId 主会话 ID（项目技能按它解析目录）
 */
async function buildSubAgentPrompt(agent, workdir = '', sessionId = null) {
  let prompt = agent.systemPrompt || '';
  if (!prompt.trim()) {
    prompt = `You are an AI assistant. Please complete the following task.`;
  }

  // 注入 Skill Prompts（如果有绑定的技能）
  try {
    let skillPrompts = '';
    if (agent.skillIds != null && Array.isArray(agent.skillIds) && agent.skillIds.length > 0) {
      // 只注入指定技能的 Prompts
      const result = await AgentClient.getAgentSkillPromptsFiltered(agent.skillIds, sessionId);
      skillPrompts = result.prompts || '';
    } else if (agent.skillIds == null) {
      // 未指定 skillIds，注入全部启用技能
      const result = await AgentClient.getAgentSkillPrompts();
      skillPrompts = result.prompts || '';
    }
    // agent.skillIds 为 [] 时不注入任何技能
    if (skillPrompts) {
      prompt += '\n\n' + skillPrompts;
    }
  } catch { /* 获取失败不影响主流程 */ }

  return `${prompt}

## Notes
- You are a sub-agent; only complete the task assigned to you
- Use your available tools to complete the task efficiently
- Return the result directly after completion; no extra confirmation is needed
- Structure your final answer as: **Conclusion** (the direct answer/result), **Key evidence** (facts, data, links found along the way), **Unfinished items** (anything not completed and why); omit sections that do not apply${workdir ? `
- Working directory: ${workdir} (relative paths resolve against it; use absolute paths when you need to be explicit)` : ''}
- Current time: ${new Date().toLocaleString('zh-CN')}`;
}

/**
 * 执行 dispatch_task 工具
 * 
 * 关键设计：子 Agent 使用派生 sessionId（`主sessionId + '_sub_agentId'`），
 * 确保子 Agent 的流式消息（STREAM_*）和执行日志（EXECUTION_STATUS_UPDATE）
 * 不会干扰主 Agent 的 UI 状态：
 *   - 主 Agent 的 listener 通过 `message.sessionId !== mySessionId` 过滤
 *   - 主 Agent 的 _se() 按 sessionId 隔离
 *   - 子 Agent 的 AbortController 也独立隔离
 * 
 * @param {Object} args - { subAgentId, task }
 * @param {string} toolCallId
 * @param {string} sessionId - 主会话的 sessionId
 * @returns {Promise<Object>}
 */
export async function executeDispatchSubAgent(args, toolCallId, sessionId) {
  // 嵌套深度检查：防止子代理内部又 dispatch_task 导致递归 ReAct 爆炸
  // 主任务 sessionId 不在共享 Map 中，默认深度 0
  const currentDepth = getSubagentDepth(sessionId);
  if (currentDepth >= MAX_SUBAGENT_DEPTH) {
    logger.warn(`[AgentDispatcher] dispatch depth limit reached: depth=${currentDepth}, max=${MAX_SUBAGENT_DEPTH}, sessionId=${sessionId}`);
    return {
      success: false,
      error: t('agentDispatcher.depthLimitReached', { max: MAX_SUBAGENT_DEPTH, current: currentDepth }),
      tool_call_id: toolCallId,
    };
  }

  // 兼容 AI 模型可能使用的不同参数名
  const subAgentId = args.subAgentId || args.agent_id || args.sub_agent_id;
  const task = args.task;

  if (!subAgentId || !task) {
    return {
      success: false,
      error: 'Missing parameters: subAgentId/sub_agent_id and task are both required',
      tool_call_id: toolCallId,
    };
  }

  logger.debug('[AgentDispatcher] dispatchsub Agent:', subAgentId, 'task:', task.substring(0, 100));

  // 1. 加载子 Agent 定义
  const agent = await loadAgent(subAgentId);
  if (!agent) {
    return {
      success: false,
      error: `Sub-agent not found: ${subAgentId}`,
      tool_call_id: toolCallId,
    };
  }

  logger.debug('[AgentDispatcher] sub Agent:', agent.name);

  // 2. 获取子 Agent 的工具列表（MCP 服务级：传入子 Agent 的排除列表）
  // assumeAgentConnected：父任务此刻正在用同一批代理工具，不能再让一次连通性探测超时
  // 把子助手的 agent_* 工具整组摘掉（否则子助手会退化成无工具问答，报「没有工具」）
  const agentTools = await getTools(agent.toolIds, agent.id, agent.skillIds, null, agent.mcpExcludedServerIds ?? null, { assumeAgentConnected: true });
  logger.debug('[AgentDispatcher] sub Agent tool count :', agentTools.length);

  // 3. 构建子 Agent 消息（目录继承主会话：子代理不单独建会话绑定）
  let parentWorkdir = '';
  try {
    parentWorkdir = (await getEffectiveWorkdir(sessionId)) || '';
  } catch (e) {
    logger.warn('[AgentDispatcher] resolve workdir failed:', e?.message || e);
  }
  const systemPrompt = await buildSubAgentPrompt(agent, parentWorkdir, sessionId);
  // 部分厂商（如 GLM）要求 messages 至少包含一条 user 消息，仅 system 会直接报 400
  // （1214 messages 参数非法）：任务放 user，角色与约束放 system
  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: task },
  ];

  // 4. 获取配置
  const config = await getStoredConfig();
  // 解析助手厂商：显式绑定厂商优先；旧助手（只有模型名、没有厂商）默认沿用当前激活厂商，
  // 激活厂商不包含该模型时再按「唯一包含该模型的已配置厂商」补齐，找不到则保持激活厂商 + 旧模型兜底
  let boundProfile = null;
  let providerProfileId = '';
  if (agent.providerProfileId || agent.model) {
    const resolved = await resolveAgentProvider(agent, agent.model || '');
    boundProfile = resolved.profile || null;
    if (resolved.profileId && (!resolved.fallbackToActive || agent.providerProfileId)) {
      providerProfileId = resolved.profileId;
    }
  }

  // 5. 派生 sessionId：确保子 Agent 的所有信令与主 Agent 隔离
  const subSessionId = sessionId ? `${sessionId}_sub_${subAgentId}` : `sub_${subAgentId}`;

  // 注册子代理深度 = 当前深度 + 1，供子代理内部再派发时查询
  // 必须在 await reactLoop 之前写入；执行结束后在 finally 清理，避免 Map 泄漏
  setSubagentDepth(subSessionId, currentDepth + 1);

  const apiParams = {
    temperature: agent.temperature !== null && agent.temperature !== undefined
      ? agent.temperature
      : (config.temperature !== undefined ? config.temperature : 0.2),
    top_p: agent.topP !== null && agent.topP !== undefined
      ? agent.topP
      : (config.topP !== undefined ? config.topP : 1.0),
    // 推理强度：助手级优先，未配置则跟随全局（档位只在支持该参数的模型上真正下发）
    reasoningEffort: agent.reasoningEffort || config.reasoningEffort,
    // 助手绑定的跨厂商模型：指定厂商后由 applyProviderOverride 用对应端点/密钥下发；
    // 旧助手未绑定厂商时为空，沿用当前激活配置
    providerProfileId,
  };

  const model = agent.model || boundProfile?.modelName || config.modelName || 'deepseek-v4-pro';

  try {
    let result;

    if (agentTools.length > 0) {
      // 有工具可用，走 ReAct 循环（使用派生 sessionId 隔离信令）
      logger.debug('[AgentDispatcher] sub Agent using ReAct mode,tool count :', agentTools.length, 'subSessionId:', subSessionId);
      const reactResult = await reactLoop(
        messages, model, agentTools,
        null,  // tabId - sub-agent 不需要 tab 访问
        apiParams, subSessionId,
        { type: 'subagent', agentId: subAgentId },  // taskContext
        null,  // onLogUpdate - sub-agent 不需要回调
        { value: 0 }  // globalIteration
      );
      result = reactResult.content !== undefined ? reactResult.content : reactResult;
    } else {
      // 无工具，直接调用非流式 API（使用派生 sessionId 隔离信令）
      logger.debug('[AgentDispatcher] sub Agent using non-streamingmode ( no tool), subSessionId:', subSessionId);
      const apiResult = await callApiNonStream(messages, model, apiParams, subSessionId);
      // 补齐子代理无工具路径的 token 记录（_sub_ 派生会话归 aux，不计会话数/占比）
      Promise.resolve(recordTokenUsage({
        sessionId: subSessionId,
        model,
        usage: apiResult?.usage,
        callType: 'non_stream',
      })).catch(() => {});
      result = apiResult.content !== undefined ? apiResult.content : apiResult;
    }

    // 限制返回结果长度：按 token 预算截断（保留头尾，避免硬字符截断切掉尾部结论）
    const MAX_RESULT_TOKENS = 2000;
    let trimmedResult = result;
    if (typeof result === 'string') {
      const truncated = truncateByTokens(result, MAX_RESULT_TOKENS);
      if (truncated !== result) {
        trimmedResult = truncated + '\n\n... (result truncated to token budget; the sub-agent output exceeded the limit)';
      }
    }

    logger.debug('[AgentDispatcher] sub Agent execution complete:', agent.name, 'result length:', typeof trimmedResult === 'string' ? trimmedResult.length : 'N/A');

    return {
      success: true,
      content: `## Sub-agent [${agent.name}] Execution Result\n\n${trimmedResult}`,
      tool_call_id: toolCallId,
    };
  } catch (error) {
    logger.error('[AgentDispatcher] sub Agent execution failed:', error);
    return {
      success: false,
      error: `Sub-agent [${agent.name}] execution failed: ${error.message || error}`,
      tool_call_id: toolCallId,
    };
  } finally {
    // 子代理执行结束，清理深度记录，避免 Map 无限增长
    clearSubagentDepth(subSessionId);
  }
}
