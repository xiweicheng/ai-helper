// @vitest-environment jsdom
// project-context 单测：项目资产按「会话 + 工作目录」隔离，且旧响应不得覆盖当前会话
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

/** 可控的 chrome.runtime.sendMessage 替身：按 sessionId 记录请求并手动回调 */
function installChromeMock() {
  const pending = [];
  globalThis.chrome = {
    runtime: {
      lastError: null,
      sendMessage: (message, callback) => {
        pending.push({ message, callback });
      },
    },
  };
  return {
    pending,
    /** 立即响应当前所有排队请求 */
    respondAll(response) {
      for (const req of pending.splice(0)) req.callback(response);
    },
    /** 按会话响应：未命中的请求留在队列里 */
    respondFor(sessionId, response) {
      const rest = [];
      for (const req of pending) {
        if (req.message.sessionId === sessionId) req.callback(response);
        else rest.push(req);
      }
      pending.length = 0;
      pending.push(...rest);
    },
  };
}

async function loadModules() {
  vi.resetModules();
  const state = (await import('../../src/side_panel/state.js')).default;
  state.agentPlatform = { connected: true };
  state.activeSessionId = 'sA';
  state.sessionWorkdirOwner = 'sA';
  state.sessionWorkdir = '/proj/A';
  const mod = await import('../../src/side_panel/project-context.js');
  return { state, mod };
}

const A_CONTEXT = {
  success: true,
  prompt: 'A 项目提示词',
  commands: [{ slug: 'a-cmd', body: 'A 指令', enabled: true }],
  skills: [{ name: 'a-skill', slug: 'a-skill', enabled: true }],
};
const B_CONTEXT = {
  success: true,
  prompt: 'B 项目提示词',
  commands: [{ slug: 'b-cmd', body: 'B 指令', enabled: true }],
  skills: [{ name: 'b-skill', slug: 'b-skill', enabled: true }],
};

let chromeMock;

beforeEach(() => {
  chromeMock = installChromeMock();
});

afterEach(() => {
  delete globalThis.chrome;
});

describe('项目上下文作用域', () => {
  test('同一会话切换工作目录后请求失败，不得回退到上一个项目的数据', async () => {
    const { state, mod } = await loadModules();

    const first = mod.loadProjectContext({ apply: false });
    chromeMock.respondAll(A_CONTEXT);
    expect((await first).prompt).toBe('A 项目提示词');

    // 同会话换目录：即使 sessionId 相同，也已经是另一个项目作用域
    state.sessionWorkdir = '/proj/B';
    const second = mod.loadProjectContext({ apply: false });
    chromeMock.respondAll({ success: false, error: 'agent down' });

    expect(await second).toBeNull();
  });

  test('旧会话慢响应不得覆盖当前会话已应用的项目指令', async () => {
    const { state, mod } = await loadModules();

    // A 请求先发出但暂不返回
    const loadingA = mod.loadProjectContext({ sessionId: 'sA' });
    // 用户切到 B，B 先返回并应用
    state.activeSessionId = 'sB';
    state.sessionWorkdirOwner = 'sB';
    state.sessionWorkdir = '/proj/B';
    const loadingB = mod.loadProjectContext({ sessionId: 'sB' });
    chromeMock.respondFor('sB', B_CONTEXT);
    await loadingB;

    expect(state.projectCommands.map((c) => c.code)).toEqual(['b-cmd']);

    // A 的慢响应此时才回来
    chromeMock.respondFor('sA', A_CONTEXT);
    await loadingA;

    expect(state.projectCommands.map((c) => c.code)).toEqual(['b-cmd']);
    expect(state.projectSkills.map((s) => s.name)).toEqual(['b-skill']);
  });

  test('apply=false 的面板加载不写共享状态', async () => {
    const { state, mod } = await loadModules();

    const loading = mod.loadProjectContext({ sessionId: 'sA', apply: false });
    chromeMock.respondAll(A_CONTEXT);
    await loading;

    expect(state.projectContext).toBeNull();
    expect(state.projectCommands).toEqual([]);
  });
});
