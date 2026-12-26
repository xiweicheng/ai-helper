// @vitest-environment jsdom
// test/unit/session-persist-state.unit.test.js - 跨会话写盘（persistSessionState）行为测试
// 队列跨会话接力时目标会话不在面板上，写回必须走显式 sessionId，且只覆盖显式传入的字段
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (relPath) => readFileSync(join(ROOT, relPath), 'utf-8');

const noop = () => {};
globalThis.chrome = {
  storage: {
    local: {
      get: (keys, cb) => {
        if (typeof cb === 'function') { cb({}); return; }
        return Promise.resolve({});
      },
      set: noop,
      remove: () => Promise.resolve(),
    },
    onChanged: { addListener: noop },
    session: { set: () => Promise.resolve(), get: () => Promise.resolve({}), remove: () => Promise.resolve() },
  },
  runtime: { lastError: null, getManifest: () => ({ content_scripts: [{ js: [] }] }), getURL: (p) => p, sendMessage: (m, cb) => { if (typeof cb === 'function') cb({}); return Promise.resolve({}); } },
};

// 内存版 IndexedDB 桩：只实现本用例覆盖的接口
const SESSIONS = new Map();
const putSession = vi.fn(async (s) => { SESSIONS.set(s.id, JSON.parse(JSON.stringify(s))); return true; });
const getSession = vi.fn(async (id) => (SESSIONS.has(id) ? JSON.parse(JSON.stringify(SESSIONS.get(id))) : null));
let updateQueue = Promise.resolve();
// 模拟「两个写入口交错」：在事务读取最新记录前，由另一个入口先落库
let beforeUpdate = null;
const updateSession = vi.fn((id, mutator) => {
  const run = async () => {
    if (beforeUpdate) {
      const fn = beforeUpdate;
      beforeUpdate = null;
      fn();
    }
    const current = await getSession(id);
    if (!current) return false;
    const updated = mutator(current);
    return updated ? putSession(updated) : true;
  };
  const result = updateQueue.then(run, run);
  updateQueue = result.then(() => undefined, () => undefined);
  return result;
});

vi.mock('../../src/storage/db.js', () => ({
  appendMessageToSession: async () => true,
  getSession: (...args) => getSession(...args),
  updateSession: (...args) => updateSession(...args),
  putSession: (...args) => putSession(...args),
  getAllSessions: async () => Array.from(SESSIONS.values()),
  getActiveSessionId: async () => null,
  deleteSession: async () => {},
  deleteReactCheckpoint: async () => {},
}));
vi.mock('../../src/side_panel/doc-images.js', () => ({
  removeDocImageSnapshot: vi.fn(async () => {}),
}));

const { appendMessageToSession, persistSessionState, saveCurrentSession, setSessionWorkdirBinding, serializeMessageHistory } = await import('../../src/storage/session-store.js');
const { saveCurrentSession: saveCurrentSessionViaManager } = await import('../../src/side_panel/session-manager.js');
const state = (await import('../../src/side_panel/state.js')).default;

function seed(id, extra = {}) {
  SESSIONS.set(id, {
    id,
    title: `t-${id}`,
    model: 'disk-model',
    useTools: false,
    enabledTools: ['disk_tool'],
    agentId: 'disk-agent',
    temperature: 0.1,
    topP: 0.2,
    messageHistory: [{ role: 'user', content: 'old' }],
    createdAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  });
  return SESSIONS.get(id);
}

describe('persistSessionState', () => {
  beforeEach(() => {
    SESSIONS.clear();
    putSession.mockClear();
    getSession.mockClear();
    updateSession.mockClear();
    updateQueue = Promise.resolve();
    // 面板停在其他会话：写盘不得借用 state.activeSessionId
    state.activeSessionId = 'panel-session';
    state.currentModel = 'panel-model';
    state.messageHistory = [{ role: 'user', content: 'panel' }];
  });

  it('只覆盖显式传入的字段，其余保持磁盘原值', async () => {
    seed('s2');
    const ok = await persistSessionState('s2', { model: 'new-model', messageHistory: [{ role: 'user', content: 'hi' }] });

    expect(ok).toBe(true);
    const written = SESSIONS.get('s2');
    expect(written.model).toBe('new-model');
    expect(written.messageHistory).toEqual([expect.objectContaining({ role: 'user', content: 'hi' })]);
    // 未传入的会话态不被打扰（尤其不能串成面板当前会话的值）
    expect(written.title).toBe('t-s2');
    expect(written.useTools).toBe(false);
    expect(written.enabledTools).toEqual(['disk_tool']);
    expect(written.agentId).toBe('disk-agent');
    expect(written.temperature).toBe(0.1);
    expect(written.topP).toBe(0.2);
    expect(written.model).not.toBe(state.currentModel);
  });

  it('写入目标是入参 sessionId，与 state.activeSessionId 无关', async () => {
    seed('s2');
    seed('panel-session');
    await persistSessionState('s2', { useTools: true });

    expect(putSession).toHaveBeenCalledTimes(1);
    expect(putSession.mock.calls[0][0].id).toBe('s2');
    expect(SESSIONS.get('panel-session').useTools).toBe(false);
  });

  it('显式传入的采样参数与帮手生效（agentId 清空落 null）', async () => {
    seed('s2');
    await persistSessionState('s2', { temperature: 1.7, topP: 0.9, agentId: null, enabledTools: ['a', 'b'] });

    const written = SESSIONS.get('s2');
    expect(written.temperature).toBe(1.7);
    expect(written.topP).toBe(0.9);
    expect(written.agentId).toBeNull();
    expect(written.enabledTools).toEqual(['a', 'b']);
  });

  it('enabledTools 写入的是副本，外部数组后续变更不污染磁盘对象', async () => {
    seed('s2');
    const tools = ['x'];
    await persistSessionState('s2', { enabledTools: tools });
    tools.push('injected');
    expect(SESSIONS.get('s2').enabledTools).toEqual(['x']);
  });

  it('messageHistory 走白名单序列化，剥离运行时字段', async () => {
    seed('s2');
    await persistSessionState('s2', {
      messageHistory: [{
        role: 'assistant',
        content: 'ok',
        executionLog: [{ name: 'tool' }],
        messageId: 'm1',
        timestamp: '2026-10-25T00:00:00.000Z',
        contextBubbles: [{ type: 'file', name: 'a.txt' }],
        // 以下字段不应落盘
        streaming: true,
        el: {},
        rawHtml: '<p>x</p>',
      }],
    });

    const [saved] = SESSIONS.get('s2').messageHistory;
    expect(saved).toEqual({
      role: 'assistant',
      content: 'ok',
      executionLog: [{ name: 'tool' }],
      reflectionScore: undefined,
      wasRevised: false,
      htmlContent: undefined,
      messageId: 'm1',
      timestamp: '2026-10-25T00:00:00.000Z',
      contextBubbles: [{ type: 'file', name: 'a.txt' }],
      resumable: false,
    });
    expect(saved).not.toHaveProperty('streaming');
    expect(saved).not.toHaveProperty('el');
    expect(saved).not.toHaveProperty('rawHtml');
  });

  it('生成期间被其他路径追加的消息不被吞掉（磁盘独有段保留在本轮新段之前）', async () => {
    seed('s2', {
      messageHistory: [
        { role: 'user', content: 'm1', messageId: 'm1' },
        { role: 'assistant', content: 'm2', messageId: 'm2' },
      ],
    });
    // 快照 = dispatch 时读到的版本 + 本轮新增（u3 / a3）
    const snapshot = [
      { role: 'user', content: 'm1', messageId: 'm1' },
      { role: 'assistant', content: 'm2', messageId: 'm2' },
      { role: 'user', content: 'u3', messageId: 'u3' },
      { role: 'assistant', content: 'a3', messageId: 'a3' },
    ];
    // 模拟并发：生成期间另一条路径（任务恢复结果回写）往该会话追加了一条
    SESSIONS.get('s2').messageHistory = [...SESSIONS.get('s2').messageHistory, { role: 'assistant', content: 'resume-x' }];

    await persistSessionState('s2', { messageHistory: snapshot });

    expect(SESSIONS.get('s2').messageHistory.map((m) => m.content))
      .toEqual(['m1', 'm2', 'resume-x', 'u3', 'a3']);
  });

  it('无并发时快照尾部新段照常落盘（不因合并而重复旧消息）', async () => {
    seed('s2', {
      messageHistory: [
        { role: 'user', content: 'm1', messageId: 'm1' },
        { role: 'assistant', content: 'm2', messageId: 'm2' },
      ],
    });
    await persistSessionState('s2', {
      messageHistory: [
        { role: 'user', content: 'm1', messageId: 'm1' },
        { role: 'assistant', content: 'm2', messageId: 'm2' },
        { role: 'user', content: 'u3', messageId: 'u3' },
      ],
    });

    expect(SESSIONS.get('s2').messageHistory.map((m) => m.content)).toEqual(['m1', 'm2', 'u3']);
  });

  it('历史被整体替换时退回以快照为准（首条就对不上，不保留旧段）', async () => {
    seed('s2', { messageHistory: [{ role: 'user', content: 'legacy', messageId: 'old1' }] });
    await persistSessionState('s2', {
      messageHistory: [{ role: 'user', content: 'brand-new', messageId: 'n1' }],
    });

    expect(SESSIONS.get('s2').messageHistory.map((m) => m.content)).toEqual(['brand-new']);
  });

  it('目标会话不存在时返回 false 且不写盘', async () => {
    const ok = await persistSessionState('missing', { model: 'x' });
    expect(ok).toBe(false);
    expect(putSession).not.toHaveBeenCalled();
  });

  it('sessionId 为空时直接返回 false', async () => {
    expect(await persistSessionState('', { model: 'x' })).toBe(false);
    expect(await persistSessionState(null, { model: 'x' })).toBe(false);
    expect(putSession).not.toHaveBeenCalled();
  });

  it('刷新 updatedAt，便于会话列表按时序重排', async () => {
    seed('s2');
    await persistSessionState('s2', { model: 'm' });
    expect(SESSIONS.get('s2').updatedAt).toBeTruthy();
    expect(SESSIONS.get('s2').updatedAt).not.toBe('2026-01-01T00:00:00.000Z');
  });
});

describe('saveCurrentSession 并发与切换保护', () => {
  beforeEach(() => {
    SESSIONS.clear();
    putSession.mockClear();
    getSession.mockClear();
    updateSession.mockClear();
    updateQueue = Promise.resolve();
    beforeUpdate = null;
    state.enabledTools = [];
    state.sessionWorkdirOwner = null;
    state.sessionWorkdir = null;
  });

  it('读盘等待期间切到 B，保存 A 时仍使用进入函数时的 A 消息', async () => {
    seed('A');
    seed('B');
    state.activeSessionId = 'A';
    state.messageHistory = [{ role: 'user', content: 'a-user', messageId: 'a-user' }];

    let releaseRead;
    getSession.mockImplementationOnce(() => new Promise((resolve) => { releaseRead = resolve; }));
    const saving = saveCurrentSession();
    state.activeSessionId = 'B';
    state.messageHistory = [{ role: 'user', content: 'b-user', messageId: 'b-user' }];
    releaseRead(JSON.parse(JSON.stringify(SESSIONS.get('A'))));
    await saving;
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(SESSIONS.get('A').messageHistory.map((m) => m.messageId)).toEqual(['a-user']);
    expect(SESSIONS.get('B').messageHistory.map((m) => m.content)).toEqual(['old']);
  });

  it('内存尚未回填磁盘新消息时，保存不得覆盖掉磁盘独有尾部', async () => {
    seed('A', {
      messageHistory: [{ role: 'user', content: 'old', messageId: 'm1' }],
    });
    state.activeSessionId = 'A';
    state.messageHistory = [{ role: 'user', content: 'old', messageId: 'm1' }];
    SESSIONS.get('A').messageHistory.push({ role: 'assistant', content: 'background-new', messageId: 'm2' });

    await saveCurrentSession();
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(SESSIONS.get('A').messageHistory.map((m) => m.messageId)).toEqual(['m1', 'm2']);
  });

  it('更新已有回答内容时不得把磁盘旧版本作为新消息重复追加', async () => {
    seed('A', {
      messageHistory: [
        { role: 'user', content: 'old', messageId: 'm1' },
        { role: 'assistant', content: 'draft', messageId: 'a2' },
      ],
    });
    state.activeSessionId = 'A';
    state.messageHistory = [
      { role: 'user', content: 'old', messageId: 'm1' },
      { role: 'assistant', content: 'final', messageId: 'a2' },
    ];

    await saveCurrentSession();

    expect(SESSIONS.get('A').messageHistory.map((m) => [m.messageId, m.content])).toEqual([
      ['m1', 'old'],
      ['a2', 'final'],
    ]);
  });

  it('磁盘已有更新的用户提问时，「最近提问」按合并后的历史重算', async () => {
    seed('A', {
      messageHistory: [
        { role: 'user', content: 'q1', messageId: 'm1' },
        { role: 'assistant', content: 'a1', messageId: 'm2' },
      ],
      lastUserMessage: 'q1',
    });
    state.activeSessionId = 'A';
    // 面板内存有本轮流式回答，但还没回填其它上下文追加的新提问
    state.messageHistory = [
      { role: 'user', content: 'q1', messageId: 'm1' },
      { role: 'assistant', content: 'a1', messageId: 'm2' },
      { role: 'assistant', content: 'a2', messageId: 'm3' },
    ];
    SESSIONS.get('A').messageHistory.push({ role: 'user', content: 'q2', messageId: 'm4' });
    SESSIONS.get('A').lastUserMessage = 'q2';

    await saveCurrentSession();
    await new Promise((resolve) => setTimeout(resolve, 30));

    // 合并结果是 [m1, m2, m4, m3]：最近一次提问必须是磁盘追加的 q2，而不是快照里的 q1
    expect(SESSIONS.get('A').messageHistory.map((m) => m.messageId)).toEqual(['m1', 'm2', 'm4', 'm3']);
    expect(SESSIONS.get('A').lastUserMessage).toBe('q2');
  });

  it.each([
    { name: '尾部', disk: ['m1', 'm2', 'm3'], memory: ['m1', 'm2'], expected: ['m1', 'm2'] },
    { name: '中间', disk: ['m1', 'm2', 'm3'], memory: ['m1', 'm3'], expected: ['m1', 'm3'] },
  ])('显式替换历史时删除$name消息不得被磁盘合并恢复', async ({ disk, memory, expected }) => {
    const history = (ids) => ids.map((id) => ({ role: 'user', content: id, messageId: id }));
    seed('A', { messageHistory: history(disk) });
    state.activeSessionId = 'A';
    state.messageHistory = history(memory);

    await saveCurrentSessionViaManager({ replaceHistory: true });

    expect(SESSIONS.get('A').messageHistory.map((m) => m.messageId)).toEqual(expected);
  });

  it('两个并发相同 callId 的追加只能保留一条合并后的消息', async () => {
    seed('A', { messageHistory: [{ role: 'user', content: 'old', messageId: 'm1' }] });

    // 并发两条同 callId 的追加：去重与合并必须在事务内完成（跨上下文幂等）。
    // 注意：appendMessageToSession 已不再在事务外先 getSession，因此这里不能再用
    // getSession 的 mock 去控制时序；串行化由 updateSession 事务本身保证。
    const first = appendMessageToSession('A', { role: 'assistant', content: 'first', callId: 'same-call' });
    const second = appendMessageToSession('A', { role: 'assistant', content: 'second', callId: 'same-call', messageId: 'final-id' });
    await Promise.all([first, second]);

    const matches = SESSIONS.get('A').messageHistory.filter((m) => m.callId === 'same-call');
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ content: 'second', messageId: 'final-id' });
  });

  it('另一个面板实例已改目录时，本面板保存不得把新目录回滚成旧值', async () => {
    // 模拟侧边栏 + 独立窗口：磁盘已被另一个面板改成 /proj/new，本面板内存仍是旧值
    seed('A', {
      messageHistory: [{ role: 'user', content: 'old', messageId: 'm1' }],
      workdir: '/proj/new',
      workdirAgentId: 'agent-2',
    });
    state.activeSessionId = 'A';
    state.sessionWorkdirOwner = 'A';
    state.sessionWorkdir = '/proj/old';
    state.workdirAgentId = 'agent-1';
    state.messageHistory = [
      { role: 'user', content: 'old', messageId: 'm1' },
      { role: 'user', content: 'new', messageId: 'm2' },
    ];

    await saveCurrentSession();

    expect(SESSIONS.get('A').workdir).toBe('/proj/new');
    expect(SESSIONS.get('A').workdirAgentId).toBe('agent-2');
    // 内存态同步为磁盘值，避免 chip 一直显示旧目录
    expect(state.sessionWorkdir).toBe('/proj/new');
    expect(state.workdirAgentId).toBe('agent-2');
  });

  it('保存期间目录被另一个入口切换时，不得把新目录回滚成旧快照', async () => {
    seed('A', {
      messageHistory: [{ role: 'user', content: 'old', messageId: 'm1' }],
      workdir: '/proj/old',
      workdirAgentId: 'agent-1',
    });
    state.activeSessionId = 'A';
    state.sessionWorkdirOwner = 'A';
    state.sessionWorkdir = '/proj/old';
    state.workdirAgentId = 'agent-1';
    // 触发一次真实写入
    state.messageHistory = [
      { role: 'user', content: 'old', messageId: 'm1' },
      { role: 'user', content: 'new', messageId: 'm2' },
    ];
    // 保存进入事务前，用户已经切到新目录（setSessionWorkdirBinding 先落库）
    beforeUpdate = () => {
      const disk = SESSIONS.get('A');
      disk.workdir = '/proj/new';
      disk.workdirAgentId = 'agent-2';
    };

    await saveCurrentSession();

    expect(SESSIONS.get('A').workdir).toBe('/proj/new');
    expect(SESSIONS.get('A').workdirAgentId).toBe('agent-2');
    // 消息合并不受影响
    expect(SESSIONS.get('A').messageHistory.map((m) => m.messageId)).toEqual(['m1', 'm2']);
  });

  it('切目录只写目录字段并同步内存态', async () => {
    seed('A', { messageHistory: [{ role: 'user', content: 'old', messageId: 'm1' }], workdir: null });
    state.activeSessionId = 'A';
    state.sessionWorkdir = null;
    state.workdirAgentId = null;
    state.sessionWorkdirOwner = 'A';

    await expect(setSessionWorkdirBinding('A', '/proj/new', 'agent-2')).resolves.toBe(true);

    expect(SESSIONS.get('A').workdir).toBe('/proj/new');
    expect(SESSIONS.get('A').workdirAgentId).toBe('agent-2');
    expect(SESSIONS.get('A').messageHistory.map((m) => m.messageId)).toEqual(['m1']);
    expect(state.sessionWorkdir).toBe('/proj/new');
    expect(state.workdirAgentId).toBe('agent-2');
    expect(state.sessionWorkdirOwner).toBe('A');
  });

  it('切目录使用事务内局部更新，不做「读整条再整条覆盖」', () => {
    const source = read('src/storage/session-store.js');
    const start = source.indexOf('export async function setSessionWorkdirBinding');
    const end = source.indexOf('\nexport async function renameSession', start);
    const body = source.slice(start, end);
    expect(body).toContain('idb.updateSession(');
    expect(body).not.toContain('idb.putSession(');
  });

  it('后台追加与面板保存交叉读旧快照时，两类新消息都不能丢', async () => {
    seed('A', {
      messageHistory: [{ role: 'user', content: 'old', messageId: 'm1' }],
    });
    state.activeSessionId = 'A';
    state.messageHistory = [
      { role: 'user', content: 'old', messageId: 'm1' },
      { role: 'user', content: 'panel-new', messageId: 'u2' },
    ];
    // 保存进入最终事务（updateSession）之前，后台任务刚追加了一条：
    // 用 beforeUpdate 钩子注入，验证最终写入会与事务内最新记录合并，而不是覆盖。
    beforeUpdate = () => {
      const cur = JSON.parse(JSON.stringify(SESSIONS.get('A')));
      cur.messageHistory.push({ role: 'assistant', content: 'background-new', messageId: 'a3' });
      SESSIONS.set('A', cur);
    };

    await saveCurrentSession();

    expect(SESSIONS.get('A').messageHistory.map((m) => m.messageId)).toEqual(['m1', 'a3', 'u2']);
  });
});

describe('serializeMessageHistory', () => {
  it('空值安全，返回空数组', () => {
    expect(serializeMessageHistory()).toEqual([]);
    expect(serializeMessageHistory(null)).toEqual([]);
  });

  it('content 缺失落空串，executionLog 缺失落空数组', () => {
    const [msg] = serializeMessageHistory([{ role: 'user' }]);
    expect(msg.content).toBe('');
    expect(msg.executionLog).toEqual([]);
  });
});
