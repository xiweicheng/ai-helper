// shared/tool-usage.js - 会话维度工具使用统计与「按本会话使用精简」规则（纯函数）

/**
 * 从会话消息历史聚合工具使用次数。
 * 数据来源：助手消息 executionLog 中 nodeType === 'tool_exec' 的终态条目
 * （success / failed）。用户拒绝（cancelled）、未完成（processing）不计入。
 * 子任务内部的工具日志已在后台合并进主 executionLog，天然计入。
 * @param {Array} messageHistory - 会话消息数组（每条助手消息可能带 executionLog）
 * @returns {{ byTool: Object<string, {callCount:number, successCount:number, failCount:number, totalDuration:number, lastUsed:number}>, totalCalls:number, usedToolCount:number }}
 */
export function aggregateSessionToolUsage(messageHistory) {
  const byTool = {};
  const seenIds = new Set();
  let totalCalls = 0;
  const messages = Array.isArray(messageHistory) ? messageHistory : [];

  for (const msg of messages) {
    const log = Array.isArray(msg?.executionLog) ? msg.executionLog : [];
    for (const entry of log) {
      if (!entry || entry.nodeType !== 'tool_exec') continue;
      const toolId = entry.action?.name;
      if (!toolId) continue;
      if (entry.id) {
        if (seenIds.has(entry.id)) continue;
        seenIds.add(entry.id);
      }
      if (entry.status !== 'success' && entry.status !== 'failed') continue;

      const stat = byTool[toolId] || (byTool[toolId] = {
        callCount: 0,
        successCount: 0,
        failCount: 0,
        totalDuration: 0,
        lastUsed: 0,
      });
      stat.callCount++;
      if (entry.status === 'success') stat.successCount++;
      else stat.failCount++;
      const duration = Number(entry.duration);
      if (Number.isFinite(duration) && duration > 0) stat.totalDuration += duration;
      const ts = Date.parse(entry.timestamp || '');
      if (Number.isFinite(ts)) stat.lastUsed = Math.max(stat.lastUsed, ts);
      totalCalls++;
    }
  }

  return { byTool, totalCalls, usedToolCount: Object.keys(byTool).length };
}

/**
 * 计算「按本会话使用情况精简」的调整方案（只做减法）：
 * - 常规工具：当前可见（可勾选）且已启用、本会话用过的保留；已启用但 0 次取消；
 *   当前不可见的工具、当前已禁用的工具一律保持原状态（不自动启用任何工具）。
 * - MCP 服务（服务级开关）：当前开放且服务下任一工具用过 → 保留；开放但 0 次 → 关闭；
 *   已关闭或被助手排除的服务 → 保持原状态。
 * @param {Object} params
 * @param {Object} params.usage - aggregateSessionToolUsage 的返回
 * @param {string[]} params.enabledTools - 当前已启用的常规工具 ID 列表
 * @param {string[]} params.mcpClosedServers - 当前关闭的 MCP 服务 ID 列表（deny-list）
 * @param {Array<{id:string, name?:string}>} params.regularCatalog - 当前可见/可勾选的常规工具
 * @param {Array<{serverId:string, serverName:string, toolIds:string[], excludedByAgent?:boolean}>} params.mcpServices - 当前 MCP 服务
 * @returns {{
 *   newEnabledTools:string[],
 *   newMcpClosedServers:string[],
 *   keptToolIds:string[],
 *   disabledToolIds:string[],
 *   usedDisabledToolIds:string[],
 *   keptMcpServices:Array<{serverId:string, serverName:string}>,
 *   closedMcpServices:Array<{serverId:string, serverName:string}>,
 *   outOfScopeUsedToolIds:string[],
 *   changed:boolean
 * }}
 */
export function computeToolUsageTrimPlan({ usage, enabledTools, mcpClosedServers, regularCatalog, mcpServices }) {
  const byTool = usage?.byTool || {};
  const enabled = Array.isArray(enabledTools) ? enabledTools : [];
  const closedList = Array.isArray(mcpClosedServers) ? mcpClosedServers : [];
  const catalog = Array.isArray(regularCatalog) ? regularCatalog : [];
  const services = Array.isArray(mcpServices) ? mcpServices : [];
  const catalogIds = new Set(catalog.map(t => t.id));
  const closedSet = new Set(closedList);

  const isUsed = (toolId) => (byTool[toolId]?.callCount || 0) > 0;

  // 当前助手可用范围内（当前可见常规工具 + 未被助手排除的 MCP 服务工具）的 ID 集合；
  // 不在该集合里但历史用过的工具（例如切换助手前用过的工具）单独归类，
  // 不参与保留/禁用计数，也绝不会被一键精简自动启用。
  const inScopeIds = new Set(catalogIds);
  for (const svc of services) {
    if (svc.excludedByAgent) continue;
    for (const id of svc.toolIds || []) inScopeIds.add(id);
  }
  const outOfScopeUsedToolIds = Object.keys(byTool).filter(id => isUsed(id) && !inScopeIds.has(id));

  const keptToolIds = [];
  const disabledToolIds = [];
  const newEnabledTools = enabled.filter((id) => {
    // 不可见/不可勾选的工具保持原状态（与 saveToolsFromPopup 的不可见保留规则一致）
    if (!catalogIds.has(id)) return true;
    if (isUsed(id)) {
      keptToolIds.push(id);
      return true;
    }
    disabledToolIds.push(id);
    return false;
  });
  const usedDisabledToolIds = catalog
    .filter(t => !enabled.includes(t.id) && isUsed(t.id))
    .map(t => t.id);

  // MCP 服务：可见服务的关闭列表按方案重建；不可见服务的既有记录保留
  const visibleServerIds = new Set(services.map(s => s.serverId));
  const newMcpClosedServers = closedList.filter(id => !visibleServerIds.has(id));
  const keptMcpServices = [];
  const closedMcpServices = [];
  for (const svc of services) {
    const wasClosed = closedSet.has(svc.serverId);
    if (svc.excludedByAgent) {
      // 被助手排除的服务不可在此调整；保留既有弹窗层状态
      if (wasClosed) newMcpClosedServers.push(svc.serverId);
      continue;
    }
    if (wasClosed) {
      // 已关闭的服务不自动重新开放（只做减法）
      newMcpClosedServers.push(svc.serverId);
      continue;
    }
    const usedCount = (svc.toolIds || []).reduce((sum, id) => sum + (byTool[id]?.callCount || 0), 0);
    if (usedCount > 0) {
      keptMcpServices.push({ serverId: svc.serverId, serverName: svc.serverName || svc.serverId });
    } else {
      newMcpClosedServers.push(svc.serverId);
      closedMcpServices.push({ serverId: svc.serverId, serverName: svc.serverName || svc.serverId });
    }
  }

  return {
    newEnabledTools,
    newMcpClosedServers,
    keptToolIds,
    disabledToolIds,
    usedDisabledToolIds,
    keptMcpServices,
    closedMcpServices,
    outOfScopeUsedToolIds,
    changed: disabledToolIds.length > 0 || closedMcpServices.length > 0,
  };
}
