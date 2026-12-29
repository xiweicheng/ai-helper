// execution-evidence 单元测试：历史工具执行记录还原为原生 tool_calls 回放 + 接入 selectHistoryForSend
import { describe, test, expect } from 'vitest';
import {
  summarizeToolParams,
  extractExecutionToolRecords,
  expandHistoryMessageForSend,
} from '../../src/shared/execution-evidence.js';
import { selectHistoryForSend } from '../../src/shared/context-usage.js';

const okEntry = (name, params, extra = {}) => ({
  nodeType: 'tool_exec',
  status: 'success',
  action: { name, params },
  ...extra,
});

describe('summarizeToolParams', () => {
  test('只提取白名单关键入参并截断超长值', () => {
    expect(summarizeToolParams({ action: 'write', path: 'src/a.js', content: 'x'.repeat(5000) }))
      .toBe('action=write, path=src/a.js');
    const long = summarizeToolParams({ command: 'a'.repeat(300) });
    expect(long.startsWith('command=')).toBe(true);
    expect(long.length).toBeLessThan(100);
    expect(long.endsWith('…')).toBe(true);
  });

  test('空入参与非对象返回空串', () => {
    expect(summarizeToolParams(null)).toBe('');
    expect(summarizeToolParams({})).toBe('');
    expect(summarizeToolParams({ unknown: 'x' })).toBe('');
  });
});

describe('extractExecutionToolRecords', () => {
  test('非数组 / 空日志 / 非 tool_exec 节点 → 空数组（不臆造证据）', () => {
    expect(extractExecutionToolRecords(undefined)).toEqual([]);
    expect(extractExecutionToolRecords([])).toEqual([]);
    expect(extractExecutionToolRecords([{ nodeType: 'api_call', status: 'success', apiRequest: {} }])).toEqual([]);
  });

  test('提取成功/失败/取消的工具记录，失败带错误文案、取消标记 CANCELLED', () => {
    const records = extractExecutionToolRecords([
      okEntry('agent_file', { action: 'write', path: 'src/a.js' }),
      okEntry('agent_exec', { command: 'npm test' }, { status: 'failed', error: 'exit 1' }),
      okEntry('agent_exec', { command: 'rm -rf x' }, { status: 'cancelled' }),
    ]);
    expect(records).toHaveLength(3);
    expect(records[0]).toMatchObject({
      name: 'agent_file',
      status: 'success',
      paramsText: 'action=write, path=src/a.js',
      resultText: 'OK (action=write, path=src/a.js)',
    });
    expect(records[1].resultText).toBe('ERROR: exit 1');
    expect(records[2].resultText).toBe('CANCELLED');
  });

  test('超过上限时只保留最近 10 条', () => {
    const log = Array.from({ length: 15 }, (_, i) => okEntry('agent_exec', { command: `cmd${i}` }));
    const records = extractExecutionToolRecords(log);
    expect(records).toHaveLength(10);
    expect(records[0].paramsText).toBe('command=cmd5');
    expect(records[9].paramsText).toBe('command=cmd14');
  });
});

describe('expandHistoryMessageForSend', () => {
  test('非 assistant / 已有真实 tool_calls 的消息原样返回', () => {
    const userMsg = { role: 'user', content: '继续' };
    expect(expandHistoryMessageForSend(userMsg)).toEqual([userMsg]);
    const withToolCalls = { role: 'assistant', content: '', tool_calls: [{ id: 't1' }] };
    expect(expandHistoryMessageForSend(withToolCalls)).toEqual([withToolCalls]);
  });

  test('无工具执行记录的计划/文字回答：不追加任何文本附注，原样返回', () => {
    const plan = {
      role: 'assistant',
      content: '方案：第一步改 a.js……',
      executionLog: [{ nodeType: 'api_call', status: 'success', apiRequest: { messageCount: 2 } }],
      messageId: 'm1',
    };
    const out = expandHistoryMessageForSend(plan, 'm1');
    expect(out).toHaveLength(1);
    expect(out[0]).toBe(plan);
    expect(out[0].content).toBe('方案：第一步改 a.js……');
  });

  test('有工具执行记录：还原为 assistant(tool_calls) + tool 结果 + 原 assistant 文本', () => {
    const msg = {
      role: 'assistant',
      content: '第一步完成',
      executionLog: [okEntry('agent_file', { action: 'write', path: 'src/a.js' })],
      messageId: 'm4',
    };
    const out = expandHistoryMessageForSend(msg, 'm4');
    expect(out).toHaveLength(3);
    expect(out[0].role).toBe('assistant');
    expect(out[0].content).toBe('');
    expect(out[0].tool_calls).toHaveLength(1);
    expect(out[0].tool_calls[0].type).toBe('function');
    expect(out[0].tool_calls[0].id).toBe('call_hist_m4_0');
    expect(out[0].tool_calls[0].function.name).toBe('agent_file');
    expect(JSON.parse(out[0].tool_calls[0].function.arguments)).toEqual({ action: 'write', path: 'src/a.js' });

    expect(out[1].role).toBe('tool');
    expect(out[1].tool_call_id).toBe('call_hist_m4_0');
    expect(out[1].content).toBe('OK (action=write, path=src/a.js)');

    expect(out[2].role).toBe('assistant');
    expect(out[2].content).toBe('第一步完成');
    // 原消息不被修改
    expect(msg.content).toBe('第一步完成');
    expect(msg.tool_calls).toBeUndefined();
  });

  test('多段数组 content：工具回放后保留原多段消息', () => {
    const msg = {
      role: 'assistant',
      content: [{ type: 'text', text: '如图' }],
      executionLog: [okEntry('agent_file', { action: 'read', path: 'a.png' })],
      messageId: 'm5',
    };
    const out = expandHistoryMessageForSend(msg, 'm5');
    expect(out).toHaveLength(3);
    expect(out[2].content).toEqual([{ type: 'text', text: '如图' }]);
  });

  test('tool_call id 按 seed 确定性生成，非法字符被规范化', () => {
    const msg = {
      role: 'assistant',
      content: '完成',
      executionLog: [okEntry('agent_exec', { command: 'pwd' }), okEntry('agent_file', { path: 'a.js' })],
    };
    const out = expandHistoryMessageForSend(msg, 'sess-1/msg:2');
    expect(out[0].tool_calls.map((c) => c.id)).toEqual(['call_hist_sess_1_msg_2_0', 'call_hist_sess_1_msg_2_1']);
    expect(out[1].tool_call_id).toBe('call_hist_sess_1_msg_2_0');
    expect(out[2].tool_call_id).toBe('call_hist_sess_1_msg_2_1');
  });
});

describe('selectHistoryForSend 接入结构化执行证据', () => {
  const current = { role: 'user', content: '继续', messageId: 'm5' };

  test('已执行轮带回放 tool_calls + tool 结果，计划轮保持纯文本（不再往正文注入附注）', () => {
    const history = [
      { role: 'user', content: '给个方案', messageId: 'm1' },
      {
        role: 'assistant',
        content: '方案：第一步改 a.js……',
        executionLog: [{ nodeType: 'api_call', status: 'success', apiRequest: { messageCount: 2, toolCount: 5 } }],
        messageId: 'm2',
      },
      { role: 'user', content: '执行吧', messageId: 'm3' },
      {
        role: 'assistant',
        content: '第一步完成',
        executionLog: [okEntry('agent_file', { action: 'write', path: 'src/a.js' })],
        messageId: 'm4',
      },
    ];
    const r = selectHistoryForSend(history, { isolateChat: true, currentMessage: current });
    const planMsg = r.messages.find((m) => m.content === '方案：第一步改 a.js……');
    expect(planMsg).toBeTruthy();
    expect(planMsg.content).not.toContain('未调用任何工具');
    expect(planMsg.content).not.toContain('执行记录');
    // 第 1 步变成真实 tool_calls + tool 结果 + 原文本
    const callMsg = r.messages.find((m) => m.role === 'assistant' && m.tool_calls);
    expect(callMsg.tool_calls[0].function.name).toBe('agent_file');
    const toolMsg = r.messages.find((m) => m.role === 'tool');
    expect(toolMsg.tool_call_id).toBe(callMsg.tool_calls[0].id);
    expect(toolMsg.content).toContain('action=write, path=src/a.js');
    // 原历史消息保持纯净（UI/存储不受影响）
    expect(history[1].content).toBe('方案：第一步改 a.js……');
    expect(history[3].content).toBe('第一步完成');
    // 消息以当前用户消息结尾
    expect(r.messages[r.messages.length - 1]).toEqual(current);
  });

  test('无 executionLog 字段 / 空日志的历史消息保持原样', () => {
    const history = [
      { role: 'assistant', content: '普通回答', messageId: 'm1' },
      { role: 'assistant', content: '旧会话回答', executionLog: [], messageId: 'm2' },
    ];
    const r = selectHistoryForSend(history, { isolateChat: true, currentMessage: current });
    expect(r.messages[0].content).toBe('普通回答');
    expect(r.messages[1].content).toBe('旧会话回答');
    expect(r.messages.some((m) => m.tool_calls)).toBe(false);
  });

  test('功能开关关闭（includeExecutionEvidence=false）→ 完全按旧行为不展开回放', () => {
    const history = [
      {
        role: 'assistant',
        content: '第一步完成',
        executionLog: [okEntry('agent_file', { action: 'write', path: 'src/a.js' })],
        messageId: 'm1',
      },
    ];
    const r = selectHistoryForSend(history, {
      isolateChat: true,
      currentMessage: current,
      includeExecutionEvidence: false,
    });
    expect(r.messages[0].content).toBe('第一步完成');
    expect(r.messages.some((m) => m.tool_calls)).toBe(false);
    expect(r.messages.some((m) => m.role === 'tool')).toBe(false);
  });
});
