// 回归：action 级并行白名单 + manage_cookies 确认粒度
import { describe, test, expect } from 'vitest';
import {
  RAW_TOOLS,
  PARALLELIZABLE_TOOLS,
  PARALLELIZABLE_ACTION_MAP,
  CONFIRMATION_REQUIRED_TOOLS,
  CONFIRMATION_ACTION_MAP,
  isToolCallParallelizable,
} from '../../src/background/constants.js';

const byId = id => RAW_TOOLS.find(t => t.id === id);

describe('PARALLELIZABLE_ACTION_MAP 派生与定义', () => {
  test('仅保守只读 action 进入并行白名单', () => {
    const entries = Object.fromEntries(
      Object.entries(PARALLELIZABLE_ACTION_MAP).map(([id, set]) => [id, [...set].sort()])
    );
    expect(entries).toEqual({
      manage_storage: ['get'],
      manage_cookies: ['get', 'list'],
      download_file: ['list', 'status'],
      manage_todo: ['list'],
      manage_schedule: ['list'],
      agent_file: ['list', 'read', 'trash_list'],
      manage_agent: ['list'],
      agent_memory: ['recall'],
    });
  });

  test('并行 action 均为小写、在 action 枚举内，且不与确认 action 重叠', () => {
    for (const tool of RAW_TOOLS) {
      const actions = tool.parallelizableActions;
      if (!actions) continue;
      expect(Array.isArray(actions), `${tool.id} parallelizableActions 非数组`).toBe(true);
      const enumActions = tool.function.parameters?.properties?.action?.enum || [];
      const confirmActions = tool.confirmationActions || [];
      for (const action of actions) {
        expect(typeof action, `${tool.id} action 非字符串`).toBe('string');
        expect(action, `${tool.id}.${action} 必须小写`).toBe(action.toLowerCase());
        expect(enumActions, `${tool.id}.${action} 不在 action 枚举中`).toContain(action);
        expect(confirmActions, `${tool.id}.${action} 同时要求确认，不可并行`).not.toContain(action);
      }
    }
  });

  test('工具级 parallelizable 与 action 级白名单不重复声明', () => {
    for (const id of Object.keys(PARALLELIZABLE_ACTION_MAP)) {
      expect(PARALLELIZABLE_TOOLS.has(id), `${id} 已工具级并行，不应再声明 action 白名单`).toBe(false);
    }
  });
});

describe('isToolCallParallelizable', () => {
  test('工具级可并行工具保持全部 action 可并行', () => {
    expect(isToolCallParallelizable('page_content', {})).toBe(true);
    expect(isToolCallParallelizable('web_search', { query: 'x' })).toBe(true);
    expect(isToolCallParallelizable('web_search', null)).toBe(true);
  });

  test('manage_storage 仅 get 可并行', () => {
    expect(isToolCallParallelizable('manage_storage', { action: 'get', storage: 'local' })).toBe(true);
    expect(isToolCallParallelizable('manage_storage', { action: 'GET' })).toBe(true);
    expect(isToolCallParallelizable('manage_storage', { action: 'set' })).toBe(false);
    expect(isToolCallParallelizable('manage_storage', { action: 'clear' })).toBe(false);
    expect(isToolCallParallelizable('manage_storage', {})).toBe(false);
  });

  test('manage_cookies 仅 get/list 可并行', () => {
    expect(isToolCallParallelizable('manage_cookies', { action: 'get' })).toBe(true);
    expect(isToolCallParallelizable('manage_cookies', { action: 'list' })).toBe(true);
    expect(isToolCallParallelizable('manage_cookies', { action: 'set' })).toBe(false);
    expect(isToolCallParallelizable('manage_cookies', { action: 'remove' })).toBe(false);
    expect(isToolCallParallelizable('manage_cookies', { action: 'clear' })).toBe(false);
  });

  test('download_file 仅 list/status 可并行', () => {
    expect(isToolCallParallelizable('download_file', { action: 'list' })).toBe(true);
    expect(isToolCallParallelizable('download_file', { action: 'status' })).toBe(true);
    expect(isToolCallParallelizable('download_file', { action: 'start' })).toBe(false);
    expect(isToolCallParallelizable('download_file', { action: 'cancel' })).toBe(false);
  });

  test('agent_file 仅 read/list/trash_list 可并行', () => {
    expect(isToolCallParallelizable('agent_file', { action: 'read' })).toBe(true);
    expect(isToolCallParallelizable('agent_file', { action: 'list' })).toBe(true);
    expect(isToolCallParallelizable('agent_file', { action: 'trash_list' })).toBe(true);
    expect(isToolCallParallelizable('agent_file', { action: 'write' })).toBe(false);
    expect(isToolCallParallelizable('agent_file', { action: 'delete' })).toBe(false);
    expect(isToolCallParallelizable('agent_file', { action: 'download' })).toBe(false);
    expect(isToolCallParallelizable('agent_file', { action: 'trash_restore' })).toBe(false);
  });

  test('manage_todo / manage_schedule 仅 list 可并行', () => {
    for (const tool of ['manage_todo', 'manage_schedule']) {
      expect(isToolCallParallelizable(tool, { action: 'list' })).toBe(true);
      expect(isToolCallParallelizable(tool, { action: 'create' })).toBe(false);
      expect(isToolCallParallelizable(tool, { action: 'update' })).toBe(false);
      expect(isToolCallParallelizable(tool, { action: 'delete' })).toBe(false);
    }
  });

  test('manage_agent 仅 list、agent_memory 仅 recall 可并行', () => {
    expect(isToolCallParallelizable('manage_agent', { action: 'list' })).toBe(true);
    expect(isToolCallParallelizable('manage_agent', { action: 'switch' })).toBe(false);
    expect(isToolCallParallelizable('agent_memory', { action: 'recall' })).toBe(true);
    expect(isToolCallParallelizable('agent_memory', { action: 'store' })).toBe(false);
    expect(isToolCallParallelizable('agent_memory', { action: 'manage' })).toBe(false);
  });

  test('未知工具、缺失/非法 action、非法 args 默认不可并行', () => {
    expect(isToolCallParallelizable('unknown_tool', { action: 'get' })).toBe(false);
    expect(isToolCallParallelizable('manage_storage', undefined)).toBe(false);
    expect(isToolCallParallelizable('manage_storage', 'get')).toBe(false);
    expect(isToolCallParallelizable('manage_storage', { action: 123 })).toBe(false);
    expect(isToolCallParallelizable('manage_storage', { action: '' })).toBe(false);
  });
});

describe('manage_cookies 确认粒度', () => {
  test('工具本身不再整体确认，get/list 只读放行，写操作走 action 级确认', () => {
    const cookies = byId('manage_cookies');
    expect(cookies.requiresConfirmation).toBe(false);
    expect(cookies.confirmationActions).toEqual(['set', 'remove', 'clear']);
    expect(CONFIRMATION_REQUIRED_TOOLS.has('manage_cookies')).toBe(false);
    expect(CONFIRMATION_ACTION_MAP.manage_cookies).toEqual(['set', 'remove', 'clear']);
    expect(cookies.function.parameters.properties.action.enum).toEqual(['get', 'set', 'remove', 'clear', 'list']);
  });
});
