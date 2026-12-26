// @vitest-environment jsdom
// 存储层两条"低风险收敛"的安全网（先有测试，再改实现）
//
// 变更 1：appendMessageToSession 不再在事务外先整条 getSession（只为看 deletedAt），
//         deletedAt 判断只保留事务内那一份 —— 少一次 MB 级反序列化。
//         关键风险：updateSession 对"找到了但 mutator 返回 null"仍返回 true，
//         所以"回收站会话必须返回 false"只能靠 writeAllowed 兜住。
// 变更 2：switchAwayFromArchived 的 loadSessions 只用于挑下一个会话，改读摘要即可；
//         但 archiveSessionFlow 里 !wasActive 分支的 loadSessions() 会给 state.sessions
//         用，那里必须保留完整记录 —— 两个调用点绝不能一起改。
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  runtime: {
    lastError: null,
    getManifest: () => ({ content_scripts: [{ js: [] }] }),
    getURL: (p) => p,
    sendMessage: (m, cb) => { if (typeof cb === 'function') cb({}); return Promise.resolve({}); },
  },
};

const clone = (v) => (v === null || v === undefined ? v : JSON.parse(JSON.stringify(v)));
const SESSIONS = new Map();
const getSessionMock = vi.fn();
const updateSessionMock = vi.fn();

vi.mock('../../src/storage/db.js', () => ({
  getSession: (...args) => getSessionMock(...args),
  // 与真实实现同语义：会话不存在 → false；找到了但 mutator 返回 null（不写）→ 仍然是 true
  updateSession: (id, mutator) => updateSessionMock(id, (session) => {
    const next = mutator(clone(session));
    if (next) SESSIONS.set(id, clone(next));
    return next;
  }),
  putSession: async (s) => { SESSIONS.set(s.id, clone(s)); return true; },
  getAllSessions: async () => Array.from(SESSIONS.values()).map(clone),
  getAllSessionSummaries: async () => Array.from(SESSIONS.values()).map((s) => {
    const { messageHistory, ...rest } = clone(s);
    return { ...rest, messageCount: Array.isArray(messageHistory) ? messageHistory.length : 0 };
  }),
  getActiveSessionId: async () => 's1',
  setActiveSessionId: async () => {},
  deleteSession: async () => {},
  deleteReactCheckpoint: async () => {},
  buildSessionSummary: (s) => s,
}));

vi.mock('../../src/side_panel/doc-images.js', () => ({
  removeDocImageSnapshot: vi.fn(async () => {}),
}));

const { appendMessageToSession } = await import('../../src/storage/session-store.js');

function seed(id, extra = {}) {
  SESSIONS.set(id, {
    id,
    title: `t-${id}`,
    messageHistory: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  });
}

beforeEach(() => {
  SESSIONS.clear();
  getSessionMock.mockReset();
  updateSessionMock.mockReset();
  // getSession 实现：读内存表
  getSessionMock.mockImplementation(async (id) => clone(SESSIONS.get(id) || null));
  // updateSession 实现：走真实语义（存在 → 调 mutator；不存在 → false）
  updateSessionMock.mockImplementation(async (id, mutator) => {
    const cur = SESSIONS.get(id);
    if (!cur) return false;
    mutator(cur);
    return true;
  });
});

describe('appendMessageToSession 返回值与落库语义', () => {
  it('正常追加：返回 true，消息进库并刷新 updatedAt', async () => {
    seed('s1');
    const ok = await appendMessageToSession('s1', { role: 'user', content: '你好' });

    expect(ok).toBe(true);
    const saved = SESSIONS.get('s1');
    expect(saved.messageHistory).toHaveLength(1);
    expect(saved.messageHistory[0].content).toBe('你好');
    expect(saved.messageHistory[0].messageId).toBeTruthy();
    expect(saved.updatedAt).toBeTruthy();
    expect(saved.isGenerating).toBe(false);
  });

  it('回收站会话：必须返回 false 且不落库（updateSession 自己会返回 true，不能直接透传）', async () => {
    seed('s1', { deletedAt: '2026-10-01T00:00:00.000Z' });

    const ok = await appendMessageToSession('s1', { role: 'assistant', content: '迟到结果' });

    expect(ok, '回收站会话的迟到写入必须被拒绝并如实返回 false').toBe(false);
    expect(SESSIONS.get('s1').messageHistory).toHaveLength(0);
  });

  it('会话不存在：返回 false，且不能写出一份空记录', async () => {
    const ok = await appendMessageToSession('missing', { role: 'user', content: 'x' });
    expect(ok).toBe(false);
    expect(SESSIONS.has('missing')).toBe(false);
  });

  it('同一 callId 只落一条（跨上下文幂等），并合并字段', async () => {
    seed('s1');
    await appendMessageToSession('s1', { role: 'assistant', content: '过程', callId: 'c1' });
    await appendMessageToSession('s1', { role: 'assistant', content: '终态', callId: 'c1', resumable: false });

    const history = SESSIONS.get('s1').messageHistory;
    expect(history).toHaveLength(1);
    expect(history[0].content).toBe('终态');
    expect(history[0].callId).toBe('c1');
    expect(history[0].messageId).toBeTruthy();
  });

  it('同步维护「最近提问」摘要字段：只认用户消息，压平空白并截断', async () => {
    seed('s1');
    await appendMessageToSession('s1', { role: 'user', content: '第一个问题' });
    expect(SESSIONS.get('s1').lastUserMessage).toBe('第一个问题');

    // 追加回答不应把「最近提问」改成回答内容
    await appendMessageToSession('s1', { role: 'assistant', content: '很长的回答' });
    expect(SESSIONS.get('s1').lastUserMessage).toBe('第一个问题');

    // 带图提问：content 是多模态数组，必须只抽文本，不能把 base64 当正文
    await appendMessageToSession('s1', {
      role: 'user',
      content: [{ type: 'text', text: '  最新 \n 追问  ' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,xxxx' } }],
    });
    expect(SESSIONS.get('s1').lastUserMessage).toBe('最新 追问');
  });
});

describe('appendMessageToSession 实现守卫（避免把整条读加回来 / 丢掉 writeAllowed）', () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const ROOT = path.resolve(__dirname, '../..');
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

  function appendBody() {
    const src = read('src/storage/session-store.js');
    const start = src.indexOf('export async function appendMessageToSession');
    expect(start).toBeGreaterThan(0);
    const end = src.indexOf(' * 生成唯一会话 ID', start);
    expect(end).toBeGreaterThan(start);
    return src.slice(start, end);
  }

  it('事务外不再为了 deletedAt 先整条读一次', () => {
    const body = appendBody();
    const updateIdx = body.indexOf('idb.updateSession(');
    expect(updateIdx).toBeGreaterThan(0);
    // updateSession 之前不允许出现 getSession
    expect(body.slice(0, updateIdx)).not.toContain('idb.getSession(');
  });

  it('事务内 deletedAt → return null，且返回值仍由 writeAllowed 把关', () => {
    const body = appendBody();
    expect(body).toContain('if (session.deletedAt) {');
    expect(body).toContain('return null;');
    expect(body).toMatch(/return saved && writeAllowed;/);
  });
});

describe('归档链路只改"挑下一个会话"的那次读（源码守卫）', () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const ROOT = path.resolve(__dirname, '../..');
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

  it('switchAwayFromArchived 只读摘要（结果仅用于挑下一个会话）', () => {
    const src = read('src/side_panel/session-manager-ui.js');
    const start = src.indexOf('async function switchAwayFromArchived');
    expect(start).toBeGreaterThan(0);
    const body = src.slice(start, src.indexOf('async function refreshArchiveEntryCount', start));
    expect(body).toContain('loadSessions({ withActiveHistory: false })');
    // 这次结果不能顺手赋给 state.sessions（否则摘要会顶掉完整记录）
    expect(body).not.toContain('state.sessions =');
  });

  it('archiveSessionFlow 的非当前会话分支保留完整读（要赋给 state.sessions 并重绘）', () => {
    const src = read('src/side_panel/session-manager-ui.js');
    const start = src.indexOf('export async function archiveSessionFlow');
    expect(start).toBeGreaterThan(0);
    const body = src.slice(start, src.indexOf('async function switchAwayFromArchived', start));
    expect(body).toContain('state.sessions = sessionsData.list;');
    expect(body).toContain('await loadSessions();');
    expect(body).not.toContain('withActiveHistory');
  });
});
