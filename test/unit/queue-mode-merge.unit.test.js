// @vitest-environment jsdom
// queue-mode-merge.unit.test.js - 消息级「插队/顺序」开关与多选合并
//
// 关键保证：
//   - 存量条目迁移后默认「插队」，升级不改变用户原本的行为
//   - 顺序条目是屏障：队首为顺序时，它后面的插队条目也不能被自动携带
//   - 合并是单次落盘的事务，只吃 queued 条目，模式取更严格的一边
import { describe, test, expect, beforeEach } from 'vitest';
import state from '../../src/side_panel/state.js';
import * as store from '../../src/side_panel/queue-store.js';
import { QUEUE_STATUS } from '../../src/side_panel/queue-store.js';
import * as runner from '../../src/side_panel/queue-runner.js';
import * as attachment from '../../src/side_panel/queue-attachment-store.js';

function makeMemoryAdapter() {
  const disk = {};
  return {
    disk,
    async get(key) {
      return disk[key] ? JSON.parse(JSON.stringify(disk[key])) : undefined;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) disk[k] = JSON.parse(JSON.stringify(v));
    },
  };
}

function makeAttachmentAdapter() {
  const records = new Map();
  return {
    records,
    async put(record) {
      records.set(record.id, JSON.parse(JSON.stringify(record)));
    },
    async get(id) {
      const record = records.get(id);
      return record ? JSON.parse(JSON.stringify(record)) : null;
    },
    async remove(id) {
      records.delete(id);
    },
    async removeBySession(sessionId) {
      for (const [id, record] of records) {
        if (record.sessionId === sessionId) records.delete(id);
      }
    },
    async allKeys() {
      return [...records.keys()];
    },
  };
}

let adapter;

beforeEach(async () => {
  store.__resetStoreForTest();
  runner.__resetRunnerForTest();
  adapter = makeMemoryAdapter();
  store.__setStorageAdapter(adapter);
  attachment.__setAdapterForTest(makeAttachmentAdapter());
  state.activeSessionId = 's1';
  state.generatingSessionIds.clear();
  await store.init();
});

describe('模式：插队 / 顺序', () => {
  test('默认入队为插队，显式 interject=false 为顺序', async () => {
    await store.enqueue({ sessionId: 's1', text: 'a' });
    await store.enqueue({ sessionId: 's1', text: 'b', interject: false });

    const items = store.getItems('s1');
    expect(items[0].interject).toBe(true);
    expect(items[1].interject).toBe(false);
  });

  test('v1 存量数据迁移后默认插队', async () => {
    adapter.disk.promptQueues = {
      version: 1,
      sessions: {
        s1: {
          items: [{
            id: 'legacy', sessionId: 's1', text: '旧条目', status: QUEUE_STATUS.QUEUED, order: 1,
          }],
          recent: [],
          paused: false,
          pausedReason: null,
        },
      },
    };
    store.__resetStoreForTest();
    await store.init();

    const [legacy] = store.getItems('s1');
    expect(legacy.interject).toBe(true);
    expect(legacy.mergedFrom).toEqual([]);
  });

  test('顺序队首是屏障：后面的插队条目也不能被选为注入候选', async () => {
    await store.enqueue({ sessionId: 's1', text: '必须先跑完', interject: false });
    await store.enqueue({ sessionId: 's1', text: '想插队', interject: true });

    expect(store.peekInjectCandidate('s1')).toBeNull();
    // 接力本身不受影响：队首永远按 order 派发
    expect(store.peekNext('s1').text).toBe('必须先跑完');
  });

  test('队首是插队时才可以作为注入候选', async () => {
    await store.enqueue({ sessionId: 's1', text: '可插队', interject: true });
    expect(store.peekInjectCandidate('s1').id).toBe(store.peekNext('s1').id);
  });

  test('setInterject 立即落盘', async () => {
    const { item } = await store.enqueue({ sessionId: 's1', text: 'x' });
    await store.setInterject('s1', item.id, false);

    expect(store.findItem('s1', item.id).interject).toBe(false);
    expect(adapter.disk.promptQueues.sessions.s1.items[0].interject).toBe(false);
  });
});

describe('多选合并', () => {
  test('合并后复用锚点 id 与位置，模式取更严格的一边', async () => {
    await store.enqueue({ sessionId: 's1', text: '一' });
    const { item: second } = await store.enqueue({ sessionId: 's1', text: '二', interject: false });
    const { item: third } = await store.enqueue({ sessionId: 's1', text: '三' });
    const anchorId = store.getItems('s1')[0].id;

    const res = await store.mergeItems('s1', [anchorId, second.id, third.id], { text: '一\n\n二\n\n三' });

    expect(res.ok).toBe(true);
    const items = store.getItems('s1');
    expect(items).toHaveLength(1);
    expect(items[0].id).toBe(anchorId);
    expect(items[0].order).toBe(1);
    expect(items[0].mergedCount).toBe(3);
    expect(items[0].mergedFrom).toEqual([anchorId, second.id, third.id]);
    // 任一顺序 → 整体顺序，避免「必须等上一轮」的依赖被同批插队条目带进当前任务
    expect(items[0].interject).toBe(false);
    expect(store.getRecent('s1')).toHaveLength(0);
  });

  test('只有 queued 条目可参与合并，其余进 skipped', async () => {
    const { item: a } = await store.enqueue({ sessionId: 's1', text: 'a' });
    const { item: b } = await store.enqueue({ sessionId: 's1', text: 'b' });
    await store.setStatus('s1', b.id, QUEUE_STATUS.DISPATCHING);

    const res = await store.mergeItems('s1', [a.id, b.id], { text: 'ab' });

    expect(res.ok).toBe(false);
    expect(res.error).toBe('not_enough');
    expect(res.skipped).toEqual([b.id]);
    // 中止时一条都不动：a 仍在队列里
    expect(store.getItems('s1')).toHaveLength(2);
  });

  test('空文本被拒绝，队列不变', async () => {
    const { item: a } = await store.enqueue({ sessionId: 's1', text: 'a' });
    const { item: b } = await store.enqueue({ sessionId: 's1', text: 'b' });

    const res = await store.mergeItems('s1', [a.id, b.id], { text: '   ' });

    expect(res.ok).toBe(false);
    expect(res.error).toBe('empty');
    expect(store.getItems('s1')).toHaveLength(2);
  });
});

describe('runner 合并：内容与附件', () => {
  test('文本按序拼接、上下文取并集、附件并到锚点并释放其余记录', async () => {
    const { item: a } = await store.enqueue({
      sessionId: 's1',
      text: '第一段',
      contextSnapshot: { selectedSkills: [{ name: 'skill-a' }], quotedContextText: '引用 A' },
    });
    const { item: b } = await store.enqueue({
      sessionId: 's1',
      text: '第二段',
      contextSnapshot: { selectedSkills: [{ name: 'skill-a' }, { name: 'skill-b' }] },
    });
    await attachment.saveAttachments(a.id, 's1', { images: [{ name: '1.png' }], files: [] });
    await attachment.saveAttachments(b.id, 's1', { images: [{ name: '2.png' }], files: [] });

    const res = await runner.mergeQueueItems({ sessionId: 's1', ids: [a.id, b.id] });

    expect(res.ok).toBe(true);
    const merged = store.getItems('s1')[0];
    expect(merged.text).toBe('第一段\n\n第二段');
    expect(merged.contextSnapshot.selectedSkills.map((s) => s.name)).toEqual(['skill-a', 'skill-b']);
    expect(merged.contextSnapshot.quotedContextText).toBe('引用 A');
    expect(merged.attachmentSummary.imageCount).toBe(2);

    const heavy = await attachment.loadAttachments(merged.id);
    expect(heavy.images.map((i) => i.name)).toEqual(['1.png', '2.png']);
    // 被合并掉的条目附件记录必须释放，否则会永久占着索引库
    expect(await attachment.loadAttachments(b.id)).toBeNull();
  });

  test('合并前有一条已被调度走：剔除后仍然合并剩下的，并报告 skipped', async () => {
    const { item: a } = await store.enqueue({ sessionId: 's1', text: 'a' });
    const { item: b } = await store.enqueue({ sessionId: 's1', text: 'b' });
    const { item: c } = await store.enqueue({ sessionId: 's1', text: 'c' });
    // 模拟竞态：用户在多选态里勾着 c，c 恰好被接力派发
    await store.setStatus('s1', c.id, QUEUE_STATUS.DISPATCHING);

    const res = await runner.mergeQueueItems({ sessionId: 's1', ids: [a.id, b.id, c.id] });

    expect(res.ok).toBe(true);
    expect(res.skipped).toEqual([c.id]);
    const items = store.getItems('s1');
    expect(items.map((it) => it.text)).toEqual(['a\n\nb', 'c']);
    expect(items[0].mergedCount).toBe(2);
  });
});
