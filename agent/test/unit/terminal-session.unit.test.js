// agent/test/unit/terminal-session.unit.test.js
// PTY 终端会话：尺寸归一、环形缓冲裁剪，以及真实 PTY 的输入/输出链路
// 运行：node --test agent/test/unit/terminal-session.unit.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeTerminalSize,
  appendTerminalBuffer,
  isTerminalAvailable,
  createTerminalSession,
  attachTerminalClient,
  handleTerminalClientMessage,
  detachTerminalClient,
  closeTerminalSession,
  listTerminalSessions,
} from '../../src/terminal.js';

describe('normalizeTerminalSize', () => {
  test('缺省值 80x24，越界值被夹紧', () => {
    assert.deepEqual(normalizeTerminalSize(), { cols: 80, rows: 24 });
    assert.deepEqual(normalizeTerminalSize(1, 1), { cols: 20, rows: 5 });
    assert.deepEqual(normalizeTerminalSize(9999, 9999), { cols: 400, rows: 200 });
    assert.deepEqual(normalizeTerminalSize('120', '40'), { cols: 120, rows: 40 });
  });
});

describe('appendTerminalBuffer', () => {
  test('超出上限时只保留尾部，且不切断代理对', () => {
    const chunk = 'x'.repeat(1024);
    let buffer = '';
    for (let i = 0; i < 300; i++) buffer = appendTerminalBuffer(buffer, chunk);
    assert.ok(buffer.length <= 256 * 1024);
    assert.ok(buffer.endsWith(chunk.slice(-16)));

    const emoji = '😀';
    const limit = 256 * 1024;
    // 让裁剪点正好落在 emoji 的代理对中间：结果不能以孤立低代理项开头
    const trimmed = appendTerminalBuffer(`${'a'.repeat(limit)}${emoji}${'b'.repeat(limit - 1)}`, '');
    assert.ok(trimmed.length <= limit);
    assert.equal(/^[\uDC00-\uDFFF]/.test(trimmed), false);
  });
});

describe('PTY 会话链路', () => {
  test('创建会话→客户端输入→输出回传→关闭', async (t) => {
    if (!isTerminalAvailable()) {
      t.skip('PTY dependency not installed in this environment');
      return;
    }

    const session = createTerminalSession({ cwd: process.cwd(), cols: 80, rows: 24, sessionId: 'test-session' });
    assert.ok(session.termId.startsWith('t_'));

    const ws = {
      readyState: 1,
      sent: [],
      send(data) { this.sent.push(JSON.parse(data)); },
    };

    const attached = attachTerminalClient(session.termId, ws, { cols: 80, rows: 24 });
    assert.equal(attached, true);
    assert.equal(ws.sent[0].type, 'ready');

    handleTerminalClientMessage(session.termId, ws, JSON.stringify({ type: 'input', data: 'echo PTY_TEST_OK\r' }));

    const deadline = Date.now() + 8000;
    let output = '';
    while (Date.now() < deadline && !output.includes('PTY_TEST_OK')) {
      output = ws.sent.filter(m => m.type === 'output').map(m => m.data).join('');
      if (!output.includes('PTY_TEST_OK')) await new Promise(resolve => setTimeout(resolve, 100));
    }

    assert.ok(output.includes('PTY_TEST_OK'), `expected PTY output, got: ${JSON.stringify(output.slice(-200))}`);

    detachTerminalClient(session.termId, ws);
    assert.equal(closeTerminalSession(session.termId), true);
  });

  test('resize 报文缺参时忽略，不会把 PTY 尺寸改成默认 80x24', async (t) => {
    if (!isTerminalAvailable()) {
      t.skip('PTY dependency not installed in this environment');
      return;
    }

    const session = createTerminalSession({ cwd: process.cwd(), cols: 100, rows: 30, sessionId: 'test-resize' });
    const ws = {
      readyState: 1,
      sent: [],
      send(data) { this.sent.push(JSON.parse(data)); },
    };
    attachTerminalClient(session.termId, ws, { cols: 100, rows: 30 });

    const current = () => {
      const entry = listTerminalSessions().find(item => item.termId === session.termId);
      return { cols: entry.cols, rows: entry.rows };
    };

    // 合法 resize 正常生效
    handleTerminalClientMessage(session.termId, ws, JSON.stringify({ type: 'resize', cols: 120, rows: 40 }));
    assert.deepEqual(current(), { cols: 120, rows: 40 });

    // 缺参/非法 resize 被忽略，尺寸保持不变
    for (const msg of [
      { type: 'resize' },
      { type: 'resize', cols: 0, rows: 0 },
      { type: 'resize', cols: '130', rows: 45 },
    ]) {
      handleTerminalClientMessage(session.termId, ws, JSON.stringify(msg));
      assert.deepEqual(current(), { cols: 120, rows: 40 }, `unexpected resize for ${JSON.stringify(msg)}`);
    }

    detachTerminalClient(session.termId, ws);
    assert.equal(closeTerminalSession(session.termId), true);
  });
});
