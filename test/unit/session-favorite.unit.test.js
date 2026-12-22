// @vitest-environment jsdom
// test/unit/session-favorite.unit.test.js - 会话收藏
// 收藏 = 在会话对象上打 favoritedAt（可逆标记），不移动会话、不改排序；
// 收藏 Tab 与「只看收藏」过滤都是同一份数据的视图。
// 数据层行为用内存版 IndexedDB 桩验证；UI 接线与行按钮布局用源码守卫。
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

// 内存版 IndexedDB 桩：只实现收藏链路涉及的接口
const SESSIONS = new Map();
const ACTIVE = { id: 's1' };
const putSession = vi.fn(async (s) => {
  SESSIONS.set(s.id, JSON.parse(JSON.stringify(s)));
  return true;
});

vi.mock('../../src/storage/db.js', () => ({
  getSession: async (id) => (SESSIONS.has(id) ? JSON.parse(JSON.stringify(SESSIONS.get(id))) : null),
  putSession: (...args) => putSession(...args),
  getAllSessions: async () => Array.from(SESSIONS.values()).map((s) => JSON.parse(JSON.stringify(s))),
  // 会话列表只读摘要：与生产实现一致地去掉 messageHistory、补 messageCount
  getAllSessionSummaries: async () => Array.from(SESSIONS.values()).map((s) => {
    const { messageHistory, ...rest } = JSON.parse(JSON.stringify(s));
    return { ...rest, messageCount: Array.isArray(messageHistory) ? messageHistory.length : 0 };
  }),
  getActiveSessionId: async () => ACTIVE.id,
  setActiveSessionId: async (id) => { ACTIVE.id = id; },
  deleteSession: async () => {},
  deleteReactCheckpoint: async () => {},
}));
vi.mock('../../src/side_panel/doc-images.js', () => ({
  removeDocImageSnapshot: vi.fn(async () => {}),
}));

const {
  setSessionFavorite,
  listFavoriteSessions,
  loadSessions,
} = await import('../../src/storage/session-store.js');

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

describe('收藏数据层', () => {
  beforeEach(() => {
    SESSIONS.clear();
    putSession.mockClear();
  });

  it('收藏只写 favoritedAt，不动排序、消息与目录绑定', async () => {
    seed('s1', { order: 3 });

    expect(await setSessionFavorite('s1', true)).toBe(true);

    const written = SESSIONS.get('s1');
    expect(written.favoritedAt).toBeTruthy();
    expect(written.order).toBe(3);
    expect(written.messageHistory).toEqual([{ role: 'user', content: 'hello-s1' }]);
    expect(written.workdir).toBe('/repo');
  });

  it('重复收藏幂等：不重复写盘、不刷新收藏时间', async () => {
    seed('s1');
    await setSessionFavorite('s1', true);
    const first = SESSIONS.get('s1').favoritedAt;
    putSession.mockClear();

    expect(await setSessionFavorite('s1', true)).toBe(true);
    expect(putSession).not.toHaveBeenCalled();
    expect(SESSIONS.get('s1').favoritedAt).toBe(first);
  });

  it('取消收藏删掉标记；对未收藏会话是幂等空操作', async () => {
    seed('s1');
    await setSessionFavorite('s1', true);
    expect(await setSessionFavorite('s1', false)).toBe(true);
    expect('favoritedAt' in SESSIONS.get('s1')).toBe(false);

    putSession.mockClear();
    expect(await setSessionFavorite('s1', false)).toBe(true);
    expect(putSession).not.toHaveBeenCalled();
  });

  it('收藏不存在的会话返回 false 且不写盘', async () => {
    expect(await setSessionFavorite('missing', true)).toBe(false);
    expect(putSession).not.toHaveBeenCalled();
  });

  it('收藏列表按收藏时间倒序（最近收藏的在最前）', async () => {
    seed('s1', { favoritedAt: '2026-10-01T00:00:00.000Z' });
    seed('s2', { favoritedAt: '2026-10-05T00:00:00.000Z' });
    seed('s3');

    const list = await listFavoriteSessions();
    expect(list.map((s) => s.id)).toEqual(['s2', 's1']);
  });

  it('归档 / 回收站里的会话不出现在收藏列表，但标记保留（回来即恢复）', async () => {
    seed('s1', { favoritedAt: '2026-10-01T00:00:00.000Z', archivedAt: '2026-10-02T00:00:00.000Z' });
    seed('s2', { favoritedAt: '2026-10-01T00:00:00.000Z', deletedAt: '2026-10-02T00:00:00.000Z' });
    seed('s3', { favoritedAt: '2026-10-01T00:00:00.000Z' });

    expect((await listFavoriteSessions()).map((s) => s.id)).toEqual(['s3']);

    delete SESSIONS.get('s1').archivedAt;
    expect((await listFavoriteSessions()).map((s) => s.id).sort()).toEqual(['s1', 's3']);
  });

  it('收藏标记随摘要一起下发，列表渲染无需回读整条历史', async () => {
    seed('s1', { order: 0, favoritedAt: '2026-10-01T00:00:00.000Z' });

    const { list } = await loadSessions({ withActiveHistory: false });
    expect(list[0].favoritedAt).toBe('2026-10-01T00:00:00.000Z');
  });
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const src = read('src/side_panel/session-manager-ui.js');
const html = read('side_panel.html');
const css = read('src/side_panel/styles.css');

/** 截取函数体辅助：从 anchor 开始取 len 字符 */
const sliceFrom = (anchor, len = 1200, source = src) => {
  const idx = source.indexOf(anchor);
  expect(idx, `找不到锚点：${anchor}`).toBeGreaterThan(-1);
  return source.slice(idx, idx + len);
};

describe('会话行按钮布局（源码守卫）', () => {
  it('行内只保留收藏 / 更多 / 关闭三个按钮，重命名 / 分叉 / 归档收进「更多」菜单', () => {
    const item = sliceFrom('function createSessionListItem', 7000);
    expect(item).toContain('session-dropdown-item-favorite');
    expect(item).toContain('session-dropdown-item-more');
    expect(item).toContain('session-dropdown-item-close');
    // 三个旧按钮不能再出现在行内
    expect(item).not.toContain('session-dropdown-item-rename');
    expect(item).not.toContain('session-dropdown-item-duplicate');
    expect(item).not.toContain('session-dropdown-item-archive');

    const menu = sliceFrom('function sessionRowMenuItems', 1600);
    expect(menu).toContain("t('session.rename')");
    expect(menu).toContain("t('session.duplicate')");
    expect(menu).toContain("t('session.archive')");
    expect(menu).toContain('session-row-menu-archive');
  });

  it('收藏按钮接线：点击只切标记位，刷新两侧列表并广播事件', () => {
    const body = sliceFrom('export async function toggleFavoriteFlow', 1400);
    expect(body).toContain('setSessionFavorite(sessionId, next)');
    expect(body).toContain('refreshSessionLists()');
    expect(body).toContain("new CustomEvent('session-favorite-changed'");
    // 收藏不是"移动会话"：不重排、不写 order
    expect(body).not.toContain('reorderSessions');
  });

  it('已收藏会话常驻星标：不必悬停就能看出收藏状态', () => {
    const item = sliceFrom('function createSessionListItem', 3200);
    expect(item).toContain('session-dropdown-item-fav');
    expect(css).toContain('.session-dropdown-item-fav');
  });

  it('「更多」菜单挂在 body 上并右对齐按钮，底部空间不足时向上翻', () => {
    const menu = sliceFrom('function toggleSessionRowMenu', 2200);
    expect(menu).toContain('document.body.appendChild(menu)');
    expect(menu).toContain('rect.right - menuRect.width');
    expect(menu).toContain('flipUp');
    // 外部点击 / Esc 收起；打开用 setTimeout 规避"本次点击立刻关掉自己"
    expect(menu).toContain("document.addEventListener('click', onDocClick, true)");
    expect(menu).toContain("document.addEventListener('keydown', onKeydown, true)");
    expect(menu).toContain('}, 0);');
  });
});

describe('搜索按收藏过滤（源码守卫）', () => {
  it('两个列表视图都叠加收藏过滤，且共用一份开关状态', () => {
    const dropdown = sliceFrom('function filterDropdownSessions', 700);
    expect(dropdown).toContain('favoriteOnlyFilter');
    expect(dropdown).toContain('s.favoritedAt');
    const sidebar = sliceFrom('function filterSidebarSessions', 900);
    expect(sidebar).toContain('favoriteOnlyFilter');
    expect(sidebar).toContain('s.favoritedAt');

    const toggle = sliceFrom('function setFavoriteOnlyFilter', 800);
    expect(toggle).toContain("document.querySelectorAll('.session-dropdown-search-fav')");
    expect(toggle).toContain('refreshSessionLists()');
  });

  it('搜索框内有星标开关，过滤态空列表有独立文案', () => {
    expect(html).toContain('id="sessionSidebarSearchFav"');
    expect(html).toContain('id="sessionDropdownSearchFav"');
    expect(html).toContain('aria-pressed="false"');
    const empty = sliceFrom("t('session.favoriteOnlyEmpty')", 200);
    expect(empty).toBeTruthy();
    expect(css).toContain('.session-dropdown-search-fav.active');
  });
});

describe('收纳箱收藏 Tab（源码守卫）', () => {
  it('面板里有三个 Tab 与收藏列表容器，收藏排在归档、回收站之前', () => {
    expect(html).toContain('id="sessionStorageTabFavorite"');
    expect(html).toContain('id="sessionFavoritesList"');
    const favIdx = html.indexOf('id="sessionStorageTabFavorite"');
    expect(favIdx).toBeGreaterThan(-1);
    expect(favIdx).toBeLessThan(html.indexOf('id="sessionStorageTabArchive"'));
    expect(html.indexOf('id="sessionStorageTabArchive"')).toBeLessThan(html.indexOf('id="sessionStorageTabTrash"'));
  });

  it('Tab 切换与渲染分发覆盖收藏态', () => {
    const setTab = sliceFrom('function setStorageTab', 1200);
    expect(setTab).toContain("tab === 'favorite'");
    expect(setTab).toContain("t('session.favoriteSearchPlaceholder')");
    expect(setTab).toContain("t('session.favoriteHint')");

    const render = sliceFrom('async function renderArchiveList', 700);
    expect(render).toContain("storageTab === 'favorite'");
    expect(render).toContain('renderFavoriteList()');
  });

  it('收藏行提供「取消收藏 + 更多」：点行进入会话，更多里是归档 / 删除', () => {
    const item = sliceFrom('function createFavoriteItem', 3200);
    expect(item).toContain('session-dropdown-item-unfavorite');
    expect(item).toContain('session-dropdown-item-more');
    expect(item).toContain('handleSessionSwitch(session.id)');

    const menu = sliceFrom('function favoriteRowMenuItems', 700);
    expect(menu).toContain("t('session.archive')");
    expect(menu).toContain("t('session.closeSession')");
  });

  it('别处改收藏状态时，收藏 Tab 开着就同步刷新', () => {
    const panel = sliceFrom('function initArchivePanel', 4000);
    expect(panel).toContain("document.addEventListener('session-favorite-changed'");
    expect(panel).toContain("storageTab === 'favorite'");
  });
});

describe('收藏文案（源码守卫）', () => {
  it('新增 i18n key 中英文齐全', () => {
    expect(src).toContain("favorite: '收藏会话'");
    expect(src).toContain("favorite: 'Favorite session'");
    expect(src).toContain("storageTabFavorite: '收藏'");
    expect(src).toContain("storageTabFavorite: 'Favorites'");
    expect(src).toContain("favoriteOnlyTitle: '只看收藏的会话'");
    expect(src).toContain("favoriteOnlyTitle: 'Show favorited sessions only'");
  });
});
