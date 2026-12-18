// @vitest-environment jsdom
// 手动刷新（force）期间被非强制刷新覆盖时，刷新按钮与旋转状态必须在所有刷新收尾后恢复
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const { filterInvalidArtifacts } = vi.hoisted(() => ({ filterInvalidArtifacts: vi.fn() }));

vi.mock('../../src/side_panel/artifacts-manager.js', () => ({
  buildArtifactsForMessage: vi.fn(() => [{
    path: '/w/a.txt', fileName: 'a.txt', type: 'file', action: 'write', timestamp: '2026-01-01T00:00:00Z',
  }]),
  filterInvalidArtifacts: filterInvalidArtifacts,
  previewArtifact: vi.fn(),
  downloadArtifact: vi.fn(),
  locateArtifact: vi.fn(),
  copyArtifact: vi.fn(),
}));

vi.mock('../../src/side_panel/workspace-manager.js', () => ({
  getFileIcon: vi.fn(() => 'F'),
  supportsPreview: vi.fn(() => true),
}));

vi.mock('../../src/side_panel/workspace-panel.js', () => ({
  prepareWorkspacePanelForArtifacts: vi.fn(),
}));

vi.mock('../../src/side_panel/session-find.js', () => ({
  closeSessionFind: vi.fn(),
}));

vi.mock('../../src/side_panel/utils.js', () => ({
  showToast: vi.fn(),
  focusMessageInFocus: vi.fn(),
}));

let panelMod;
const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  filterInvalidArtifacts.mockReset();
  document.body.innerHTML = `
    <div id="chatContainer"></div>
    <button id="chatSessionBarFiles"><span id="chatSessionBarFilesBadge"></span></button>
  `;
  const state = (await import('../../src/side_panel/state.js')).default;
  state.activeSessionId = 's1';
  state.sessions = [];
  state.messageHistory = [{ role: 'assistant', messageId: 'm1', executionLog: [{}], content: '' }];
  panelMod = await import('../../src/side_panel/session-artifacts-panel.js');
  panelMod.initSessionArtifactsPanel();
});

afterEach(() => {
  try { panelMod?.closeSessionArtifactsPanel?.(); } catch { /* ignore */ }
  vi.useRealTimers();
});

describe('session-artifacts 手动刷新反馈状态', () => {
  it('force 刷新被后续非强制刷新覆盖后，全部收尾时能恢复按钮与旋转状态', async () => {
    const deferred = [];
    let callCount = 0;
    filterInvalidArtifacts.mockImplementation(() => {
      callCount += 1;
      if (callCount <= 3) return new Promise((resolve) => deferred.push(resolve));
      return Promise.resolve();
    });

    panelMod.openSessionArtifactsPanel();
    expect(deferred).toHaveLength(1);
    deferred[0]();
    await flush();

    const refreshBtn = document.querySelector('.session-artifacts-refresh');
    const drawer = document.getElementById('sessionArtifactsDrawer');
    expect(refreshBtn.disabled).toBe(false);

    refreshBtn.click();
    expect(refreshBtn.disabled).toBe(true);
    expect(drawer.classList.contains('is-refreshing')).toBe(true);
    expect(deferred).toHaveLength(2);

    document.dispatchEvent(new CustomEvent('session-switched'));
    expect(deferred).toHaveLength(3);

    // 先完成原 force 请求（token 已过期），再完成后续非强制刷新
    deferred[1]();
    await flush();
    deferred[2]();
    await flush();
    await vi.advanceTimersByTimeAsync(400);
    await flush();

    expect(refreshBtn.disabled).toBe(false);
    expect(refreshBtn.getAttribute('aria-busy')).toBe('false');
    expect(drawer.classList.contains('is-refreshing')).toBe(false);
  });
});
