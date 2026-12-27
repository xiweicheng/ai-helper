// 会话维度工具使用统计（从消息 executionLog 聚合）与「按本会话使用精简」规则
import { describe, test, expect } from 'vitest';
import { aggregateSessionToolUsage, computeToolUsageTrimPlan } from '../../src/shared/tool-usage.js';

function toolExec(name, status = 'success', extra = {}) {
  return {
    id: extra.id || `log_${name}_${Math.random()}`,
    nodeType: 'tool_exec',
    status,
    duration: extra.duration ?? 100,
    timestamp: extra.timestamp || '2026-12-27T10:00:00.000Z',
    action: { name },
  };
}

describe('aggregateSessionToolUsage', () => {
  test('只统计终态 tool_exec，忽略其他节点与拒绝/未完成条目', () => {
    const history = [
      { role: 'user', content: 'hi' },
      {
        role: 'assistant',
        executionLog: [
          { id: 'a1', nodeType: 'api_call', status: 'success' },
          toolExec('fetch_url', 'success', { id: 't1', duration: 200 }),
          toolExec('fetch_url', 'failed', { id: 't2', duration: 300 }),
          toolExec('fetch_url', 'cancelled', { id: 't3' }),
          toolExec('fetch_url', 'processing', { id: 't4' }),
          toolExec('page_content', 'success', { id: 't5', duration: 50 }),
        ],
      },
    ];
    const usage = aggregateSessionToolUsage(history);
    expect(usage.totalCalls).toBe(3);
    expect(usage.usedToolCount).toBe(2);
    expect(usage.byTool.fetch_url).toMatchObject({
      callCount: 2,
      successCount: 1,
      failCount: 1,
      totalDuration: 500,
    });
    expect(usage.byTool.page_content.callCount).toBe(1);
    expect(usage.byTool.fetch_url.lastUsed).toBe(Date.parse('2026-12-27T10:00:00.000Z'));
  });

  test('同一条 executionLog id 跨消息重复时不重复计数（续跑/重放场景）', () => {
    const duplicated = toolExec('agent_exec', 'success', { id: 'dup-1' });
    const history = [
      { role: 'assistant', executionLog: [duplicated] },
      { role: 'assistant', executionLog: [{ ...duplicated }] },
    ];
    const usage = aggregateSessionToolUsage(history);
    expect(usage.byTool.agent_exec.callCount).toBe(1);
    expect(usage.totalCalls).toBe(1);
  });

  test('空历史/非法输入安全返回空统计', () => {
    expect(aggregateSessionToolUsage(null)).toEqual({ byTool: {}, totalCalls: 0, usedToolCount: 0 });
    expect(aggregateSessionToolUsage([{ role: 'assistant' }]).totalCalls).toBe(0);
  });
});

describe('computeToolUsageTrimPlan', () => {
  const usage = aggregateSessionToolUsage([
    {
      role: 'assistant',
      executionLog: [
        toolExec('fetch_url', 'success'),
        toolExec('page_content', 'success'),
        toolExec('mcp_s1_search', 'success'),
        toolExec('already_disabled_used', 'success'),
      ],
    },
  ]);

  const baseParams = {
    usage,
    enabledTools: ['fetch_url', 'page_content', 'unused_tool', 'hidden_rag_tool'],
    mcpClosedServers: ['s_closed'],
    regularCatalog: [
      { id: 'fetch_url' }, { id: 'page_content' }, { id: 'unused_tool' },
      { id: 'hidden_rag_tool' }, { id: 'already_disabled_used' }, { id: 'agent_skill' },
    ],
    mcpServices: [
      { serverId: 's1', serverName: 'Server 1', toolIds: ['mcp_s1_search', 'mcp_s1_other'] },
      { serverId: 's2', serverName: 'Server 2', toolIds: ['mcp_s2_x'] },
      { serverId: 's_closed', serverName: 'Closed', toolIds: ['mcp_closed_x'] },
      { serverId: 's_excluded', serverName: 'Excluded', toolIds: ['mcp_ex_x'], excludedByAgent: true },
    ],
  };

  test('只做减法：取消已启用未使用，不启用任何新工具，保留不可见/已关闭项', () => {
    // hidden_rag_tool 从 catalog 移除，模拟代理离线等不可见场景
    const plan = computeToolUsageTrimPlan({
      ...baseParams,
      regularCatalog: baseParams.regularCatalog.filter(t => t.id !== 'hidden_rag_tool'),
    });
    expect(plan.disabledToolIds).toEqual(['unused_tool']);
    expect(plan.keptToolIds).toEqual(['fetch_url', 'page_content']);
    expect(plan.newEnabledTools).toEqual(['fetch_url', 'page_content', 'hidden_rag_tool']);
    // usedDisabledToolIds 只用于提示：用过但当前未启用，不会被重新启用
    expect(plan.usedDisabledToolIds).toEqual(['already_disabled_used']);
    expect(plan.newEnabledTools).not.toContain('already_disabled_used');
    // MCP：s1 用过保持开放，s2 未使用被关闭；已关闭和被助手排除的服务保持原状态
    expect(plan.keptMcpServices.map(s => s.serverId)).toEqual(['s1']);
    expect(plan.closedMcpServices.map(s => s.serverId)).toEqual(['s2']);
    expect(plan.newMcpClosedServers).toEqual(['s2', 's_closed']);
    expect(plan.changed).toBe(true);
  });

  test('用过但当前已禁用的工具只做信息提示，不重新启用', () => {
    const plan = computeToolUsageTrimPlan({
      ...baseParams,
      enabledTools: ['fetch_url', 'unused_tool'],
    });
    expect(plan.newEnabledTools).toEqual(['fetch_url']);
    expect(plan.disabledToolIds).toEqual(['unused_tool']);
    expect(plan.usedDisabledToolIds).toEqual(['page_content', 'already_disabled_used']);
  });

  test('无需调整时 changed=false', () => {
    const plan = computeToolUsageTrimPlan({
      ...baseParams,
      enabledTools: ['fetch_url', 'page_content'],
      mcpClosedServers: ['s2', 's_closed'],
    });
    expect(plan.disabledToolIds).toEqual([]);
    expect(plan.closedMcpServices).toEqual([]);
    expect(plan.changed).toBe(false);
  });

  test('切换助手前用过、当前助手范围外的工具归入 outOfScopeUsedToolIds，不影响保留/禁用与启用结果', () => {
    const legacyUsage = aggregateSessionToolUsage([
      {
        role: 'assistant',
        executionLog: [
          toolExec('legacy_tool', 'success'),
          toolExec('fetch_url', 'success'),
          toolExec('mcp_ex_x', 'success'),
        ],
      },
    ]);
    const plan = computeToolUsageTrimPlan({
      ...baseParams,
      usage: legacyUsage,
      enabledTools: ['fetch_url', 'unused_tool'],
    });
    expect(plan.outOfScopeUsedToolIds).toEqual(['legacy_tool', 'mcp_ex_x']);
    expect(plan.keptToolIds).toEqual(['fetch_url']);
    expect(plan.disabledToolIds).toEqual(['unused_tool']);
    expect(plan.newEnabledTools).toEqual(['fetch_url']);
    expect(plan.newEnabledTools).not.toContain('legacy_tool');
  });

  test('子任务合并日志与失败调用同样计为已使用', () => {
    const subUsage = aggregateSessionToolUsage([
      {
        role: 'assistant',
        executionLog: [
          { id: 'st1', nodeType: 'tool_exec', status: 'failed', action: { name: 'agent_file' }, duration: 10, timestamp: '2026-12-27T10:00:00Z', isSubtask: true, subtaskName: 'FILE' },
        ],
      },
    ]);
    const plan = computeToolUsageTrimPlan({
      usage: subUsage,
      enabledTools: ['agent_file', 'unused_tool'],
      mcpClosedServers: [],
      regularCatalog: [{ id: 'agent_file' }, { id: 'unused_tool' }],
      mcpServices: [],
    });
    expect(plan.keptToolIds).toEqual(['agent_file']);
    expect(plan.disabledToolIds).toEqual(['unused_tool']);
  });
});
