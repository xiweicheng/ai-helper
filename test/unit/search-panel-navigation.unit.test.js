// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function loadNavigateToSearchResult({ state, deleteMessageFromSession }) {
  const source = fs.readFileSync(path.join(ROOT, 'src/side_panel/search-panel.js'), 'utf8');
  const start = source.indexOf('async function navigateToSearchResult(sessionId, messageId)');
  expect(start).toBeGreaterThan(-1);
  return new Function(
    'state',
    'switchToSession',
    'focusMessageInView',
    'showToast',
    'deleteMessageFromSession',
    'searchResults',
    'lastSearchQuery',
    'renderSearchResults',
    'logger',
    't',
    `${source.slice(start)}\nreturn navigateToSearchResult;`,
  )(
    state,
    vi.fn(),
    () => false,
    vi.fn(),
    deleteMessageFromSession,
    [{ sessionId: 's1', messageId: 'm1' }],
    'query',
    vi.fn(),
    { warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    (key) => key,
  );
}

describe('搜索结果定位', () => {
  it('DOM 暂未渲染目标消息时不得删除 IndexedDB 中的有效消息', async () => {
    vi.useFakeTimers();
    try {
      document.body.innerHTML = '<div id="chatContainer"></div><div id="searchPanelContent"></div><div id="searchPanelCount"></div>';
      const deleteMessageFromSession = vi.fn(async () => true);
      const navigate = loadNavigateToSearchResult({
        state: { activeSessionId: 's1' },
        deleteMessageFromSession,
      });

      await navigate('s1', 'm1');
      await vi.advanceTimersByTimeAsync(500);

      expect(deleteMessageFromSession).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
