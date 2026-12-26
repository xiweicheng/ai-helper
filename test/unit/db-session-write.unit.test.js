import { describe, it, expect, vi } from 'vitest';

describe('会话摘要：最近一次用户提问', () => {
  it('摘要自带 lastUserMessage，列表渲染不必回读历史', async () => {
    const { buildSessionSummary } = await import('../../src/storage/db.js?summary-last-question');
    const summary = buildSessionSummary({
      id: 's1',
      title: '旧标题',
      messageHistory: [
        { role: 'user', content: '第一条问题' },
        { role: 'assistant', content: '回答' },
        {
          role: 'user',
          content: [
            { type: 'text', text: '最近 \n 的问题' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,xxxx' } },
          ],
        },
      ],
    });
    expect(summary.messageHistory).toBeUndefined();
    expect(summary.messageCount).toBe(3);
    expect(summary.lastUserMessage).toBe('最近 的问题');
  });

  it('已有 lastUserMessage 时原样保留，保存流程负责维护', async () => {
    const { buildSessionSummary } = await import('../../src/storage/db.js?summary-keep');
    const summary = buildSessionSummary({
      id: 's2',
      lastUserMessage: '已维护值',
      messageHistory: [{ role: 'user', content: '更旧的问题' }],
    });
    expect(summary.lastUserMessage).toBe('已维护值');
  });

  it('纯图片/纯文件提问用中括号占位（[图片] / [文件]）', async () => {
    const { buildSessionSummary } = await import('../../src/storage/db.js?summary-placeholder');
    const summary = buildSessionSummary({
      id: 's3',
      messageHistory: [
        { role: 'user', content: '文字提问' },
        { role: 'assistant', content: '回答' },
        // 最近一轮是纯图片
        { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,xxxx' } }] },
        { role: 'assistant', content: '看图回答' },
        // 再最近一轮是纯文件
        { role: 'user', content: '', contextBubbles: [{ type: 'file', name: 'a.pdf', size: 1 }] },
      ],
    });
    expect(summary.lastUserMessage).toBe('[文件]');
  });

  it('纯图片提问（无文字）占位为 [图片]', async () => {
    const { buildSessionSummary } = await import('../../src/storage/db.js?summary-image-placeholder');
    const summary = buildSessionSummary({
      id: 's4',
      messageHistory: [
        { role: 'user', content: [{ type: 'text', text: '  ' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,x' } }] },
      ],
    });
    expect(summary.lastUserMessage).toBe('[图片]');
  });
});

describe('IndexedDB 会话写入重试', () => {
  it('同一事务依次触发 error 和 abort 时只重试一次', async () => {
    vi.useFakeTimers();
    const originalIndexedDB = globalThis.indexedDB;
    const transactions = [];
    let sessionPuts = 0;
    const fakeDB = {
      close: vi.fn(),
      transaction: () => {
        const tx = {
          objectStore: (name) => ({
            put: () => { if (name === 'sessions') sessionPuts += 1; },
          }),
        };
        transactions.push(tx);
        if (transactions.length > 1) queueMicrotask(() => tx.oncomplete?.());
        return tx;
      },
    };
    globalThis.indexedDB = {
      open: () => {
        const request = {};
        queueMicrotask(() => {
          request.result = fakeDB;
          request.onsuccess?.({ target: request });
        });
        return request;
      },
    };

    try {
      const { putSession } = await import('../../src/storage/db.js?retry-double-events');
      const saving = putSession({ id: 's1', messageHistory: [] });
      await vi.waitFor(() => expect(transactions).toHaveLength(1));
      transactions[0].onerror?.({ target: { error: new Error('write failed') } });
      transactions[0].onabort?.();
      await vi.advanceTimersByTimeAsync(60);
      await saving;

      expect(transactions).toHaveLength(2);
      expect(sessionPuts).toBe(2);
    } finally {
      vi.useRealTimers();
      if (originalIndexedDB === undefined) delete globalThis.indexedDB;
      else globalThis.indexedDB = originalIndexedDB;
    }
  });
});
