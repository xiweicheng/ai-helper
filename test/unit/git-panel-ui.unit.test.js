// @vitest-environment jsdom
// Git 视图接线守卫：分组渲染、点击行打开 diff 预览
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  gitStatus: vi.fn(),
  gitDiff: vi.fn(),
}));

vi.mock('../../src/side_panel/workspace-manager.js', () => ({
  formatFileSize: (n) => `${n} B`,
  gitStatus: (...args) => mocks.gitStatus(...args),
  gitDiff: (...args) => mocks.gitDiff(...args),
  gitStage: vi.fn(async () => ({ success: true })),
  gitUnstage: vi.fn(async () => ({ success: true })),
  gitDiscard: vi.fn(async () => ({ success: true })),
  gitCommit: vi.fn(async () => ({ success: true })),
}));

const { showGitView, resetGitView } = await import('../../src/side_panel/git-panel.js');

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function buildDom() {
  document.body.innerHTML = `
    <div id="workspacePanel" class="expanded">
      <div id="workspacePanelContent"></div>
    </div>
    <select id="gitRepoSelect"></select>
    <span id="gitBranch"></span>
    <div id="gitScopeNote"></div>
    <button id="gitRefreshBtn"></button>
    <button id="gitStageAllBtn"></button>
    <div id="workspaceGitCommit">
      <textarea id="gitCommitMessage"></textarea>
      <button id="gitCommitBtn"></button>
    </div>
    <div id="workspacePreviewArea" style="display:none;">
      <span id="workspacePreviewFilename"></span>
      <span id="workspacePreviewLineCount"></span>
      <div id="workspacePreviewContent"></div>
    </div>`;
}

describe('git-panel 渲染与 diff 预览', () => {
  // 事件监听在首次 init 时绑定到面板容器，整组用例复用同一份 DOM，避免监听器绑在旧节点上
  beforeAll(() => {
    buildDom();
  });

  beforeEach(() => {
    resetGitView();
    mocks.gitStatus.mockReset();
    mocks.gitDiff.mockReset();
  });

  it('按已暂存/未暂存分组渲染变更，并展示仓库范围提示', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'inside' }],
      repo: {
        root: '/repo',
        branch: 'main',
        detached: false,
        ahead: 1,
        behind: 0,
        scope: 'app',
        scopeLimited: true,
        changes: [
          { path: 'app/a.js', code: 'M', staged: true, unstaged: false, kind: 'tracked' },
          { path: 'app/b.js', code: 'U', staged: false, unstaged: true, kind: 'untracked' },
        ],
      },
    });

    await showGitView();

    const content = document.getElementById('workspacePanelContent');
    expect(content.querySelectorAll('.git-change-item')).toHaveLength(2);
    expect(content.querySelector('.git-group[data-group="staged"]')).toBeTruthy();
    expect(content.querySelector('.git-group[data-group="unstaged"]')).toBeTruthy();
    // scopeLimited 时展示路径剥离工作目录前缀
    expect(content.textContent).toContain('a.js');
    expect(content.textContent).not.toContain('app/a.js');
    expect(document.getElementById('gitScopeNote').style.display).toBe('');
    expect(document.getElementById('gitBranch').textContent).toContain('main');
    expect(document.getElementById('workspaceGitCommit').style.display).toBe('');
  });

  it('点击变更行打开 diff 预览并渲染增删行', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'inside' }],
      repo: {
        root: '/repo',
        branch: 'main',
        changes: [
          { path: 'a.js', code: 'M', staged: false, unstaged: true, kind: 'tracked' },
        ],
      },
    });
    mocks.gitDiff.mockResolvedValue({
      success: true,
      diff: 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-old\n+new\n',
    });

    await showGitView();

    const row = document.querySelector('.git-change-item');
    row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    expect(mocks.gitDiff).toHaveBeenCalledWith('/repo', 'a.js', false);
    expect(document.getElementById('workspacePreviewArea').style.display).toBe('flex');
    const preview = document.getElementById('workspacePreviewContent');
    expect(preview.querySelectorAll('.git-diff-line.add').length).toBe(1);
    expect(preview.querySelectorAll('.git-diff-line.del').length).toBe(1);
  });
});
