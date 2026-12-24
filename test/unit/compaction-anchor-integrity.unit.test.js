// test/unit/compaction-anchor-integrity.unit.test.js
// 压缩锚点完整性：压缩记录靠 messageId 定位"摘要替代到哪一条"。
// 历史消息缺 messageId，或分叉复制后 id 全部重生成但压缩记录照搬旧锚点，
// 都会让记录永久判「压缩点已失效」——每次发送都跳过压缩，用户看到的就是
// 「压缩一直不成功」且历史全量下发。
import { describe, it, expect, vi, beforeEach } from 'vitest';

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

const SESSIONS = new Map();

vi.mock('../../src/storage/db.js', () => ({
  getSession: async (id) => (SESSIONS.has(id) ? JSON.parse(JSON.stringify(SESSIONS.get(id))) : null),
  updateSession: async (id, mutator) => {
    const current = SESSIONS.has(id) ? JSON.parse(JSON.stringify(SESSIONS.get(id))) : null;
    if (!current) return false;
    const updated = mutator(current);
    if (updated) SESSIONS.set(id, JSON.parse(JSON.stringify(updated)));
    return true;
  },
  putSession: async (s) => { SESSIONS.set(s.id, JSON.parse(JSON.stringify(s))); return true; },
  getAllSessions: async () => Array.from(SESSIONS.values()),
  getActiveSessionId: async () => null,
  setActiveSessionId: async () => true,
  deleteSession: async () => {},
  deleteReactCheckpoint: async () => {},
}));
vi.mock('../../src/side_panel/doc-images.js', () => ({
  removeDocImageSnapshot: vi.fn(async () => {}),
}));

const { appendMessageToSession, duplicateSession } = await import('../../src/storage/session-store.js');
const { normalizeCompaction } = await import('../../src/shared/context-usage.js');

function seed(id, { history = [], compaction = null } = {}) {
  SESSIONS.set(id, {
    id,
    title: `t-${id}`,
    messageHistory: history,
    contextCompaction: compaction || undefined,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
}

beforeEach(() => SESSIONS.clear());

describe('appendMessageToSession 补齐 messageId', () => {
  it('新增消息缺 id 时自动生成（后台兜底写入/定时任务等路径）', async () => {
    seed('s1');
    await appendMessageToSession('s1', { role: 'assistant', content: 'x' });
    const [msg] = SESSIONS.get('s1').messageHistory;
    expect(typeof msg.messageId).toBe('string');
    expect(msg.messageId.startsWith('msg_')).toBe(true);
  });

  it('调用方已带 id 时保持不变', async () => {
    seed('s1');
    await appendMessageToSession('s1', { role: 'assistant', content: 'x', messageId: 'msg_fixed' });
    expect(SESSIONS.get('s1').messageHistory[0].messageId).toBe('msg_fixed');
  });
});

describe('duplicateSession 重映射压缩锚点', () => {
  it('完整复制：锚点指向复制后的新 id，且在新历史里存在', async () => {
    seed('src', {
      history: [
        { role: 'user', content: 'a', messageId: 'old_a' },
        { role: 'assistant', content: 'b', messageId: 'old_b' },
      ],
      compaction: { summary: 'S', upToMessageId: 'old_b', compressedCount: 2 },
    });
    const cloned = await duplicateSession('src');
    const clonedHistory = cloned.messageHistory;
    expect(clonedHistory.every(m => m.messageId !== 'old_a' && m.messageId !== 'old_b')).toBe(true);
    expect(cloned.contextCompaction?.summary).toBe('S');
    expect(clonedHistory.some(m => m.messageId === cloned.contextCompaction.upToMessageId)).toBe(true);
  });

  it('消息级分叉把锚点截断在外 → 丢弃压缩记录（不留永久失效的旧 id）', async () => {
    seed('src', {
      history: [
        { role: 'user', content: 'a', messageId: 'old_a' },
        { role: 'assistant', content: 'b', messageId: 'old_b' },
      ],
      compaction: { summary: 'S', upToMessageId: 'old_b', compressedCount: 2 },
    });
    const cloned = await duplicateSession('src', 'old_a');
    expect(cloned.messageHistory).toHaveLength(1);
    expect(cloned.contextCompaction).toBeUndefined();
  });
});

describe('normalizeCompaction 过滤不可用记录', () => {
  it('缺锚点 id（旧版本缺 messageId 的消息落成的记录）→ 视为无压缩', () => {
    expect(normalizeCompaction({ summary: 'S' })).toBeNull();
  });

  it('有效记录原样返回', () => {
    const c = { summary: 'S', upToMessageId: 'msg_1' };
    expect(normalizeCompaction(c)).toBe(c);
  });

  it('空值安全', () => {
    expect(normalizeCompaction(null)).toBeNull();
    expect(normalizeCompaction(undefined)).toBeNull();
  });
});
