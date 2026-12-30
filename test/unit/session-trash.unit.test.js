// @vitest-environment jsdom
// test/unit/session-trash.unit.test.js - 会话回收站（软删除 + 30 天到期清理）
// 回收站 = 在会话对象上打 deletedAt（移出视野），消息/收藏/目录绑定保留；
// 到期后由后台闹钟或面板懒清理物理删除。数据层用内存 IndexedDB 桩验证，
// 清理调度与 UI 接线用源码守卫。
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
      remove: vi.fn(() => Promise.resolve()),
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

const SESSIONS = new Map();
const BOOKMARKS = [];
const ACTIVE = { id: 's1' };

const putSession = vi.fn(async (s) => {
  SESSIONS.set(s.id, JSON.parse(JSON.stringify(s)));
  return true;
});
const deleteSession = vi.fn(async (id) => {
  SESSIONS.delete(id);
  return true;
});
const deleteBookmark = vi.fn(async (id) => {
  const idx = BOOKMARKS.findIndex((b) => b.id === id);
  if (idx >= 0) BOOKMARKS.splice(idx, 1);
  return true;
});

vi.mock('../../src/storage/db.js', () => ({
  getSession: async (id) => (SESSIONS.has(id) ? JSON.parse(JSON.stringify(SESSIONS.get(id))) : null),
  putSession: (...args) => putSession(...args),
  getAllSessions: async () => Array.from(SESSIONS.values()).map((s) => JSON.parse(JSON.stringify(s))),
  getAllSessionSummaries: async () => Array.from(SESSIONS.values()).map((s) => {
    const { messageHistory, ...rest } = JSON.parse(JSON.stringify(s));
    return { ...rest, messageCount: Array.isArray(messageHistory) ? messageHistory.length : 0 };
  }),
  getActiveSessionId: async () => ACTIVE.id,
  setActiveSessionId: async (id) => { ACTIVE.id = id; },
  deleteSession: (...args) => deleteSession(...args),
  deleteReactCheckpoint: async () => true,
  getAllBookmarks: async () => JSON.parse(JSON.stringify(BOOKMARKS)),
  deleteBookmark: (...args) => deleteBookmark(...args),
}));
vi.mock('../../src/side_panel/doc-images.js', () => ({
  removeDocImageSnapshot: vi.fn(async () => {}),
}));

const {
  loadSessions,
  trashSession,
  restoreTrashedSession,
  listTrashedSessions,
  purgeExpiredTrash,
  archiveSession,
  listArchivedSessions,
  TRASH_RETENTION_DAYS,
} = await import('../../src/storage/session-store.js');

const DAY_MS = 24 * 60 * 60 * 1000;

function seed(id, extra = {}) {
  SESSIONS.set(id, {
    id,
    title: `t-${id}`,
    messageHistory: [{ role: 'user', content: `hello-${id}` }],
    workdir: '/repo',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  });
  return SESSIONS.get(id);
}

describe('回收站数据层', () => {
  beforeEach(() => {
    SESSIONS.clear();
    BOOKMARKS.length = 0;
    ACTIVE.id = 's1';
    putSession.mockClear();
    deleteSession.mockClear();
    deleteBookmark.mockClear();
    globalThis.chrome.storage.local.remove.mockClear();
  });

  it('移入回收站只写 deletedAt，消息 / 目录绑定 / order 原样保留', async () => {
    seed('s1', { order: 3, isGenerating: true });

    expect(await trashSession('s1')).toBe(true);

    const written = SESSIONS.get('s1');
    expect(written.deletedAt).toBeTruthy();
    expect(written.messageHistory).toEqual([{ role: 'user', content: 'hello-s1' }]);
    expect(written.workdir).toBe('/repo');
    expect(written.order).toBe(3);
    // 顺手清掉残留生成标记，避免回收站里还显示“生成中”
    expect(written.isGenerating).toBe(false);
  });

  it('归档态直接删除时不能同时留下 archivedAt 与 deletedAt', async () => {
    seed('s1', { archivedAt: '2026-10-01T00:00:00.000Z' });
    await trashSession('s1');
    expect(SESSIONS.get('s1').deletedAt).toBeTruthy();
    expect(SESSIONS.get('s1')).not.toHaveProperty('archivedAt');
  });

  it('删除当前会话时活跃指向迁移到右侧邻居，避免停在已删除会话上', async () => {
    seed('s1', { order: 0 });
    seed('s2', { order: 1 });
    seed('s3', { order: 2 });
    ACTIVE.id = 's2';

    await trashSession('s2');

    expect(ACTIVE.id).toBe('s3');
  });

  it('删除唯一的会话后活跃指向清空', async () => {
    seed('s1', { order: 0 });
    ACTIVE.id = 's1';

    await trashSession('s1');

    expect(ACTIVE.id).toBe(null);
  });

  it('重复移入回收站幂等，不重复写盘', async () => {
    seed('s1');
    await trashSession('s1');
    putSession.mockClear();

    expect(await trashSession('s1')).toBe(true);
    expect(putSession).not.toHaveBeenCalled();
  });

  it('移入回收站不存在的会话返回 false 且不写盘', async () => {
    expect(await trashSession('missing')).toBe(false);
    expect(await trashSession('')).toBe(false);
    expect(putSession).not.toHaveBeenCalled();
  });

  it('普通列表 / 归档列表都不返回回收站会话', async () => {
    seed('s1', { order: 0 });
    seed('dead', { deletedAt: '2026-10-01T00:00:00.000Z' });

    expect((await loadSessions()).list.map((s) => s.id)).toEqual(['s1']);
    expect((await loadSessions({ includeArchived: true })).list.map((s) => s.id)).toEqual(['s1']);
    // 回收站里的会话也不该混进归档区
    expect((await listArchivedSessions()).map((s) => s.id)).toEqual([]);
  });

  it('恢复时删掉 deletedAt，并落到普通会话末尾', async () => {
    seed('s1', { order: 0 });
    seed('s3', { order: 7 });
    seed('dead', { order: 1, deletedAt: '2026-10-01T00:00:00.000Z' });

    expect(await restoreTrashedSession('dead')).toBe(true);

    const restored = SESSIONS.get('dead');
    expect(restored).not.toHaveProperty('deletedAt');
    expect(restored.order).toBe(8);
    expect((await loadSessions()).list.map((s) => s.id)).toContain('dead');
  });

  it('恢复非回收站会话返回 false（不能把普通会话误当删除操作）', async () => {
    seed('s1', { order: 0 });
    expect(await restoreTrashedSession('s1')).toBe(false);
    expect(await restoreTrashedSession('missing')).toBe(false);
    expect(putSession).not.toHaveBeenCalled();
  });

  it('回收站列表按删除时间倒序', async () => {
    seed('a', { deletedAt: '2026-10-01T00:00:00.000Z' });
    seed('b', { deletedAt: '2026-10-20T00:00:00.000Z' });
    seed('c', { deletedAt: '2026-09-01T00:00:00.000Z' });
    seed('live', { order: 0 });

    const list = await listTrashedSessions();
    expect(list.map((s) => s.id)).toEqual(['b', 'a', 'c']);
  });

  it('归档中的会话不能被直接归档为回收站（互斥）', async () => {
    seed('s1', { deletedAt: '2026-10-01T00:00:00.000Z' });
    expect(await archiveSession('s1')).toBe(false);
  });

  it('到期清理只删超过保留期的会话，并清掉书签 / 存储 key', async () => {
    const now = Date.parse('2026-11-30T00:00:00.000Z');
    seed('old', { deletedAt: new Date(now - (TRASH_RETENTION_DAYS + 1) * DAY_MS).toISOString() });
    seed('fresh', { deletedAt: new Date(now - 3 * DAY_MS).toISOString() });
    seed('live', { order: 0 });
    BOOKMARKS.push({ id: 'bm1', sessionId: 'old' }, { id: 'bm2', sessionId: 'fresh' });

    const purged = await purgeExpiredTrash({ now });

    expect(purged).toBe(1);
    expect(SESSIONS.has('old')).toBe(false);
    expect(SESSIONS.has('fresh')).toBe(true);
    expect(SESSIONS.has('live')).toBe(true);
    expect(deleteBookmark).toHaveBeenCalledWith('bm1');
    expect(deleteBookmark).not.toHaveBeenCalledWith('bm2');
    expect(globalThis.chrome.storage.local.remove).toHaveBeenCalled();
  });

  it('到期清理命中当前活跃会话时解除活跃指向', async () => {
    const now = Date.parse('2026-11-30T00:00:00.000Z');
    seed('s1', { deletedAt: new Date(now - (TRASH_RETENTION_DAYS + 1) * DAY_MS).toISOString() });
    ACTIVE.id = 's1';

    await purgeExpiredTrash({ now });

    expect(ACTIVE.id).toBe(null);
  });

  it('没有过期条目时不做任何删除', async () => {
    const now = Date.parse('2026-11-30T00:00:00.000Z');
    seed('fresh', { deletedAt: new Date(now - 1 * DAY_MS).toISOString() });

    expect(await purgeExpiredTrash({ now })).toBe(0);
    expect(deleteSession).not.toHaveBeenCalled();
  });
});

// ---------------- 源码守卫 ----------------

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('回收站调度与 UI 接线（源码守卫）', () => {
  it('移入回收站会删除 checkpoint，避免后台自动续跑已删除会话', () => {
    const src = read('src/storage/session-store.js');
    const idx = src.indexOf('export async function trashSession');
    const body = src.slice(idx, idx + 1800);
    expect(body).toContain('cleanupCheckpointForSession(sessionId)');
  });

  it('到期清理会解绑代理端目录授权', () => {
    const src = read('src/storage/session-store.js');
    const idx = src.indexOf('export async function purgeExpiredTrash');
    const body = src.slice(idx, idx + 3000);
    expect(body).toContain('unbindSessionWorkdirRemote(session.id)');
  });

  it('后台用独立闹钟做到期清理，且不使用调度器的 ALARM_PREFIX', () => {
    const src = read('src/background/session-trash-sweeper.js');
    expect(src).toContain("const ALARM_NAME = 'session-trash-sweep'");
    expect(src).toContain('purgeExpiredTrash');
    expect(src).toContain('periodInMinutes');
    // 不能复用调度器的闹钟前缀，否则会被它的孤儿闹钟清理逻辑误删
    expect(src).not.toContain('ALARM_PREFIX +');
    // SW 启动时必须补齐闹钟并顺跑一次
    expect(read('src/background/index.js')).toContain('initTrashSweeper()');
  });

  it('普通删除走回收站，空会话才物理删除', () => {
    const src = read('src/side_panel/session-manager-ui.js');
    expect(src).toContain('async function moveSessionToTrashCountingJobs');
    expect(src).toMatch(/await trashSession\(sessionId[,)]/);
    expect(src).toContain('function isSessionEmpty');
    // Tab 关闭 / 中键 / 右键菜单 / 全部删除 / 快捷键都先判断空会话
    const calls = src.match(/isSessionEmpty\(/g) || [];
    expect(calls.length).toBeGreaterThanOrEqual(6);
  });

  it('摘要 messageCount=0 但正文非空时，不能判定为可物理删除的空会话', async () => {
    const source = read('src/side_panel/session-manager-ui.js');
    const start = source.match(/(?:async )?function isSessionEmpty\(session\)/)?.index ?? -1;
    const end = source.indexOf('\nfunction notifyDroppedJobs', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const isSessionEmpty = new Function('state', 'getSession', `${source.slice(start, end)}\nreturn isSessionEmpty;`)(
      { activeSessionId: 'another', messageHistory: [] },
      async () => ({ id: 'nonempty', messageHistory: [{ role: 'user', content: '保留我' }] }),
    );

    expect(await isSessionEmpty({ id: 'nonempty', messageCount: 0 })).toBe(false);
  });

  it('空会话复核读盘异常时按非空处理，绝不物理删除', async () => {
    const source = read('src/side_panel/session-manager-ui.js');
    const start = source.match(/(?:async )?function isSessionEmpty\(session\)/)?.index ?? -1;
    const end = source.indexOf('\nfunction notifyDroppedJobs', start);
    const isSessionEmpty = new Function('state', 'getSession', 'logger', `${source.slice(start, end)}\nreturn isSessionEmpty;`)(
      { activeSessionId: 'another', messageHistory: [] },
      async () => { throw new Error('database unavailable'); },
      { warn: () => {} },
    );

    expect(await isSessionEmpty({ id: 'unknown', messageCount: 0 })).toBe(false);
  });

  it('确认弹窗提示保留天数，并指向收纳箱的回收站', () => {
    const src = read('src/side_panel/session-manager-ui.js');
    expect(src).toContain('TRASH_RETENTION_DAYS');
    expect(src).toContain('session.confirmCloseMessageWithTitle');
    expect(src).toContain('收纳箱');
    expect(src).toContain('保留 {days} 天');
  });

  it('收纳箱入口不再叫「归档区」', () => {
    const html = read('side_panel.html');
    expect(html).toContain('id="sessionStorageTabArchive"');
    expect(html).toContain('id="sessionStorageTabTrash"');
    expect(html).not.toContain('>归档区');
  });
});
