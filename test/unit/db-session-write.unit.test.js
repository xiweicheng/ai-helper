import { describe, it, expect, vi } from 'vitest';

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
