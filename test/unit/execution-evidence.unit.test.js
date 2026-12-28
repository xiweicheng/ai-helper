// execution-evidence 单元测试：历史 assistant 消息的执行证据附录 + 接入 selectHistoryForSend
import { describe, test, expect } from 'vitest';
import {
  summarizeToolParams,
  buildExecutionEvidenceNote,
  annotateHistoryMessage,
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

describe('buildExecutionEvidenceNote', () => {
  test('executionLog 不是数组时返回空串（无记录不臆造证据）', () => {
    expect(buildExecutionEvidenceNote(undefined)).toBe('');
    expect(buildExecutionEvidenceNote(null)).toBe('');
  });

  test('空日志 / 无 Agent 运行痕迹（旧数据、纯对话、非 ReAct 的 usage 包装节点）→ 不标注，避免误导与 token 浪费', () => {
    expect(buildExecutionEvidenceNote([])).toBe('');
    expect(buildExecutionEvidenceNote([{ nodeType: 'usage', status: 'success' }])).toBe('');
    // 非流式 / 无工具路径把 usage 包装成 api_call，但没有 apiRequest 字段，不算 Agent 运行痕迹
    expect(buildExecutionEvidenceNote([
      { nodeType: 'api_call', nodeName: 'API Call', status: 'success', apiResponse: { tokenUsage: { total_tokens: 10 } } },
    ])).toBe('');
  });

  test('没有任何 tool_exec 但走过 Agent 循环（含带 apiRequest 的 api_call）→ 明确标注本轮未调用任何工具', () => {
    const note = buildExecutionEvidenceNote([
      { nodeType: 'api_call', status: 'success', apiRequest: { messageCount: 2, toolCount: 5 } },
      { nodeType: 'tool_exec', status: 'processing', action: { name: 'agent_file' } }, // 非终态不计入
    ]);
    expect(note).toContain('未调用任何工具');
    expect(note).not.toContain('agent_file');
  });

  test('有工具记录时列出名称、状态、关键入参；失败附错误原因', () => {
    const note = buildExecutionEvidenceNote([
      okEntry('agent_file', { action: 'write', path: 'src/a.js' }),
      { nodeType: 'tool_exec', status: 'failed', action: { name: 'agent_exec', params: { command: 'npm run build' } }, error: 'timeout' },
      { nodeType: 'tool_exec', status: 'cancelled', action: { name: 'manage_tab', params: {} }, error: 'user denied' },
    ]);
    expect(note).toContain('agent_file ✓ (action=write, path=src/a.js)');
    expect(note).toContain('agent_exec ✗ (command=npm run build)');
    expect(note).toContain('timeout');
    expect(note).toContain('manage_tab ⊘');
  });

  test('超过上限时只保留最近若干条并注明省略数量', () => {
    const entries = Array.from({ length: 15 }, (_, i) => okEntry('agent_file', { path: `f${i}.js` }));
    const note = buildExecutionEvidenceNote(entries);
    expect(note).toContain('5');
    expect(note).toContain('f14.js');
    expect(note).not.toContain('f0.js');
    expect(note.length).toBeLessThanOrEqual(1100);
  });
});

describe('annotateHistoryMessage', () => {
  test('非 assistant / 无 executionLog / 空 executionLog / 已有 tool_calls 的消息原样返回', () => {
    const user = { role: 'user', content: 'hi', executionLog: [] };
    expect(annotateHistoryMessage(user)).toBe(user);
    const legacy = { role: 'assistant', content: '方案如下' };
    expect(annotateHistoryMessage(legacy)).toBe(legacy);
    const emptyLog = { role: 'assistant', content: '旧数据无日志', executionLog: [] };
    expect(annotateHistoryMessage(emptyLog)).toBe(emptyLog);
    const realTools = { role: 'assistant', content: 'done', tool_calls: [{ id: 't1' }], executionLog: [] };
    expect(annotateHistoryMessage(realTools)).toBe(realTools);
  });

  test('字符串 content 追加证据但不修改原消息', () => {
    const msg = {
      role: 'assistant',
      content: '已按方案完成',
      executionLog: [{ nodeType: 'api_call', status: 'success', apiRequest: { messageCount: 2, toolCount: 5 } }],
    };
    const out = annotateHistoryMessage(msg);
    expect(out).not.toBe(msg);
    expect(out.content).toContain('已按方案完成');
    expect(out.content).toContain('未调用任何工具');
    expect(msg.content).toBe('已按方案完成');
  });

  test('多段数组 content 追加一个 text part', () => {
    const msg = {
      role: 'assistant',
      content: [{ type: 'text', text: '方案' }],
      executionLog: [okEntry('agent_file', { path: 'a.js' })],
    };
    const out = annotateHistoryMessage(msg);
    expect(Array.isArray(out.content)).toBe(true);
    expect(out.content).toHaveLength(2);
    expect(out.content[1].type).toBe('text');
    expect(out.content[1].text).toContain('agent_file ✓');
    expect(msg.content).toHaveLength(1);
  });
});

describe('selectHistoryForSend 接入执行证据', () => {
  const current = { role: 'user', content: '继续' };

  test('历史 assistant 消息带上其 executionLog 证据，原历史对象不受影响', () => {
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
    const planMsg = r.messages.find((m) => m.messageId === 'm2');
    const step1Msg = r.messages.find((m) => m.messageId === 'm4');
    expect(planMsg.content).toContain('未调用任何工具');
    expect(step1Msg.content).toContain('agent_file ✓ (action=write, path=src/a.js)');
    // 原历史消息保持纯净（UI/存储不受影响）
    expect(history[1].content).toBe('方案：第一步改 a.js……');
  });

  test('无 executionLog 字段 / 空日志的历史消息保持原样（不额外注入）', () => {
    const history = [
      { role: 'assistant', content: '普通回答', messageId: 'm1' },
      { role: 'assistant', content: '旧会话回答', executionLog: [], messageId: 'm2' },
    ];
    const r = selectHistoryForSend(history, { isolateChat: true, currentMessage: current });
    expect(r.messages[0].content).toBe('普通回答');
    expect(r.messages[1].content).toBe('旧会话回答');
  });

  test('过渡开关关闭（includeExecutionEvidence=false）→ 完全按旧行为不追加证据', () => {
    const history = [
      {
        role: 'assistant',
        content: '方案：第一步改 a.js……',
        executionLog: [{ nodeType: 'api_call', status: 'success', apiRequest: { messageCount: 2, toolCount: 5 } }],
        messageId: 'm1',
      },
      {
        role: 'assistant',
        content: '第一步完成',
        executionLog: [okEntry('agent_file', { action: 'write', path: 'src/a.js' })],
        messageId: 'm2',
      },
    ];
    const r = selectHistoryForSend(history, {
      isolateChat: true,
      currentMessage: current,
      includeExecutionEvidence: false,
    });
    expect(r.messages[0].content).toBe('方案：第一步改 a.js……');
    expect(r.messages[1].content).toBe('第一步完成');
  });
});
