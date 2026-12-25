// @vitest-environment jsdom
// Git 视图接线守卫：分组渲染、点击行打开 diff 预览
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const mocks = vi.hoisted(() => ({
  gitStatus: vi.fn(),
  gitDiff: vi.fn(),
  gitCommit: vi.fn(),
  gitLog: vi.fn(),
  gitLogAuthors: vi.fn(),
  gitReflog: vi.fn(),
  gitShow: vi.fn(),
  gitBranches: vi.fn(),
  gitCheckout: vi.fn(),
  gitRemote: vi.fn(),
  gitCreateBranch: vi.fn(),
  gitCheckoutRemote: vi.fn(),
  gitStashList: vi.fn(),
  gitStashDiff: vi.fn(),
  gitStashSave: vi.fn(),
  gitStashAction: vi.fn(),
  gitUndoCommit: vi.fn(),
  gitDiscardAll: vi.fn(),
  gitCleanUntracked: vi.fn(),
  generateCommitMessage: vi.fn(),
  gitDeleteBranch: vi.fn(),
  gitRenameBranch: vi.fn(),
  gitMergeBranch: vi.fn(),
  gitSetBranchUpstream: vi.fn(),
  gitDeleteRemoteBranch: vi.fn(),
  gitTags: vi.fn(),
  gitCreateTag: vi.fn(),
  gitDeleteTag: vi.fn(),
  gitPushTag: vi.fn(),
  gitRevert: vi.fn(),
  gitCherryPick: vi.fn(),
  gitResolveConflict: vi.fn(),
  gitContinueOperation: vi.fn(),
  gitAbortOperation: vi.fn(),
  gitFileHistory: vi.fn(),
  gitBlame: vi.fn(),
  gitAddIgnore: vi.fn(),
  gitIgnoreList: vi.fn(),
  gitIgnoreRemove: vi.fn(),
  gitIgnoreSave: vi.fn(),
  gitExcludeGet: vi.fn(),
  gitExcludeSave: vi.fn(),
  gitWorktrees: vi.fn(),
  gitWorktreeAdd: vi.fn(),
  gitWorktreeRemove: vi.fn(),
  gitWorktreePrune: vi.fn(),
  gitWorktreeSetLock: vi.fn(),
  gitRemotes: vi.fn(),
  gitReset: vi.fn(),
  gitCheckoutDetached: vi.fn(),
  gitCompare: vi.fn(),
  gitSquash: vi.fn(),
  gitCreateBranchAt: vi.fn(),
  gitRemoteAdd: vi.fn(),
  gitRemoteRemove: vi.fn(),
  gitRemoteRename: vi.fn(),
  gitWebUrl: vi.fn(),
  gitRecheck: vi.fn(),
  gitInit: vi.fn(),
}));

vi.mock('../../src/side_panel/workspace-manager.js', () => ({
  formatFileSize: (n) => `${n} B`,
  gitStatus: (...args) => mocks.gitStatus(...args),
  gitDiff: (...args) => mocks.gitDiff(...args),
  gitStage: vi.fn(async () => ({ success: true })),
  gitUnstage: vi.fn(async () => ({ success: true })),
  gitDiscard: vi.fn(async () => ({ success: true })),
  gitCommit: (...args) => mocks.gitCommit(...args),
  gitLog: (...args) => mocks.gitLog(...args),
  gitLogAuthors: (...args) => mocks.gitLogAuthors(...args),
  gitReflog: (...args) => mocks.gitReflog(...args),
  gitShow: (...args) => mocks.gitShow(...args),
  gitBranches: (...args) => mocks.gitBranches(...args),
  gitCheckout: (...args) => mocks.gitCheckout(...args),
  gitRemote: (...args) => mocks.gitRemote(...args),
  gitCreateBranch: (...args) => mocks.gitCreateBranch(...args),
  gitCheckoutRemote: (...args) => mocks.gitCheckoutRemote(...args),
  gitStashList: (...args) => mocks.gitStashList(...args),
  gitStashDiff: (...args) => mocks.gitStashDiff(...args),
  gitStashSave: (...args) => mocks.gitStashSave(...args),
  gitStashAction: (...args) => mocks.gitStashAction(...args),
  gitUndoCommit: (...args) => mocks.gitUndoCommit(...args),
  gitDiscardAll: (...args) => mocks.gitDiscardAll(...args),
  gitCleanUntracked: (...args) => mocks.gitCleanUntracked(...args),
  gitDeleteBranch: (...args) => mocks.gitDeleteBranch(...args),
  gitRenameBranch: (...args) => mocks.gitRenameBranch(...args),
  gitMergeBranch: (...args) => mocks.gitMergeBranch(...args),
  gitSetBranchUpstream: (...args) => mocks.gitSetBranchUpstream(...args),
  gitDeleteRemoteBranch: (...args) => mocks.gitDeleteRemoteBranch(...args),
  gitTags: (...args) => mocks.gitTags(...args),
  gitCreateTag: (...args) => mocks.gitCreateTag(...args),
  gitDeleteTag: (...args) => mocks.gitDeleteTag(...args),
  gitPushTag: (...args) => mocks.gitPushTag(...args),
  gitRevert: (...args) => mocks.gitRevert(...args),
  gitCherryPick: (...args) => mocks.gitCherryPick(...args),
  gitResolveConflict: (...args) => mocks.gitResolveConflict(...args),
  gitContinueOperation: (...args) => mocks.gitContinueOperation(...args),
  gitAbortOperation: (...args) => mocks.gitAbortOperation(...args),
  gitFileHistory: (...args) => mocks.gitFileHistory(...args),
  gitBlame: (...args) => mocks.gitBlame(...args),
  gitAddIgnore: (...args) => mocks.gitAddIgnore(...args),
  gitIgnoreList: (...args) => mocks.gitIgnoreList(...args),
  gitIgnoreRemove: (...args) => mocks.gitIgnoreRemove(...args),
  gitIgnoreSave: (...args) => mocks.gitIgnoreSave(...args),
  gitExcludeGet: (...args) => mocks.gitExcludeGet(...args),
  gitExcludeSave: (...args) => mocks.gitExcludeSave(...args),
  gitWorktrees: (...args) => mocks.gitWorktrees(...args),
  gitWorktreeAdd: (...args) => mocks.gitWorktreeAdd(...args),
  gitWorktreeRemove: (...args) => mocks.gitWorktreeRemove(...args),
  gitWorktreePrune: (...args) => mocks.gitWorktreePrune(...args),
  gitWorktreeSetLock: (...args) => mocks.gitWorktreeSetLock(...args),
  gitRemotes: (...args) => mocks.gitRemotes(...args),
  gitReset: (...args) => mocks.gitReset(...args),
  gitCheckoutDetached: (...args) => mocks.gitCheckoutDetached(...args),
  gitCompare: (...args) => mocks.gitCompare(...args),
  gitSquash: (...args) => mocks.gitSquash(...args),
  gitCreateBranchAt: (...args) => mocks.gitCreateBranchAt(...args),
  gitRemoteAdd: (...args) => mocks.gitRemoteAdd(...args),
  gitRemoteRemove: (...args) => mocks.gitRemoteRemove(...args),
  gitRemoteRename: (...args) => mocks.gitRemoteRename(...args),
  gitWebUrl: (...args) => mocks.gitWebUrl(...args),
  gitRecheck: (...args) => mocks.gitRecheck(...args),
  gitInit: (...args) => mocks.gitInit(...args),
}));

vi.mock('../../src/side_panel/commit-message-generator.js', () => ({
  generateCommitMessage: (...args) => mocks.generateCommitMessage(...args),
}));

const { showGitView, hideGitView, resetGitView } = await import('../../src/side_panel/git-panel.js');
const { default: panelState } = await import('../../src/side_panel/state.js');

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

// 提交信息记忆的存储桩：get 走回调，set 记录并合并
const storageState = {
  map: { '/repo': ['older message', 'previous message'] },
  preferences: {},
};
const storageSets = [];
globalThis.chrome = {
  storage: {
    local: {
      get: (keys, cb) => {
        const result = { gitCommitHistory: storageState.map };
        const requested = Array.isArray(keys) ? keys : [keys];
        requested.forEach((key) => {
          if (key in storageState.preferences) result[key] = storageState.preferences[key];
        });
        if (cb) cb(result);
        return Promise.resolve(result);
      },
      set: (obj) => {
        storageSets.push(obj);
        if (obj.gitCommitHistory) storageState.map = obj.gitCommitHistory;
        Object.entries(obj).forEach(([key, value]) => {
          if (key !== 'gitCommitHistory') storageState.preferences[key] = value;
        });
        return Promise.resolve();
      },
    },
  },
};

function buildDom() {
  document.body.innerHTML = `
    <div id="toastContainer"></div>
    <div id="workspacePanel" class="expanded git-mode">
      <div id="workspacePanelContent"></div>
    </div>
    <div id="gitRepoWrap" style="display:none;">
      <button id="gitRepoBtn" type="button"><span id="gitRepoName"></span></button>
      <div id="gitRepoMenu" style="display:none;">
        <div id="gitRepoSearchWrap" style="display:none;"><input id="gitRepoSearch" /></div>
        <div id="gitRepoList"></div>
      </div>
    </div>
    <div id="gitBranchWrap" style="display:none;">
      <button id="gitBranchBtn" type="button"><span id="gitBranchName"></span></button>
      <div id="gitBranchMenu" style="display:none;">
        <input id="gitBranchSearch" />
        <button id="gitCreateBranchBtn"></button>
        <button id="gitManageBranchesBtn"></button>
        <div id="gitBranchList"></div>
      </div>
    </div>
    <div id="gitScopeNote"></div>
    <div id="gitSubtabs" style="display:none;">
      <button id="gitTabChanges" class="active" type="button"></button>
      <button id="gitTabHistory" type="button"></button>
      <button id="gitTabBranches" type="button"></button>
    </div>
    <div id="gitHistorySearchWrap" style="display:none;">
      <div class="git-history-search-row">
        <input id="gitHistorySearch" />
        <button id="gitHistoryFilterToggle" type="button" aria-expanded="false" title="展开更多搜索条件">
          <span class="git-history-filter-toggle-label">展开更多</span>
          <span id="gitHistoryFilterBadge" style="display:none;"></span>
        </button>
      </div>
      <div id="gitHistoryFilters" style="display:none;">
        <select id="gitHistoryBranch"><option value="">全部</option></select>
        <select id="gitHistoryAuthor"><option value="">全部作者</option></select>
        <input id="gitHistorySince" type="date" />
        <input id="gitHistoryUntil" type="date" />
        <button id="gitHistoryClear" type="button" style="display:none;"></button>
      </div>
    </div>
    <div id="gitConflictBanner" style="display:none;">
      <div id="gitConflictTitle"></div>
      <div id="gitConflictSub"></div>
      <button id="gitConflictContinue" type="button"></button>
      <button id="gitConflictAbort" type="button"></button>
    </div>
    <button id="gitRefreshBtn"></button>
    <button id="gitStageAllBtn"></button>
    <button id="gitFetchBtn"></button>
    <button id="gitPullBtn"></button>
    <button id="gitPushBtn"></button>
    <div id="gitMoreWrap">
      <button id="gitMoreBtn" type="button"></button>
      <div id="gitMoreMenu" style="display:none;">
        <button class="git-more-group" data-more-group="stash" type="button"></button>
        <button id="gitMoreTags" type="button"></button>
        <button class="git-more-group" data-more-group="sync" type="button"></button>
        <button class="git-more-group" data-more-group="commit" type="button"></button>
        <button class="git-more-group" data-more-group="repo" type="button"></button>
        <button class="git-more-group" data-more-group="danger" type="button"></button>
      </div>
      <div class="git-more-children" data-more-children="stash">
        <button id="gitMoreStashSave" type="button"></button>
        <button id="gitMoreStashList" type="button"></button>
      </div>
      <div class="git-more-children" data-more-children="sync">
        <button id="gitMorePullRebase" type="button"></button>
        <button id="gitMorePullFf" type="button"></button>
        <button id="gitMorePushForce" type="button"></button>
        <button id="gitMorePushTo" type="button"></button>
      </div>
      <div class="git-more-children" data-more-children="commit">
        <button id="gitMoreSquash" type="button"></button>
        <button id="gitMoreUndoCommit" type="button"></button>
      </div>
      <div class="git-more-children" data-more-children="repo">
        <button id="gitMoreRemotes" type="button"></button>
        <button id="gitMoreWorktrees" type="button"></button>
        <button id="gitMoreIgnore" type="button"></button>
        <button id="gitMoreExclude" type="button"></button>
        <button id="gitMoreReflog" type="button"></button>
      </div>
      <div class="git-more-children" data-more-children="danger">
        <button id="gitMoreDiscardAll" type="button"></button>
        <button id="gitMoreCleanUntracked" type="button"></button>
      </div>
    </div>
    <div id="workspaceGitCommit">
      <label id="gitAmendLabel"><input type="checkbox" id="gitAmendCheckbox" /></label>
      <div class="workspace-git-commit-input-wrap">
        <textarea id="gitCommitMessage"></textarea>
        <button id="gitAiGenerateBtn" type="button"></button>
      </div>
      <button id="gitCommitBtn"></button>
    </div>
    <div id="workspacePreviewArea" style="display:none;">
      <span id="workspacePreviewFilename"></span>
      <span id="workspacePreviewLineCount"></span>
      <button id="workspacePreviewFullscreenBtn" style="display:none;"></button>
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
    storageState.preferences = {};
    mocks.gitStatus.mockReset();
    mocks.gitDiff.mockReset();
    mocks.gitCommit.mockReset();
    mocks.gitCommit.mockResolvedValue({ success: true });
    mocks.gitLog.mockReset();
    mocks.gitLogAuthors.mockReset();
    mocks.gitReflog.mockReset();
    mocks.gitShow.mockReset();
    mocks.gitBranches.mockReset();
    mocks.gitCheckout.mockReset();
    mocks.gitRemote.mockReset();
    mocks.gitCreateBranch.mockReset();
    mocks.gitCheckoutRemote.mockReset();
    mocks.gitStashList.mockReset();
    mocks.gitStashDiff.mockReset();
    mocks.gitStashSave.mockReset();
    mocks.gitStashAction.mockReset();
    mocks.gitUndoCommit.mockReset();
    mocks.gitDiscardAll.mockReset();
    mocks.gitCleanUntracked.mockReset();
    mocks.generateCommitMessage.mockReset();
    mocks.generateCommitMessage.mockResolvedValue({ ok: true, message: 'feat: 自动生成的提交信息' });
    mocks.gitDeleteBranch.mockReset();
    mocks.gitRenameBranch.mockReset();
    mocks.gitMergeBranch.mockReset();
    mocks.gitSetBranchUpstream.mockReset();
    mocks.gitDeleteRemoteBranch.mockReset();
    mocks.gitTags.mockReset();
    mocks.gitCreateTag.mockReset();
    mocks.gitDeleteTag.mockReset();
    mocks.gitPushTag.mockReset();
    mocks.gitRevert.mockReset();
    mocks.gitCherryPick.mockReset();
    mocks.gitResolveConflict.mockReset();
    mocks.gitContinueOperation.mockReset();
    mocks.gitAbortOperation.mockReset();
    mocks.gitFileHistory.mockReset();
    mocks.gitBlame.mockReset();
    mocks.gitAddIgnore.mockReset();
    mocks.gitIgnoreList.mockReset();
    mocks.gitIgnoreRemove.mockReset();
    mocks.gitIgnoreSave.mockReset();
    mocks.gitExcludeGet.mockReset();
    mocks.gitExcludeSave.mockReset();
    mocks.gitWorktrees.mockReset();
    mocks.gitWorktreeAdd.mockReset();
    mocks.gitWorktreeRemove.mockReset();
    mocks.gitWorktreePrune.mockReset();
    mocks.gitWorktreeSetLock.mockReset();
    mocks.gitRemotes.mockReset();
    mocks.gitReset.mockReset();
    mocks.gitCheckoutDetached.mockReset();
    mocks.gitCompare.mockReset();
    mocks.gitSquash.mockReset();
    mocks.gitCreateBranchAt.mockReset();
    mocks.gitRemoteAdd.mockReset();
    mocks.gitRemoteRemove.mockReset();
    mocks.gitRemoteRename.mockReset();
    mocks.gitWebUrl.mockReset();
    mocks.gitRecheck.mockReset();
    mocks.gitInit.mockReset();
  });

  afterEach(() => {
    hideGitView();
    // 弹窗挂在 body 上，用例之间必须清理，否则会一直挡住自动刷新
    document.querySelectorAll('.modal-overlay').forEach(node => node.remove());
  });

  function setupBranchTabMocks() {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitBranches.mockResolvedValue({
      success: true,
      current: 'main',
      detached: false,
      branches: [
        { name: 'main', upstream: 'origin/main', sha: 'aaa1111', subject: 'main commit' },
        { name: 'dev', upstream: '', sha: 'bbb2222', subject: 'dev commit' },
        { name: 'feature', upstream: 'origin/feature', sha: 'ccc3333', subject: 'feature commit' },
      ],
      remotes: [
        { name: 'origin/main', sha: 'aaa1111', subject: 'main commit' },
        { name: 'origin/dev', sha: 'ddd4444', subject: 'remote dev commit' },
      ],
    });
    mocks.gitCompare.mockResolvedValue({
      success: true,
      diff: 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-old\n+new\n',
    });
  }

  async function openBranchTab() {
    await showGitView();
    const tab = document.getElementById('gitTabBranches');
    expect(tab).toBeTruthy();
    tab.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    await flush();
  }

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
    expect(document.getElementById('gitBranchName').textContent).toContain('main');
    expect(document.getElementById('workspaceGitCommit').style.display).toBe('');
  });

  it('未检测到 Git 时展示空态并支持「重新检测」自愈', async () => {
    // 初始：代理端误判未安装 Git → 空态，出现「重新检测」+「前往下载 Git」两个按钮
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: false,
      repos: [],
      repo: null,
    });

    await showGitView();
    const content = document.getElementById('workspacePanelContent');
    const recheckBtn = content.querySelector('#gitRecheckBtn');
    const installBtn = content.querySelector('#gitInstallBtn');
    expect(recheckBtn).toBeTruthy();
    expect(recheckBtn.textContent).toBe('重新检测');
    expect(installBtn).toBeTruthy();
    expect(installBtn.textContent).toBe('前往下载 Git');
    expect(content.textContent).toContain('未检测到 Git');

    // 点击「重新检测」：按钮禁用并切到检测中文案，调 gitRecheck 后重新加载状态
    mocks.gitRecheck.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'inside' }],
      repo: null,
    });
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'inside' }],
      repo: { root: '/repo', branch: 'main', changes: [] },
    });

    recheckBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(recheckBtn.disabled).toBe(true);
    expect(recheckBtn.textContent).toBe('检测中…');

    await flush();
    await flush();

    expect(mocks.gitRecheck).toHaveBeenCalledTimes(1);
    // 重新检测后 loadGitStatus 又调了一次 status，面板自愈渲染出仓库视图
    expect(mocks.gitStatus).toHaveBeenCalledTimes(2);
    expect(content.querySelector('#gitRecheckBtn')).toBeNull();
    expect(document.getElementById('gitBranchWrap').style.display).toBe('');
  });

  it('重新检测仍失败时按钮恢复可用，不卡在「检测中…」', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: false,
      repos: [],
      repo: null,
    });
    await showGitView();

    const content = document.getElementById('workspacePanelContent');
    const recheckBtn = content.querySelector('#gitRecheckBtn');
    expect(recheckBtn).toBeTruthy();

    // 重探后仍不可用：应回到空态且按钮可再次点击
    mocks.gitRecheck.mockResolvedValue({
      success: true,
      gitAvailable: false,
      repos: [],
      repo: null,
    });

    recheckBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(recheckBtn.disabled).toBe(true);
    expect(recheckBtn.textContent).toBe('检测中…');

    await flush();
    await flush();

    expect(mocks.gitRecheck).toHaveBeenCalledTimes(1);
    const btnAfter = content.querySelector('#gitRecheckBtn');
    expect(btnAfter).toBeTruthy();
    expect(btnAfter.disabled).toBe(false);
    expect(btnAfter.textContent).toBe('重新检测');
  });

  it('「当前目录不是仓库」空态提供一键初始化，成功后自动渲染仓库视图', async () => {
    mocks.gitStatus.mockResolvedValue({ success: true, gitAvailable: true, repos: [], repo: null });
    await showGitView();

    const content = document.getElementById('workspacePanelContent');
    const initBtn = content.querySelector('#gitInitBtn');
    expect(initBtn).toBeTruthy();
    expect(initBtn.textContent).toBe('初始化 Git 仓库');
    // 有仓库可用性但目录为空：只给初始化入口，不出现「重新检测」
    expect(content.querySelector('#gitRecheckBtn')).toBeNull();
    // 无仓库时仓库相关工具栏按钮置灰，刷新保留（它负责重新发现仓库）
    ['gitFetchBtn', 'gitPullBtn', 'gitPushBtn', 'gitMoreBtn'].forEach((id) => {
      expect(document.getElementById(id).disabled).toBe(true);
    });
    expect(document.getElementById('gitRefreshBtn').disabled).toBe(false);

    mocks.gitInit.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'inside' }],
      repo: null,
    });
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'inside' }],
      repo: { root: '/repo', branch: 'main', changes: [] },
    });

    initBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(initBtn.disabled).toBe(true);
    expect(initBtn.textContent).toBe('初始化中…');

    await flush();
    await flush();

    expect(mocks.gitInit).toHaveBeenCalledTimes(1);
    // 初始化后重新加载状态，面板自愈成仓库视图
    expect(mocks.gitStatus).toHaveBeenCalledTimes(2);
    expect(content.querySelector('#gitInitBtn')).toBeNull();
    expect(document.getElementById('gitBranchWrap').style.display).toBe('');
    // 仓库出现后工具栏按钮恢复可用
    ['gitFetchBtn', 'gitPullBtn', 'gitPushBtn', 'gitMoreBtn'].forEach((id) => {
      expect(document.getElementById(id).disabled).toBe(false);
    });
  });

  it('初始化失败：按钮恢复可用，仍停在空态', async () => {
    mocks.gitStatus.mockResolvedValue({ success: true, gitAvailable: true, repos: [], repo: null });
    await showGitView();

    const content = document.getElementById('workspacePanelContent');
    const initBtn = content.querySelector('#gitInitBtn');
    mocks.gitInit.mockResolvedValue({ success: false, error: '当前工作目录已在 Git 仓库内，无需初始化' });

    initBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    await flush();

    const btnAfter = content.querySelector('#gitInitBtn');
    expect(btnAfter).toBeTruthy();
    expect(btnAfter.disabled).toBe(false);
    expect(btnAfter.textContent).toBe('初始化 Git 仓库');
    expect(mocks.gitStatus).toHaveBeenCalledTimes(1);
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
    // diff 预览也提供全屏入口（由工作目录面板统一处理全屏切换）
    expect(document.getElementById('workspacePreviewFullscreenBtn').style.display).toBe('');
    const preview = document.getElementById('workspacePreviewContent');
    expect(preview.querySelectorAll('.git-diff-line.add').length).toBe(1);
    expect(preview.querySelectorAll('.git-diff-line.del').length).toBe(1);
  });

  it('提交信息输入框支持上下键翻看历史记忆', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', branch: 'main', changes: [] },
    });

    await showGitView();
    const input = document.getElementById('gitCommitMessage');
    const press = (key) => input.dispatchEvent(new KeyboardEvent('keydown', {
      key, bubbles: true, cancelable: true,
    }));

    press('ArrowUp');
    expect(input.value).toBe('previous message');
    press('ArrowUp');
    expect(input.value).toBe('older message');
    press('ArrowDown');
    expect(input.value).toBe('previous message');
    press('ArrowDown');
    expect(input.value).toBe('');
  });

  it('提交成功后记住提交信息并可再次取回', async () => {    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: {
        root: '/repo',
        branch: 'main',
        changes: [
          { path: 'a.js', code: 'M', staged: true, unstaged: false, kind: 'tracked' },
        ],
      },
    });

    await showGitView();
    const input = document.getElementById('gitCommitMessage');
    input.value = 'new commit message';
    input.dispatchEvent(new Event('input'));
    document.getElementById('gitCommitBtn').click();
    await flush();

    const saved = storageSets.some(obj => (obj.gitCommitHistory?.['/repo'] || []).includes('new commit message'));
    expect(saved).toBe(true);

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    expect(input.value).toBe('new commit message');
  });

  it('点击 AI 生成按钮会把生成的提交信息回填到输入框', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: {
        root: '/repo',
        branch: 'main',
        changes: [
          { path: 'a.js', code: 'M', staged: true, unstaged: false, kind: 'tracked' },
        ],
      },
    });

    await showGitView();
    const btn = document.getElementById('gitAiGenerateBtn');
    const input = document.getElementById('gitCommitMessage');

    // 按钮为纯图标，无文案
    expect(btn.textContent.trim()).toBe('');

    btn.click();
    // 生成中：按钮进入 loading 态并禁用，防止重复点击
    expect(btn.classList.contains('loading')).toBe(true);
    expect(btn.disabled).toBe(true);

    await flush();
    await flush();

    expect(mocks.generateCommitMessage).toHaveBeenCalledWith('/repo', { sessionId: null });
    expect(input.value).toBe('feat: 自动生成的提交信息');
    // 生成完成：恢复按钮态
    expect(btn.classList.contains('loading')).toBe(false);
    expect(btn.disabled).toBe(false);
    expect(btn.textContent.trim()).toBe('');
  });

  it('AI 生成失败时展示 toast 且不覆盖输入框已有内容', async () => {
    mocks.generateCommitMessage.mockResolvedValue({ ok: false, error: '生成失败：模型未配置' });
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: {
        root: '/repo',
        branch: 'main',
        changes: [
          { path: 'a.js', code: 'M', staged: true, unstaged: false, kind: 'tracked' },
        ],
      },
    });

    await showGitView();
    const input = document.getElementById('gitCommitMessage');
    input.value = '用户已输入的内容';
    input.dispatchEvent(new Event('input'));

    document.getElementById('gitAiGenerateBtn').click();
    await flush();
    await flush();

    expect(input.value).toBe('用户已输入的内容');
    const toast = document.getElementById('toastContainer');
    expect(toast.textContent).toContain('生成失败：模型未配置');
  });

  it('历史标签渲染提交列表并可打开 commit diff', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', branch: 'main', changes: [] },
    });
    mocks.gitLog.mockResolvedValue({
      success: true,
      commits: [
        { hash: 'abcdef1234567890', shortHash: 'abcdef1', author: 'Tester', timestamp: 1700000000, subject: 'feat: add git view', refs: 'HEAD -> main' },
      ],
    });
    mocks.gitShow.mockResolvedValue({
      success: true,
      hash: 'abcdef1234567890',
      shortHash: 'abcdef1',
      author: 'Tester',
      timestamp: 1700000000,
      subject: 'feat: add git view',
      body: 'details',
      diff: 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-old\n+new\n',
      truncated: false,
    });

    await showGitView();
    document.getElementById('gitTabHistory').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    await flush();

    const content = document.getElementById('workspacePanelContent');
    expect(mocks.gitLog).toHaveBeenCalledWith('/repo', 50);
    expect(content.querySelectorAll('.git-commit-item')).toHaveLength(1);
    expect(content.textContent).toContain('feat: add git view');

    content.querySelector('.git-commit-item').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await flush();

    expect(mocks.gitShow).toHaveBeenCalledWith('/repo', 'abcdef1234567890');
    const preview = document.getElementById('workspacePreviewContent');
    expect(preview.textContent).toContain('feat: add git view');
    expect(preview.querySelectorAll('.git-diff-line.add').length).toBe(1);
  });

  it('分支按钮展示本地分支列表并支持切换', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', branch: 'main', changes: [] },
    });
    mocks.gitBranches.mockResolvedValue({
      success: true,
      current: 'main',
      detached: false,
      branches: [
        {
          name: 'main',
          upstream: 'origin/main',
          sha: 'd1c061e',
          author: 'xiweicheng',
          subject: 'fix: 路径',
          updatedAt: 1700000000,
        },
        {
          name: 'dev',
          upstream: '',
          sha: 'c9ccc84',
          author: 'Alice',
          subject: 'feat: 新功能',
          updatedAt: 1700000100,
        },
      ],
      remotes: [
        {
          name: 'origin/dev',
          sha: 'aaa1111',
          author: 'Alice',
          subject: 'feat: remote work',
          updatedAt: 1700000200,
        },
      ],
    });
    mocks.gitCheckout.mockResolvedValue({ success: true, branch: 'dev' });
    mocks.gitCheckoutRemote.mockResolvedValue({ success: true, branch: 'dev' });

    await showGitView();
    document.getElementById('gitBranchBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    const menu = document.getElementById('gitBranchMenu');
    const list = document.getElementById('gitBranchList');
    expect(menu.style.display).toBe('');
    expect(list.querySelectorAll('.git-branch-item')).toHaveLength(3);
    expect(list.textContent).toContain('远程分支');
    const current = list.querySelector('.git-branch-item.current');
    expect(current?.textContent).toContain('main');
    expect(current?.textContent).toContain('origin/main');
    expect(current?.textContent).toContain('xiweicheng');
    expect(current?.textContent).toContain('d1c061e');

    // 点击远程分支 → 创建/切换本地跟踪分支
    list.querySelector('[data-remote-ref="origin/dev"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitCheckoutRemote).toHaveBeenCalledWith('/repo', 'origin/dev');

    // 重新打开，搜索同时过滤本地与远程
    document.getElementById('gitBranchBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    const search = document.getElementById('gitBranchSearch');
    search.value = 'dev';
    search.dispatchEvent(new Event('input'));
    expect(list.querySelectorAll('.git-branch-item')).toHaveLength(2);

    list.querySelector('[data-branch="dev"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitCheckout).toHaveBeenCalledWith('/repo', 'dev');
  });

  it('分支 Tab 单选本地分支后通过顶部新建按钮从该分支创建', async () => {
    setupBranchTabMocks();
    await openBranchTab();
    const content = document.getElementById('workspacePanelContent');
    content.querySelector('[data-branch-tab-ref="dev"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(content.querySelector('.git-branch-tab-selection-bar').style.display).toBe('none');
    content.querySelector('[data-branch-tab-create]').click();
    const overlay = document.querySelector('.modal-overlay');
    expect(overlay.querySelector('.modal-title').textContent).toContain('dev');
    overlay.querySelector('.modal-input').value = 'from-local';
    overlay.querySelector('.modal-btn-confirm').click();
    await flush();
    expect(mocks.gitCreateBranchAt).toHaveBeenCalledWith('/repo', 'bbb2222', 'from-local', true);
    expect(mocks.gitCreateBranch).not.toHaveBeenCalled();
  });

  it('分支 Tab 远程分支右键可从其提交创建本地分支', async () => {
    setupBranchTabMocks();
    await openBranchTab();
    const content = document.getElementById('workspacePanelContent');
    content.querySelector('[data-branch-tab-ref="origin/dev"]').dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, clientX: 20, clientY: 20,
    }));
    const action = document.querySelector('[data-branch-tab-action="create-from"]');
    expect(action).toBeTruthy();
    action.click();
    const overlay = document.querySelector('.modal-overlay');
    expect(overlay.querySelector('.modal-title').textContent).toContain('origin/dev');
    overlay.querySelector('.modal-input').value = 'from-remote';
    overlay.querySelector('.modal-btn-confirm').click();
    await flush();
    expect(mocks.gitCreateBranchAt).toHaveBeenCalledWith('/repo', 'ddd4444', 'from-remote', true);
    expect(mocks.gitCreateBranch).not.toHaveBeenCalled();
  });

  it('分支 Tab 多选时顶部新建按钮保持基于 HEAD 创建', async () => {
    setupBranchTabMocks();
    await openBranchTab();
    const content = document.getElementById('workspacePanelContent');
    content.querySelector('[data-branch-tab-ref="main"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    content.querySelector('[data-branch-tab-ref="dev"]').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    content.querySelector('[data-branch-tab-create]').click();
    const overlay = document.querySelector('.modal-overlay');
    overlay.querySelector('.modal-input').value = 'from-head';
    overlay.querySelector('.modal-btn-confirm').click();
    await flush();
    expect(mocks.gitCreateBranch).toHaveBeenCalledWith('/repo', 'from-head');
    expect(mocks.gitCreateBranchAt).not.toHaveBeenCalled();
  });

  it('创建分支通过输入弹窗调用后端', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitBranches.mockResolvedValue({
      success: true,
      current: 'main',
      detached: false,
      branches: [{ name: 'main', upstream: 'origin/main' }],
      remotes: [],
    });
    mocks.gitCreateBranch.mockResolvedValue({ success: true, branch: 'feat/x' });

    await showGitView();
    document.getElementById('gitBranchBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    document.getElementById('gitCreateBranchBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    const input = document.querySelector('.modal-overlay .modal-input');
    expect(input).toBeTruthy();
    input.value = 'feat/x';
    document.querySelector('.modal-overlay .modal-btn-confirm').click();
    await flush();

    expect(mocks.gitCreateBranch).toHaveBeenCalledWith('/repo', 'feat/x');
  });

  it('远程操作按钮触发 fetch/pull/push 并刷新状态', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitRemote.mockResolvedValue({ success: true });

    await showGitView();
    mocks.gitStatus.mockClear();

    document.getElementById('gitPullBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    expect(mocks.gitRemote).toHaveBeenCalledWith('/repo', 'pull');
    expect(mocks.gitStatus).toHaveBeenCalled();
  });

  it('仓库下拉使用自定义菜单并支持切换', async () => {
    const repos = [
      { root: '/repo', name: 'repo', mode: 'root' },
      { root: '/repo2', name: 'repo2', mode: 'root' },
    ];
    mocks.gitStatus.mockResolvedValueOnce({
      success: true,
      gitAvailable: true,
      repos,
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitStatus.mockResolvedValueOnce({
      success: true,
      gitAvailable: true,
      repos,
      repo: { root: '/repo2', name: 'repo2', branch: 'dev', changes: [] },
    });

    await showGitView();
    expect(document.getElementById('gitRepoWrap').style.display).toBe('');
    expect(document.getElementById('gitRepoName').textContent).toBe('repo');

    document.getElementById('gitRepoBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    const menu = document.getElementById('gitRepoMenu');
    expect(menu.style.display).toBe('');
    expect(menu.querySelectorAll('[data-repo]')).toHaveLength(2);

    menu.querySelector('[data-repo="/repo2"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    expect(mocks.gitStatus).toHaveBeenLastCalledWith('/repo2');
    expect(document.getElementById('gitRepoName').textContent).toBe('repo2');
  });

  it('仓库数量不多时下拉不展示搜索框', async () => {
    const repos = [
      { root: '/a', name: 'alpha', mode: 'root' },
      { root: '/b', name: 'beta', mode: 'root' },
    ];
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos,
      repo: { root: '/a', name: 'alpha', branch: 'main', changes: [] },
    });

    await showGitView();
    document.getElementById('gitRepoBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    // 仓库较少时隐藏搜索框，列表仍完整展示
    expect(document.getElementById('gitRepoSearchWrap').style.display).toBe('none');
    expect(document.getElementById('gitRepoMenu').querySelectorAll('[data-repo]')).toHaveLength(2);
  });

  it('仓库数量较多时下拉展示搜索框并按关键字过滤', async () => {
    const repos = Array.from({ length: 10 }, (_, i) => ({
      root: `/repo-${i}`,
      name: `repo-${i}`,
      mode: 'root',
    }));
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos,
      repo: { root: '/repo-0', name: 'repo-0', branch: 'main', changes: [] },
    });

    await showGitView();
    document.getElementById('gitRepoBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    // 超过阈值时展示搜索框
    const searchWrap = document.getElementById('gitRepoSearchWrap');
    expect(searchWrap.style.display).toBe('');
    const list = document.getElementById('gitRepoList');
    expect(list.querySelectorAll('[data-repo]')).toHaveLength(10);

    // 输入关键字同时匹配名称与路径
    const search = document.getElementById('gitRepoSearch');
    search.value = 'repo-1';
    search.dispatchEvent(new Event('input'));
    expect(list.querySelectorAll('[data-repo]')).toHaveLength(1);

    // 无匹配时展示空态
    search.value = 'zzz-not-exist';
    search.dispatchEvent(new Event('input'));
    expect(list.querySelectorAll('[data-repo]')).toHaveLength(0);
    expect(list.querySelector('.git-repo-empty')).toBeTruthy();
  });

  it('窄视图下仓库下拉收紧宽度，避免右侧被面板裁切或入口轨道遮挡', async () => {
    const repos = Array.from({ length: 10 }, (_, i) => ({
      root: `/r${i}`,
      name: `repo-${i}`,
      mode: 'root',
    }));
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos,
      repo: { root: '/r0', name: 'repo-0', branch: 'main', changes: [] },
    });

    const panel = document.getElementById('workspacePanel');
    const menu = document.getElementById('gitRepoMenu');
    const origInnerWidth = window.innerWidth;
    const origGBCR = HTMLElement.prototype.getBoundingClientRect;
    // 模拟窄面板：面板右边界 220，菜单左边 10，视口宽 300（右侧入口轨道占 32）
    window.innerWidth = 300;
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this === menu) return { left: 10, width: 240, right: 250, top: 0, bottom: 0, height: 0, toJSON: () => ({}) };
      if (this === panel) return { left: 0, width: 220, right: 220, top: 0, bottom: 0, height: 0, toJSON: () => ({}) };
      return origGBCR.call(this);
    };

    try {
      await showGitView();
      document.getElementById('gitRepoBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await flush();

      // rightLimit = min(面板右 220, 视口 300 - 轨道 32 = 268) = 220
      // available = 220 - 左边 10 - 间隙 4 = 206，下拉被收紧到 206px 避免右侧溢出
      expect(menu.style.maxWidth).toBe('206px');

      // 关闭后清空内联宽度，下次打开重新测量
      document.getElementById('gitRepoBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(menu.style.maxWidth).toBe('');
    } finally {
      window.innerWidth = origInnerWidth;
      HTMLElement.prototype.getBoundingClientRect = origGBCR;
    }
  });

  it('未跟踪文件展示撤销入口并弹出回收站确认', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: {
        root: '/repo',
        branch: 'main',
        changes: [
          { path: 'new.txt', code: 'U', staged: false, unstaged: true, kind: 'untracked' },
        ],
      },
    });

    await showGitView();
    const row = document.querySelector('.git-change-item');
    const discardBtn = row.querySelector('[data-action="discard"]');
    expect(discardBtn).toBeTruthy();

    discardBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    const modal = document.querySelector('.modal-overlay');
    expect(modal).toBeTruthy();
    expect(modal.textContent).toContain('回收站');
    modal.querySelector('.modal-btn-cancel').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

  it('勾选修改上次提交会填入上一条提交信息并带 amend 提交', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitLog.mockResolvedValue({
      success: true,
      commits: [{ hash: 'abc1234', shortHash: 'abc1234', author: 'Tester', timestamp: 1700000000, subject: 'feat: 上一次提交' }],
    });
    mocks.gitCommit.mockResolvedValue({ success: true });

    await showGitView();
    const checkbox = document.getElementById('gitAmendCheckbox');
    const input = document.getElementById('gitCommitMessage');
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));
    await flush();

    expect(mocks.gitLog).toHaveBeenCalledWith('/repo', 1);
    expect(input.value).toBe('feat: 上一次提交');

    document.getElementById('gitCommitBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    expect(mocks.gitCommit).toHaveBeenCalledWith('/repo', 'feat: 上一次提交', { amend: true });
    // 提交成功后复位 amend 状态
    expect(checkbox.checked).toBe(false);
  });

  it('更多菜单可把当前改动保存到 stash', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitStashSave.mockResolvedValue({ success: true });

    await showGitView();
    document.getElementById('gitMoreBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(document.getElementById('gitMoreMenu').style.display).toBe('');

    document.getElementById('gitMoreStashSave').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    const dialog = document.querySelector('.modal-overlay');
    const dialogInput = dialog.querySelector('.modal-input');
    expect(dialogInput.value).toBe('WIP on main');
    dialog.querySelector('.modal-btn-confirm').click();
    await flush();

    expect(mocks.gitStashSave).toHaveBeenCalledWith('/repo', 'WIP on main');
  });

  it('更多菜单分组项悬停自动展开二级菜单且互斥', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });

    await showGitView();
    document.getElementById('gitMoreBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const menu = document.getElementById('gitMoreMenu');
    expect(menu.style.display).toBe('');

    const stashGroup = menu.querySelector('[data-more-group="stash"]');
    const stashFlyout = document.querySelector('[data-more-children="stash"]');
    const syncGroup = menu.querySelector('[data-more-group="sync"]');
    const syncFlyout = document.querySelector('[data-more-children="sync"]');

    // 悬停即展开，无需先点击一级
    stashGroup.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(stashFlyout.classList.contains('open')).toBe(true);
    expect(stashGroup.classList.contains('open')).toBe(true);
    expect(stashGroup.getAttribute('aria-expanded')).toBe('true');

    // 互斥：悬停到另一个分组，前一个收起
    syncGroup.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(syncFlyout.classList.contains('open')).toBe(true);
    expect(stashFlyout.classList.contains('open')).toBe(false);
    expect(stashGroup.classList.contains('open')).toBe(false);

    // 点击分组也能展开（触屏兜底）
    const commitGroup = menu.querySelector('[data-more-group="commit"]');
    const commitFlyout = document.querySelector('[data-more-children="commit"]');
    commitGroup.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(commitFlyout.classList.contains('open')).toBe(true);
    expect(syncFlyout.classList.contains('open')).toBe(false);

    // 关闭一级菜单时一并收起二级菜单
    document.getElementById('gitMoreBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(commitFlyout.classList.contains('open')).toBe(false);
    expect(commitGroup.classList.contains('open')).toBe(false);
  });

  it('悬停普通菜单项时收起已展开的二级菜单', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });

    await showGitView();
    document.getElementById('gitMoreBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const menu = document.getElementById('gitMoreMenu');
    const stashGroup = menu.querySelector('[data-more-group="stash"]');
    const stashFlyout = document.querySelector('[data-more-children="stash"]');

    // 悬停分组项 → 展开二级菜单
    stashGroup.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(stashFlyout.classList.contains('open')).toBe(true);

    // 移到中间的普通菜单项（「标签…」）→ 上一个分组的二级菜单应收起
    document.getElementById('gitMoreTags').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(stashFlyout.classList.contains('open')).toBe(false);
    expect(stashGroup.classList.contains('open')).toBe(false);
    expect(stashGroup.getAttribute('aria-expanded')).toBe('false');

    // 再移到下一个分组仍能正常展开
    menu.querySelector('[data-more-group="sync"]')
      .dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(document.querySelector('[data-more-children="sync"]').classList.contains('open')).toBe(true);
  });

  it('离开菜单后延时收起二级菜单，移入二级菜单则取消收起', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });

    await showGitView();
    document.getElementById('gitMoreBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const menu = document.getElementById('gitMoreMenu');
    const stashGroup = menu.querySelector('[data-more-group="stash"]');
    const stashFlyout = document.querySelector('[data-more-children="stash"]');

    stashGroup.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(stashFlyout.classList.contains('open')).toBe(true);

    // 离开一级菜单：在延时窗口内仍展开
    menu.dispatchEvent(new MouseEvent('mouseleave'));
    expect(stashFlyout.classList.contains('open')).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(stashFlyout.classList.contains('open')).toBe(false);

    // 重新展开后，移入二级菜单可取消收起
    stashGroup.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    menu.dispatchEvent(new MouseEvent('mouseleave'));
    stashFlyout.dispatchEvent(new MouseEvent('mouseenter'));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(stashFlyout.classList.contains('open')).toBe(true);
  });

  it('暂存列表展示记录并支持应用指定 stash', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitStashList.mockResolvedValue({
      success: true,
      stashes: [{ ref: 'stash@{0}', timestamp: 1700000000, subject: 'WIP on main' }],
    });
    mocks.gitStashAction.mockResolvedValue({ success: true });

    await showGitView();
    document.getElementById('gitMoreBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('gitMoreStashList').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    expect(mocks.gitStashList).toHaveBeenCalledWith('/repo');
    const overlay = document.querySelector('.git-stash-dialog').closest('.modal-overlay');
    const row = overlay.querySelector('.git-stash-row');
    expect(row.textContent).toContain('WIP on main');

    row.querySelector('[data-stash-action="apply"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    expect(mocks.gitStashAction).toHaveBeenCalledWith('/repo', 'apply', 'stash@{0}');
  });

  it('stash 支持查看 diff 预览', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitStashList.mockResolvedValue({
      success: true,
      stashes: [{ ref: 'stash@{0}', timestamp: 1700000000, subject: 'WIP on main' }],
    });
    mocks.gitStashDiff.mockResolvedValue({
      success: true,
      patch: 'diff --git a/a.txt b/a.txt\n@@ -1 +1 @@\n+hello\n',
    });

    await showGitView();
    document.getElementById('gitMoreBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('gitMoreStashList').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    const overlay = document.querySelector('.git-stash-dialog').closest('.modal-overlay');
    overlay.querySelector('[data-stash-action="view"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    expect(mocks.gitStashDiff).toHaveBeenCalledWith('/repo', 'stash@{0}');
    const preview = document.getElementById('workspacePreviewContent');
    expect(preview.textContent).toContain('+hello');
    expect(document.getElementById('workspacePreviewArea').style.display).toBe('flex');
  });

  it('拓扑图超过 10 条泳道时不裁剪节点', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitBranches.mockResolvedValue({ success: true, current: 'main', branches: [], remotes: [] });
    mocks.gitLogAuthors.mockResolvedValue({ success: true, authors: [] });
    const commits = Array.from({ length: 11 }, (_, i) => ({
      hash: `hash${i}`, shortHash: `hash${i}`, author: 'Alice', timestamp: 1700000000 - i,
      subject: `tip ${i}`, parents: ['basehash'], refs: '',
    }));
    commits.push({
      hash: 'basehash', shortHash: 'basehas', author: 'Alice', timestamp: 1600000000,
      subject: 'base', parents: [], refs: '',
    });
    mocks.gitLog.mockResolvedValue({ success: true, graph: true, commits });

    await showGitView();
    document.getElementById('gitTabHistory').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    await flush();

    const graph = document.querySelector('.git-commit-graph');
    expect(graph.getAttribute('width')).toBe('154');
    const circles = Array.from(document.querySelectorAll('.git-commit-graph circle'));
    expect(circles).toHaveLength(12);
    const maxX = Math.max(...circles.map(c => Number(c.getAttribute('cx'))));
    expect(maxX).toBeLessThan(154);
  });

  it('历史筛选支持所有分支', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitBranches.mockResolvedValue({
      success: true,
      current: 'main',
      branches: [{ name: 'main', upstream: '' }],
      remotes: [],
    });
    mocks.gitLog.mockResolvedValue({ success: true, commits: [] });

    await showGitView();
    document.getElementById('gitTabHistory').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    await flush();

    const select = document.getElementById('gitHistoryBranch');
    const allOption = document.createElement('option');
    allOption.value = '__all__';
    select.appendChild(allOption);
    select.value = '__all__';
    select.dispatchEvent(new Event('change'));
    await flush();

    expect(mocks.gitLog).toHaveBeenLastCalledWith('/repo', 50, {
      query: '', branch: '', author: '', since: '', until: '', all: true,
    });
  });

  it('丢弃全部更改需要二次确认', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitDiscardAll.mockResolvedValue({ success: true });

    await showGitView();
    document.getElementById('gitMoreBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('gitMoreDiscardAll').dispatchEvent(new MouseEvent('click', { bubbles: true }));

    const modal = document.querySelector('.modal-overlay');
    expect(modal.textContent).toContain('丢弃');
    modal.querySelector('.modal-btn-confirm').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    expect(mocks.gitDiscardAll).toHaveBeenCalledWith('/repo');
  });

  it('清理未跟踪文件需确认并提示清理数量', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitCleanUntracked.mockResolvedValue({
      success: true, trashed: ['a.txt', 'b.txt'], failed: [], total: 2, truncated: false,
    });

    await showGitView();
    document.getElementById('gitMoreBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('gitMoreCleanUntracked').dispatchEvent(new MouseEvent('click', { bubbles: true }));

    const modal = document.querySelector('.modal-overlay');
    expect(modal.textContent).toContain('回收站');
    modal.querySelector('.modal-btn-confirm').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    expect(mocks.gitCleanUntracked).toHaveBeenCalledWith('/repo');
    expect(document.getElementById('toastContainer').textContent).toContain('2');
  });

  it('自动刷新在状态未变化时跳过重渲染', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });

    await showGitView();
    const content = document.getElementById('workspacePanelContent');
    content.innerHTML = '<div id="marker"></div>';
    mocks.gitStatus.mockClear();

    window.dispatchEvent(new Event('focus'));
    await flush();
    await flush();

    expect(mocks.gitStatus).toHaveBeenCalled();
    expect(content.querySelector('#marker')).toBeTruthy();
  });

  it('分支管理弹窗支持合并、重命名与强制删除', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitBranches.mockResolvedValue({
      success: true,
      current: 'main',
      detached: false,
      branches: [{ name: 'main', upstream: 'origin/main' }, { name: 'dev', upstream: '' }],
      remotes: [],
    });
    mocks.gitMergeBranch.mockResolvedValue({ success: true });
    mocks.gitRenameBranch.mockResolvedValue({ success: true, branch: 'dev2' });
    mocks.gitDeleteBranch.mockResolvedValueOnce({ success: false, code: 'not_merged', error: 'not merged' });
    mocks.gitDeleteBranch.mockResolvedValueOnce({ success: true, branch: 'dev' });

    const openManage = async () => {
      document.getElementById('gitManageBranchesBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await flush();
    };
    // 行内操作已收进「⋯」菜单，点击动作前先展开
    const pickAction = async (dialogEl, branch, action) => {
      dialogEl.querySelector(`[data-branch="${branch}"] [data-manage-more]`)
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await flush();
      const item = document.querySelector(`.git-branch-more-menu [data-manage-action="${action}"]`);
      expect(item).toBeTruthy();
      item.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await flush();
    };
    // 子弹窗叠加在分支管理弹窗之上，取最后追加的遮罩层即最上层弹窗
    const topOverlay = () => [...document.querySelectorAll('.modal-overlay')].pop();

    await showGitView();

    await openManage();
    const dialog = document.querySelector('.git-branch-manage-dialog');
    expect(dialog).toBeTruthy();
    expect(dialog.querySelectorAll('.git-branch-manage-row')).toHaveLength(2);

    // 合并到当前分支：打开合并选项弹窗时，分支管理弹窗不应被销毁
    await pickAction(dialog, 'dev', 'merge');
    expect(document.querySelector('.git-branch-manage-dialog')).toBe(dialog);
    topOverlay().querySelector('.modal-btn-confirm')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitMergeBranch).toHaveBeenCalledWith('/repo', 'dev', { noFf: false, squash: false });
    expect(document.querySelector('.git-branch-manage-dialog')).toBe(dialog);

    // 重命名
    await pickAction(dialog, 'dev', 'rename');
    const input = topOverlay().querySelector('.modal-input');
    input.value = 'dev2';
    topOverlay().querySelector('.modal-btn-confirm')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitRenameBranch).toHaveBeenCalledWith('/repo', 'dev', 'dev2');

    // 删除：未合并时二次确认强制删除
    await pickAction(dialog, 'dev', 'delete');
    topOverlay().querySelector('.modal-btn-confirm')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitDeleteBranch).toHaveBeenNthCalledWith(1, '/repo', 'dev', false);

    const forceModal = topOverlay();
    expect(forceModal).not.toBe(dialog);
    expect(forceModal.querySelector('.modal-btn-confirm')).toBeTruthy();
    forceModal.querySelector('.modal-btn-confirm')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitDeleteBranch).toHaveBeenNthCalledWith(2, '/repo', 'dev', true);
  });

  it('分支管理弹窗标题展示分支个数并支持检索过滤', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitBranches.mockResolvedValue({
      success: true,
      current: 'main',
      detached: false,
      branches: [
        { name: 'main', upstream: 'origin/main' },
        { name: 'dev', upstream: '' },
        { name: 'feature-login', upstream: '' },
        { name: 'feature-pay', upstream: 'origin/feature-pay' },
      ],
      remotes: [
        { name: 'origin/main' },
        { name: 'origin/dev' },
        { name: 'origin/feature-login' },
      ],
    });

    await showGitView();
    document.getElementById('gitManageBranchesBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    const dialog = document.querySelector('.git-branch-manage-dialog');
    expect(dialog).toBeTruthy();

    // 标题右侧展示本地 + 远程分支总数（4 本地 + 3 远程）
    const count = dialog.querySelector('[data-manage-count]');
    expect(count.textContent).toBe('7');
    const localRows = () => dialog.querySelector('[data-manage-list="local"]').querySelectorAll('.git-branch-manage-row');
    const remoteRows = () => dialog.querySelector('[data-manage-list="remote"]').querySelectorAll('.git-branch-manage-row');
    expect(localRows()).toHaveLength(4);
    expect(dialog.querySelector('[data-manage-section="remote"]').style.display).not.toBe('none');
    expect(remoteRows()).toHaveLength(3);

    // 检索：实时过滤本地 + 远程，计数变为「命中/总数」
    const input = dialog.querySelector('.git-branch-manage-search');
    input.value = 'feature';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(localRows()).toHaveLength(2);
    expect(remoteRows()).toHaveLength(1);
    expect(count.textContent).toBe('3/7');

    // 无匹配时本地列表展示空态
    input.value = 'zzz';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(localRows()).toHaveLength(0);
    expect(dialog.querySelector('[data-manage-list="local"] .git-branch-empty')).toBeTruthy();
    expect(count.textContent).toBe('0/7');

    // 清空检索恢复全部
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(localRows()).toHaveLength(4);
    expect(count.textContent).toBe('7');
  });

  it('分支管理弹窗无远程分支时隐藏远程分区', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitBranches.mockResolvedValue({
      success: true,
      current: 'main',
      detached: false,
      branches: [{ name: 'main', upstream: 'origin/main' }],
      remotes: [],
    });

    await showGitView();
    document.getElementById('gitManageBranchesBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    const dialog = document.querySelector('.git-branch-manage-dialog');
    expect(dialog).toBeTruthy();
    expect(dialog.querySelector('[data-manage-section="remote"]').style.display).toBe('none');
    expect(dialog.querySelector('[data-manage-count]').textContent).toBe('1');
  });

  it('分支固定头部使用与面板一致的不透明背景，避免滚动内容从缝隙透出', () => {
    const css = readFileSync('src/side_panel/styles.css', 'utf8');
    const headerStyles = css.match(/\.git-branch-tab-header\s*\{([^}]*)\}/)?.[1] || '';
    expect(headerStyles).toContain('background: rgba(var(--surface-rgb), 1);');
  });

  it('分支管理 Tab 列出本地和远程分支，支持筛选及 Shift 多选且保留原管理弹窗', async () => {
    setupBranchTabMocks();
    await openBranchTab();

    const content = document.getElementById('workspacePanelContent');
    expect(document.getElementById('gitTabBranches').classList.contains('active')).toBe(true);
    expect(content.querySelectorAll('.git-branch-tab-row')).toHaveLength(5);
    expect(content.querySelector('[data-branch-tab-checkbox]')).toBeNull();
    expect(content.querySelector('[data-branch-tab-section="local"]').textContent).toContain('本地分支');
    expect(content.querySelector('[data-branch-tab-section="remote"]').textContent).toContain('远程分支');
    expect(content.querySelector('[data-branch-tab-ref="main"]').classList.contains('current')).toBe(true);
    expect(content.querySelector('[data-branch-tab-ref="dev"] .git-branch-tab-sub').getAttribute('title')).toBe('dev commit');
    expect(content.querySelector('.git-branch-tab-search [data-branch-tab-count]')).toBeTruthy();
    expect(content.querySelector('.git-branch-tab-summary')).toBeNull();
    expect(content.querySelector('[data-branch-tab-create] svg')).toBeTruthy();
    expect(content.querySelector('[data-branch-tab-refresh] svg')).toBeTruthy();
    const stickyHeader = content.querySelector('.git-branch-tab-header');
    expect(stickyHeader).toBeTruthy();
    expect(stickyHeader.querySelector('.git-branch-tab-toolbar')).toBeTruthy();
    expect(stickyHeader.querySelector('.git-branch-tab-selection-bar')).toBeTruthy();

    const search = content.querySelector('#gitBranchTabSearch');
    search.value = 'dev';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    expect(content.querySelectorAll('.git-branch-tab-row')).toHaveLength(2);
    expect(content.querySelector('[data-branch-tab-count]').textContent).toBe('2/5');
    content.querySelector('[data-branch-tab-search-clear]').click();
    expect(content.querySelectorAll('.git-branch-tab-row')).toHaveLength(5);

    content.querySelector('[data-branch-tab-ref="dev"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    content.querySelector('[data-branch-tab-ref="feature"]').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    expect(content.querySelectorAll('.git-branch-tab-row.selected')).toHaveLength(2);

    document.getElementById('gitManageBranchesBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(document.querySelector('.git-branch-manage-dialog')).toBeTruthy();
  });

  it('Git 子 Tab 按会话记忆，新会话默认更改且各会话独立恢复', async () => {
    const previousSessionId = panelState.activeSessionId;
    try {
      panelState.activeSessionId = 'session-a';
      resetGitView();
      setupBranchTabMocks();
      await openBranchTab();
      expect(storageSets.some(obj => obj['gitActiveSubtab_session-a'] === 'branches')).toBe(true);

      resetGitView();
      await showGitView();
      expect(document.getElementById('gitTabBranches').classList.contains('active')).toBe(true);

      panelState.activeSessionId = 'session-b';
      resetGitView();
      await showGitView();
      expect(document.getElementById('gitTabChanges').classList.contains('active')).toBe(true);
      expect(document.getElementById('gitTabBranches').classList.contains('active')).toBe(false);

      panelState.activeSessionId = 'session-a';
      resetGitView();
      await showGitView();
      expect(document.getElementById('gitTabBranches').classList.contains('active')).toBe(true);
      expect(document.querySelectorAll('.git-branch-tab-row')).toHaveLength(5);
    } finally {
      panelState.activeSessionId = previousSessionId;
    }
  });

  it('同一工作目录的 Git 视图切换会话时仍恢复各会话的子 Tab', async () => {
    const previousSessionId = panelState.activeSessionId;
    try {
      panelState.activeSessionId = 'session-a';
      resetGitView();
      setupBranchTabMocks();
      await openBranchTab();

      panelState.activeSessionId = 'session-b';
      document.dispatchEvent(new CustomEvent('session-switched', { detail: { sessionId: 'session-b' } }));
      for (let i = 0; i < 6; i++) await flush();
      expect(document.getElementById('gitTabChanges').classList.contains('active')).toBe(true);
      expect(document.getElementById('gitTabBranches').classList.contains('active')).toBe(false);

      panelState.activeSessionId = 'session-a';
      document.dispatchEvent(new CustomEvent('session-switched', { detail: { sessionId: 'session-a' } }));
      for (let i = 0; i < 6; i++) await flush();
      expect(document.getElementById('gitTabBranches').classList.contains('active')).toBe(true);
    } finally {
      panelState.activeSessionId = previousSessionId;
    }
  });

  it('分支管理 Tab 选择两个分支后可交换方向并比较', async () => {
    setupBranchTabMocks();
    await openBranchTab();
    const content = document.getElementById('workspacePanelContent');

    content.querySelector('[data-branch-tab-ref="main"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    content.querySelector('[data-branch-tab-ref="dev"]').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    expect(content.querySelectorAll('.git-branch-tab-row.selected')).toHaveLength(2);
    expect(content.querySelector('.git-branch-tab-selection-bar').style.display).not.toBe('none');

    content.querySelector('[data-branch-tab-swap]').click();
    content.querySelector('[data-branch-tab-compare]').click();
    await flush();

    expect(mocks.gitCompare).toHaveBeenCalledWith('/repo', 'dev', 'main');
    expect(document.querySelector('.git-compare-dialog .git-compare-sub').textContent).toContain('dev → main');
  });

  it('分支管理 Tab 单分支和远程分支右键菜单复用对应操作', async () => {
    setupBranchTabMocks();
    await openBranchTab();
    const content = document.getElementById('workspacePanelContent');
    const contextMenu = (ref) => {
      content.querySelector(`[data-branch-tab-ref="${ref}"]`).dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, clientX: 20, clientY: 20,
      }));
      return document.querySelector('.git-context-menu');
    };

    const localMenu = contextMenu('dev');
    expect(localMenu.querySelector('[data-branch-tab-action="checkout"]')).toBeTruthy();
    expect(localMenu.querySelector('[data-branch-tab-action="merge"]')).toBeTruthy();
    expect(localMenu.querySelector('[data-branch-tab-action="compare-current"]')).toBeTruthy();
    expect(localMenu.querySelector('[data-branch-tab-action="upstream"]')).toBeTruthy();
    expect(localMenu.querySelector('[data-branch-tab-action="rename"]')).toBeTruthy();
    expect(localMenu.querySelector('[data-branch-tab-action="delete"]')).toBeTruthy();
    localMenu.querySelector('[data-branch-tab-action="merge"]').click();
    expect(document.querySelector('.git-merge-desc').textContent).toContain('dev');

    const remoteMenu = contextMenu('origin/dev');
    expect(remoteMenu.querySelector('[data-branch-tab-action="checkout-remote"]')).toBeTruthy();
    expect(remoteMenu.querySelector('[data-branch-tab-action="merge"]')).toBeTruthy();
    expect(remoteMenu.querySelector('[data-branch-tab-action="compare-current"]')).toBeTruthy();
    expect(remoteMenu.querySelector('[data-branch-tab-action="delete-remote"]')).toBeTruthy();
    expect(remoteMenu.querySelector('[data-branch-tab-action="rename"]')).toBeNull();
    expect(remoteMenu.querySelector('[data-branch-tab-action="upstream"]')).toBeNull();
  });

  it('分支管理 Tab 批量删除排除当前分支、继续处理失败项且不自动强删', async () => {
    setupBranchTabMocks();
    mocks.gitDeleteBranch
      .mockResolvedValueOnce({ success: true, branch: 'dev' })
      .mockResolvedValueOnce({ success: false, code: 'not_merged', error: 'not merged' });
    await openBranchTab();
    const content = document.getElementById('workspacePanelContent');

    content.querySelector('[data-branch-tab-ref="main"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    content.querySelector('[data-branch-tab-ref="dev"]').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    content.querySelector('[data-branch-tab-ref="feature"]').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    content.querySelector('[data-branch-tab-ref="feature"]').dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, clientX: 20, clientY: 20,
    }));
    const deleteAction = document.querySelector('[data-branch-tab-action="delete-selected"]');
    expect(deleteAction).toBeTruthy();
    expect(deleteAction.textContent).toContain('2');
    deleteAction.click();

    const confirm = document.querySelector('.modal-overlay');
    expect(confirm.textContent).toContain('dev');
    expect(confirm.textContent).toContain('feature');
    expect(confirm.textContent).not.toContain('main');
    confirm.querySelector('.modal-btn-confirm').click();
    for (let i = 0; i < 6; i++) await flush();

    expect(mocks.gitDeleteBranch).toHaveBeenCalledTimes(2);
    expect(mocks.gitDeleteBranch).toHaveBeenNthCalledWith(1, '/repo', 'dev', false);
    expect(mocks.gitDeleteBranch).toHaveBeenNthCalledWith(2, '/repo', 'feature', false);
    expect(document.getElementById('toastContainer').textContent).toContain('成功 1');
    expect(document.getElementById('toastContainer').textContent).toContain('失败 1');
  });

  it('分支管理 Tab 多选远程分支不提供批量删除', async () => {
    setupBranchTabMocks();
    await openBranchTab();
    const content = document.getElementById('workspacePanelContent');
    content.querySelector('[data-branch-tab-ref="origin/main"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    content.querySelector('[data-branch-tab-ref="origin/dev"]').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    content.querySelector('[data-branch-tab-ref="origin/dev"]').dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, clientX: 20, clientY: 20,
    }));

    const menu = document.querySelector('.git-context-menu');
    expect(menu.querySelector('[data-branch-tab-action="compare"]')).toBeTruthy();
    expect(menu.querySelector('[data-branch-tab-action="delete-selected"]')).toBeNull();
    expect(menu.querySelector('[data-branch-tab-action="delete-remote"]')).toBeNull();
  });

  it('标签弹窗支持新建、推送与删除', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitTags.mockResolvedValue({
      success: true,
      tags: [{ name: 'v1.0.0', timestamp: 1700000000, subject: 'release' }],
      truncated: false,
    });
    mocks.gitCreateTag.mockResolvedValue({ success: true, tag: 'v1.1.0' });
    mocks.gitPushTag.mockResolvedValue({ success: true, tag: 'v1.0.0' });
    mocks.gitDeleteTag.mockResolvedValue({ success: true, tag: 'v1.0.0' });

    await showGitView();
    document.getElementById('gitMoreBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('gitMoreTags').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    const dialog = document.querySelector('.git-tag-dialog');
    expect(dialog).toBeTruthy();
    expect(dialog.querySelector('[data-tag="v1.0.0"]')).toBeTruthy();

    // 推送
    dialog.querySelector('[data-tag-action="push"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitPushTag).toHaveBeenCalledWith('/repo', 'v1.0.0');

    // 删除
    dialog.querySelector('[data-tag-action="delete"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const confirm = document.querySelector('.modal-overlay .modal-btn-confirm');
    confirm.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitDeleteTag).toHaveBeenCalledWith('/repo', 'v1.0.0');

    // 新建
    dialog.querySelector('#gitTagCreateBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    const input = document.querySelector('.modal-overlay .modal-input');
    input.value = 'v1.1.0';
    document.querySelector('.modal-overlay .modal-btn-confirm')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitCreateTag).toHaveBeenCalledWith('/repo', 'v1.1.0');

    document.querySelectorAll('.modal-overlay').forEach(node => node.remove());
  });

  it('提交详情支持撤销提交与 cherry-pick', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    const commit = {
      hash: 'abcdef1234567890', shortHash: 'abcdef1', author: 'Tester', timestamp: 1700000000, subject: 'feat: x', refs: 'HEAD -> main',
    };
    mocks.gitLog.mockResolvedValue({ success: true, commits: [commit] });
    mocks.gitShow.mockResolvedValue({
      success: true, ...commit, body: '', diff: 'diff --git a/a.js b/a.js\n', truncated: false,
    });
    mocks.gitRevert.mockResolvedValue({ success: true });
    mocks.gitCherryPick.mockResolvedValue({ success: true });

    await showGitView();
    document.getElementById('gitTabHistory').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    await flush();
    document.querySelector('.git-commit-item').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await flush();

    const preview = document.getElementById('workspacePreviewContent');
    const revertBtn = preview.querySelector('[data-commit-action="revert"]');
    expect(revertBtn).toBeTruthy();
    revertBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    document.querySelector('.modal-overlay .modal-btn-confirm')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitRevert).toHaveBeenCalledWith('/repo', 'abcdef1234567890');

    // 重新打开详情验证 cherry-pick
    document.querySelector('.git-commit-item').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await flush();
    preview.querySelector('[data-commit-action="cherry-pick"]')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    document.querySelector('.modal-overlay .modal-btn-confirm')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitCherryPick).toHaveBeenCalledWith('/repo', 'abcdef1234567890');
  });

  it('提交详情操作按钮按宽度折叠进「更多」溢出菜单', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    const commit = {
      hash: 'abcdef1234567890', shortHash: 'abcdef1', author: 'Tester', timestamp: 1700000000, subject: 'feat: x', refs: 'HEAD -> main',
    };
    mocks.gitLog.mockResolvedValue({ success: true, commits: [commit] });
    mocks.gitShow.mockResolvedValue({
      success: true, ...commit, body: '', diff: 'diff --git a/a.js b/a.js\n', truncated: false,
    });
    mocks.gitRevert.mockResolvedValue({ success: true });

    await showGitView();
    document.getElementById('gitTabHistory').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    await flush();

    // 默认 jsdom 无法测量（clientWidth 为 0）→ 全部 8 个按钮内联，「更多」隐藏
    document.querySelector('.git-commit-item').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await flush();
    const preview = document.getElementById('workspacePreviewContent');
    const row = preview.querySelector('[data-actions-row]');
    const moreBtn = preview.querySelector('[data-actions-more]');
    const overflow = preview.querySelector('[data-actions-overflow]');
    expect(moreBtn.style.display).toBe('none');
    expect(row.querySelectorAll('.git-commit-detail-btn')).toHaveLength(8);
    expect(overflow.children).toHaveLength(0);

    // 模拟窄面板：行宽 340，每个按钮宽 80，更多按钮宽 60
    const buttons = Array.from(row.querySelectorAll('.git-commit-detail-btn'));
    try {
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true,
        get() { return this === row ? 340 : 0; },
      });
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
        configurable: true,
        get() {
          if (this === moreBtn) return 60;
          if (buttons.includes(this)) return 80;
          return 0;
        },
      });
      window.dispatchEvent(new Event('resize'));

      // 可用 = 340 - 60 - 8 = 272；可放下 3 个（80 + 88 + 88 = 256），第 4 个起收进溢出区
      expect(moreBtn.style.display).not.toBe('none');
      expect(row.querySelectorAll('.git-commit-detail-btn')).toHaveLength(3);
      expect(overflow.querySelectorAll('.git-commit-detail-btn')).toHaveLength(5);

      // 点击「更多」展开溢出菜单
      moreBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(overflow.style.display).not.toBe('none');
      expect(moreBtn.getAttribute('aria-expanded')).toBe('true');

      // 溢出区里的按钮仍可触发操作（事件委托挂在 previewContent 上，按钮移动后依然生效）
      mocks.gitCheckoutDetached.mockResolvedValue({ success: true, ref: commit.hash });
      const checkoutInOverflow = overflow.querySelector('[data-commit-action="checkout"]');
      expect(checkoutInOverflow).toBeTruthy();
      checkoutInOverflow.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await flush();
      // 操作触发了确认弹窗，说明事件委托命中了移动后的按钮；取消弹窗不影响预览区
      const overlay = document.querySelector('.modal-overlay');
      expect(overlay).toBeTruthy();
      overlay.querySelector('.modal-btn-cancel')
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await flush();
      // 点击操作后溢出菜单已自动收起
      expect(overflow.style.display).toBe('none');

      // 再次展开后，点到溢出区外自动收起
      moreBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(overflow.style.display).not.toBe('none');
      preview.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(overflow.style.display).toBe('none');
    } finally {
      delete HTMLElement.prototype.clientWidth;
      delete HTMLElement.prototype.offsetWidth;
    }
  });

  it('历史搜索按关键字请求并展示空结果', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitLog.mockResolvedValue({ success: true, commits: [] });

    await showGitView();
    document.getElementById('gitTabHistory').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    await flush();

    const search = document.getElementById('gitHistorySearch');
    expect(document.getElementById('gitHistorySearchWrap').style.display).toBe('');
    mocks.gitLog.mockClear();
    search.value = 'alice';
    search.dispatchEvent(new Event('input'));
    await new Promise((resolve) => setTimeout(resolve, 320));
    await flush();

    expect(mocks.gitLog).toHaveBeenCalledWith('/repo', 50, { query: 'alice', branch: '', author: '', since: '', until: '' });
  });

  it('合并冲突时展示横幅与按侧解决按钮', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: {
        root: '/repo',
        name: 'repo',
        branch: 'main',
        operation: 'merge',
        conflictCount: 1,
        changes: [{ path: 'a.js', kind: 'conflicted', code: '!', staged: false, unstaged: true, conflicted: true }],
        totalChanges: 1,
        truncatedChanges: false,
      },
    });
    mocks.gitResolveConflict.mockResolvedValue({ success: true, path: 'a.js', strategy: 'ours' });

    await showGitView();

    const banner = document.getElementById('gitConflictBanner');
    expect(banner.style.display).toBe('flex');
    expect(document.getElementById('gitConflictTitle').textContent).toContain('合并');
    expect(document.getElementById('gitConflictContinue').disabled).toBe(true);

    const row = document.querySelector('.git-change-item');
    expect(row.querySelector('[data-action="ours"]')).toBeTruthy();
    expect(row.querySelector('[data-action="theirs"]')).toBeTruthy();

    row.querySelector('[data-action="ours"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitResolveConflict).toHaveBeenCalledWith('/repo', 'a.js', 'ours');
  });

  it('冲突解决后可继续或中止操作', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: {
        root: '/repo',
        name: 'repo',
        branch: 'main',
        operation: 'rebase',
        conflictCount: 0,
        changes: [],
        totalChanges: 0,
        truncatedChanges: false,
      },
    });
    mocks.gitContinueOperation.mockResolvedValue({ success: true, type: 'rebase' });
    mocks.gitAbortOperation.mockResolvedValue({ success: true, type: 'rebase' });

    await showGitView();
    expect(document.getElementById('gitConflictBanner').style.display).toBe('flex');
    expect(document.getElementById('gitConflictSub').textContent).toContain('可继续');

    const continueBtn = document.getElementById('gitConflictContinue');
    expect(continueBtn.disabled).toBe(false);
    continueBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitContinueOperation).toHaveBeenCalledWith('/repo');

    document.getElementById('gitConflictAbort').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    document.querySelector('.modal-overlay .modal-btn-confirm')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitAbortOperation).toHaveBeenCalledWith('/repo');
  });

  it('更多菜单支持强制推送与推送到指定远程', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitRemote.mockResolvedValue({ success: true });
    mocks.gitRemotes.mockResolvedValue({ success: true, remotes: ['origin', 'upstream'] });

    await showGitView();

    // 强制推送
    document.getElementById('gitMoreBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('gitMorePushForce').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    document.querySelector('.modal-overlay .modal-btn-confirm')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitRemote).toHaveBeenCalledWith('/repo', 'push', { forceWithLease: true });

    // 推送到指定远程/分支
    mocks.gitRemote.mockClear();
    document.getElementById('gitMoreBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('gitMorePushTo').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    const dialog = document.querySelector('.git-push-dialog');
    expect(dialog).toBeTruthy();
    dialog.querySelector('#gitPushRemote').value = 'upstream';
    dialog.querySelector('#gitPushBranch').value = 'dev';
    dialog.querySelector('.modal-btn-confirm').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitRemote).toHaveBeenCalledWith('/repo', 'push', {
      remote: 'upstream',
      branch: 'dev',
      setUpstream: true,
    });
  });

  it('右键菜单支持忽略文件与查看文件历史', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: {
        root: '/repo',
        name: 'repo',
        branch: 'main',
        changes: [{ path: 'notes.txt', kind: 'untracked', code: 'U', staged: false, unstaged: true, conflicted: false }],
        totalChanges: 1,
        truncatedChanges: false,
      },
    });
    mocks.gitAddIgnore.mockResolvedValue({ success: true, added: true, pattern: 'notes.txt' });
    mocks.gitFileHistory.mockResolvedValue({ success: true, commits: [] });

    await showGitView();

    const row = document.querySelector('.git-change-item');
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 }));
    const menu = document.querySelector('.git-context-menu');
    expect(menu).toBeTruthy();
    expect(menu.querySelector('[data-context="ignore-ext"]')).toBeTruthy();
    menu.querySelector('[data-context="ignore-file"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitAddIgnore).toHaveBeenCalledWith('/repo', 'notes.txt');

    // 状态刷新后行节点会重建，需要重新查询
    const freshRow = document.querySelector('.git-change-item');
    freshRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 }));
    document.querySelector('.git-context-menu [data-context="history"]')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitFileHistory).toHaveBeenCalledWith('/repo', 'notes.txt');
    expect(document.querySelector('.git-file-history-dialog')).toBeTruthy();
  });

  it('文件历史与 Blame 弹窗支持全屏切换与 Esc 关闭', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: {
        root: '/repo',
        name: 'repo',
        branch: 'main',
        changes: [{ path: 'notes.txt', kind: 'modified', code: 'M', staged: false, unstaged: true, conflicted: false }],
        totalChanges: 1,
        truncatedChanges: false,
      },
    });
    mocks.gitFileHistory.mockResolvedValue({
      success: true,
      commits: [{ hash: 'abc1234567890', shortHash: 'abc1234', subject: 'init', author: 'Tester', timestamp: 1700000000 }],
    });
    mocks.gitBlame.mockResolvedValue({
      success: true,
      lines: [{ line: 1, hash: 'abc1234', author: 'Tester', timestamp: 1700000000, content: 'hello' }],
      truncated: false,
    });

    await showGitView();

    // 打开文件历史弹窗
    document.querySelector('.git-change-item')
      .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 }));
    document.querySelector('.git-context-menu [data-context="history"]')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    let dialog = document.querySelector('.git-file-history-dialog');
    expect(dialog).toBeTruthy();
    let fsBtn = dialog.querySelector('.git-dialog-fullscreen-btn');
    expect(fsBtn).toBeTruthy();
    expect(dialog.classList.contains('fullscreen')).toBe(false);
    const labelBefore = fsBtn.getAttribute('aria-label');
    expect(labelBefore).toBeTruthy();

    // 点击切换到全屏：class 翻转、aria-label 切换、按钮内含一个 svg
    fsBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(dialog.classList.contains('fullscreen')).toBe(true);
    expect(fsBtn.getAttribute('aria-label')).not.toBe(labelBefore);
    expect(fsBtn.getAttribute('aria-label')).toBeTruthy();
    expect(fsBtn.querySelector('svg')).toBeTruthy();

    // 再次点击退出全屏
    fsBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(dialog.classList.contains('fullscreen')).toBe(false);

    // Esc 关闭弹窗
    const overlay = dialog.closest('.modal-overlay');
    overlay.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('.git-file-history-dialog')).toBeNull();

    // 打开 Blame 弹窗，同样支持全屏
    document.querySelector('.git-change-item')
      .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 }));
    document.querySelector('.git-context-menu [data-context="blame"]')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    dialog = document.querySelector('.git-blame-dialog');
    expect(dialog).toBeTruthy();
    fsBtn = dialog.querySelector('.git-dialog-fullscreen-btn');
    expect(fsBtn).toBeTruthy();
    fsBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(dialog.classList.contains('fullscreen')).toBe(true);
  });

  it('历史筛选支持按分支与日期查询', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitBranches.mockResolvedValue({
      success: true,
      current: 'main',
      detached: false,
      branches: [{ name: 'main', upstream: '' }, { name: 'dev', upstream: '' }],
      remotes: [],
    });
    mocks.gitLog.mockResolvedValue({ success: true, commits: [] });

    await showGitView();
    document.getElementById('gitTabHistory').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    await flush();

    const branchSelect = document.getElementById('gitHistoryBranch');
    expect(branchSelect.querySelector('option[value="dev"]')).toBeTruthy();
    branchSelect.value = 'dev';
    branchSelect.dispatchEvent(new Event('change'));
    await flush();
    expect(mocks.gitLog).toHaveBeenCalledWith('/repo', 50, {
      query: '', branch: 'dev', author: '', since: '', until: '',
    });

    document.getElementById('gitHistorySince').value = '2024-01-01';
    document.getElementById('gitHistorySince').dispatchEvent(new Event('change'));
    await flush();
    expect(mocks.gitLog).toHaveBeenCalledWith('/repo', 50, {
      query: '', branch: 'dev', author: '', since: '2024-01-01', until: '',
    });
  });

  it('历史搜索高亮命中关键字并展示签名状态', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitBranches.mockResolvedValue({ success: true, current: 'main', branches: [], remotes: [] });
    mocks.gitLogAuthors.mockResolvedValue({ success: true, authors: [] });
    mocks.gitLog.mockResolvedValue({
      success: true,
      graph: false,
      commits: [{
        hash: 'aaa111bbb', shortHash: 'aaa111b', author: 'Alice', timestamp: 1700000000,
        subject: 'feat: hello world', refs: '', parents: [], signature: 'G',
      }],
    });

    await showGitView();
    document.getElementById('gitTabHistory').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    await flush();

    const input = document.getElementById('gitHistorySearch');
    input.value = 'hello';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();

    const hit = document.querySelector('.git-search-hit');
    expect(hit).toBeTruthy();
    expect(hit.textContent).toBe('hello');
    expect(document.querySelector('.git-sign-badge.good')).toBeTruthy();
  });

  it('历史筛选可一键清空', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitBranches.mockResolvedValue({
      success: true,
      current: 'main',
      branches: [{ name: 'main', upstream: '' }, { name: 'dev', upstream: '' }],
      remotes: [],
    });
    mocks.gitLog.mockResolvedValue({ success: true, commits: [] });

    await showGitView();
    document.getElementById('gitTabHistory').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    await flush();

    const branchSelect = document.getElementById('gitHistoryBranch');
    branchSelect.value = 'dev';
    branchSelect.dispatchEvent(new Event('change'));
    await flush();

    const clearBtn = document.getElementById('gitHistoryClear');
    expect(clearBtn.style.display).not.toBe('none');

    clearBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    expect(mocks.gitLog).toHaveBeenLastCalledWith('/repo', 50);
    expect(clearBtn.style.display).toBe('none');
    expect(branchSelect.value).toBe('');
  });

  it('历史筛选支持按作者查询', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitBranches.mockResolvedValue({ success: true, current: 'main', branches: [], remotes: [] });
    mocks.gitLogAuthors.mockResolvedValue({ success: true, authors: ['Alice', 'Bob'] });
    mocks.gitLog.mockResolvedValue({ success: true, commits: [] });

    await showGitView();
    document.getElementById('gitTabHistory').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    await flush();

    const select = document.getElementById('gitHistoryAuthor');
    expect(select.querySelector('option[value="Bob"]')).toBeTruthy();
    mocks.gitLog.mockClear();
    select.value = 'Bob';
    select.dispatchEvent(new Event('change'));
    await flush();

    expect(mocks.gitLog).toHaveBeenCalledWith('/repo', 50, {
      query: '', branch: '', author: 'Bob', since: '', until: '',
    });
  });

  it('历史搜索条件默认折叠，点击按钮可展开与收起', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitBranches.mockResolvedValue({
      success: true,
      current: 'main',
      detached: false,
      branches: [{ name: 'main', upstream: '' }, { name: 'dev', upstream: '' }],
      remotes: [],
    });
    mocks.gitLog.mockResolvedValue({ success: true, commits: [] });

    await showGitView();
    document.getElementById('gitTabHistory').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    await flush();

    // 默认：检索框可见，其余 4 个条件折叠隐藏
    const filters = document.getElementById('gitHistoryFilters');
    const toggle = document.getElementById('gitHistoryFilterToggle');
    expect(filters.style.display).toBe('none');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.querySelector('.git-history-filter-toggle-label').textContent).toBe('展开更多');
    expect(toggle.title).toBe('展开更多搜索条件');

    // 点击展开
    toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(filters.style.display).not.toBe('none');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.querySelector('.git-history-filter-toggle-label').textContent).toBe('收起');
    expect(toggle.title).toBe('收起搜索条件');

    // 再次点击收起
    toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(filters.style.display).toBe('none');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('历史折叠状态下用角标提示已生效的筛选条件个数', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitBranches.mockResolvedValue({
      success: true,
      current: 'main',
      detached: false,
      branches: [{ name: 'main', upstream: '' }, { name: 'dev', upstream: '' }],
      remotes: [],
    });
    mocks.gitLog.mockResolvedValue({ success: true, commits: [] });

    await showGitView();
    document.getElementById('gitTabHistory').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    await flush();

    const badge = document.getElementById('gitHistoryFilterBadge');
    expect(badge.style.display).toBe('none');

    // 设置分支筛选（折叠区条件）→ 角标显示 1
    const branchSelect = document.getElementById('gitHistoryBranch');
    branchSelect.value = 'dev';
    branchSelect.dispatchEvent(new Event('change'));
    await flush();
    expect(badge.style.display).not.toBe('none');
    expect(badge.textContent).toBe('1');

    // 再加起始日期 → 角标显示 2
    document.getElementById('gitHistorySince').value = '2024-01-01';
    document.getElementById('gitHistorySince').dispatchEvent(new Event('change'));
    await flush();
    expect(badge.textContent).toBe('2');

    // 顶部检索框输入不计入角标
    const input = document.getElementById('gitHistorySearch');
    input.value = 'hello';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();
    expect(badge.textContent).toBe('2');

    // 一键清空 → 角标消失
    document.getElementById('gitHistoryClear').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(badge.style.display).toBe('none');
  });

  it('历史提交按父子关系渲染拓扑图', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitBranches.mockResolvedValue({ success: true, current: 'main', branches: [], remotes: [] });
    mocks.gitLogAuthors.mockResolvedValue({ success: true, authors: [] });
    const commit = (hash, subject, parents, refs = '') => ({
      hash, shortHash: hash.slice(0, 7), author: 'Alice', timestamp: 1700000000, subject, parents, refs,
    });
    mocks.gitLog.mockResolvedValue({
      success: true,
      graph: true,
      commits: [
        commit('aaaaaaa111', 'tip', ['bbbbbbb111'], 'HEAD -> main'),
        commit('bbbbbbb111', 'merge', ['ccccccc111', 'ddddddd111']),
        commit('ccccccc111', 'main line', ['eeeeeee111']),
        commit('ddddddd111', 'side line', ['eeeeeee111']),
        commit('eeeeeee111', 'base', []),
      ],
    });

    await showGitView();
    document.getElementById('gitTabHistory').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    await flush();

    const graphs = Array.from(document.querySelectorAll('.git-commit-graph'));
    expect(graphs).toHaveLength(5);
    // 合并提交产生分叉泳道，宽度固定为两条泳道
    expect(graphs[0].getAttribute('width')).toBe('28');
    expect(graphs[1].querySelectorAll('path').length).toBeGreaterThanOrEqual(3);
    // HEAD 使用空心节点
    expect(document.querySelectorAll('.git-commit-graph circle.head')).toHaveLength(1);
    expect(document.querySelectorAll('.git-commit-graph circle').length).toBe(5);
  });

  it('历史支持加载更多', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitBranches.mockResolvedValue({ success: true, current: 'main', branches: [], remotes: [] });
    mocks.gitLogAuthors.mockResolvedValue({ success: true, authors: [] });
    const first = {
      hash: 'aaa111bbb', shortHash: 'aaa111b', author: 'Alice', timestamp: 1700000000,
      subject: 'one', refs: '', graph: '*', graphAbove: [],
    };
    mocks.gitLog.mockResolvedValueOnce({ success: true, graph: true, hasMore: true, commits: [first] });
    mocks.gitLog.mockResolvedValueOnce({ success: true, graph: true, hasMore: false, commits: [first] });

    await showGitView();
    document.getElementById('gitTabHistory').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    await flush();

    const more = document.querySelector('[data-history-more]');
    expect(more).toBeTruthy();
    more.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    expect(mocks.gitLog).toHaveBeenLastCalledWith('/repo', 100);
    expect(document.querySelector('[data-history-more]')).toBeFalsy();
  });

  it('变更列表可切换为目录树并折叠目录', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: {
        root: '/repo',
        name: 'repo',
        branch: 'main',
        changes: [
          { path: 'a.js', kind: 'tracked', code: 'M', staged: false, unstaged: true },
          { path: 'src/b.js', kind: 'tracked', code: 'M', staged: false, unstaged: true },
          { path: 'src/c.js', kind: 'tracked', code: 'M', staged: false, unstaged: true },
        ],
        totalChanges: 3,
        truncatedChanges: false,
      },
    });

    await showGitView();
    const toggle = document.querySelector('[data-changes-view="tree"]');
    expect(toggle).toBeTruthy();
    toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    const dir = document.querySelector('.git-tree-dir');
    expect(dir).toBeTruthy();
    expect(dir.querySelector('.git-tree-name').textContent).toBe('src');
    expect(document.querySelectorAll('.git-change-item')).toHaveLength(3);
    expect(document.querySelector('[data-path="src/b.js"]')).toBeTruthy();

    dir.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(document.querySelectorAll('.git-change-item')).toHaveLength(1);
    expect(document.querySelector('[data-path="a.js"]')).toBeTruthy();
  });

  it('提交详情支持检出、重置、创建分支与比较', async () => {
    const commit = {
      hash: 'abcdef1234567890', shortHash: 'abcdef1', author: 'Tester', timestamp: 1700000000, subject: 'feat: x',
    };
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitLog.mockResolvedValue({ success: true, commits: [commit] });
    mocks.gitShow.mockResolvedValue({
      success: true, ...commit, body: '', diff: 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-a\n+b\n',
    });
    mocks.gitCheckoutDetached.mockResolvedValue({ success: true, ref: commit.hash });
    mocks.gitReset.mockResolvedValue({ success: true });
    mocks.gitCreateBranchAt.mockResolvedValue({ success: true, branch: 'feature-x' });
    mocks.gitCompare.mockResolvedValue({ success: true, diff: 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-x\n+y\n' });

    const openDetail = async () => {
      document.getElementById('gitTabHistory').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await flush();
      document.querySelector('.git-commit-item').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await flush();
    };

    await showGitView();
    await openDetail();

    const preview = document.getElementById('workspacePreviewContent');
    preview.querySelector('[data-commit-action="checkout"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    document.querySelector('.modal-overlay .modal-btn-confirm')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitCheckoutDetached).toHaveBeenCalledWith('/repo', commit.hash);

    await openDetail();
    preview.querySelector('[data-commit-action="reset"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(document.querySelector('.git-reset-dialog')).toBeTruthy();
    document.querySelector('[data-reset-mode="soft"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitReset).toHaveBeenCalledWith('/repo', 'soft', commit.hash);

    await openDetail();
    preview.querySelector('[data-commit-action="branch-at"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    const input = document.querySelector('.modal-overlay .modal-input');
    input.value = 'feature-x';
    document.querySelector('.modal-overlay .modal-btn-confirm')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitCreateBranchAt).toHaveBeenCalledWith('/repo', 'feature-x', commit.hash);

    await openDetail();
    preview.querySelector('[data-commit-action="compare"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitCompare).toHaveBeenCalledWith('/repo', commit.hash, 'HEAD');
    expect(preview.querySelectorAll('.git-diff-line.add').length).toBe(1);
  });

  it('更多菜单支持合并最近提交', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitSquash.mockResolvedValue({ success: true, count: 3 });

    await showGitView();
    document.getElementById('gitMoreBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('gitMoreSquash').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    const dialog = document.querySelector('.git-squash-dialog');
    expect(dialog).toBeTruthy();
    dialog.querySelector('#gitSquashCount').value = '3';
    dialog.querySelector('#gitSquashMessage').value = 'squashed message';
    dialog.querySelector('.modal-btn-confirm').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitSquash).toHaveBeenCalledWith('/repo', 3, 'squashed message');
  });

  it('远程管理支持新增与删除远程', async () => {
    mocks.gitStatus.mockResolvedValue({
      success: true,
      gitAvailable: true,
      repos: [{ root: '/repo', name: 'repo', mode: 'root' }],
      repo: { root: '/repo', name: 'repo', branch: 'main', changes: [] },
    });
    mocks.gitRemotes.mockResolvedValue({ success: true, remotes: ['origin'] });
    mocks.gitRemoteAdd.mockResolvedValue({ success: true, name: 'upstream' });
    mocks.gitRemoteRemove.mockResolvedValue({ success: true, name: 'origin' });

    await showGitView();
    document.getElementById('gitMoreBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('gitMoreRemotes').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    const dialog = document.querySelector('.git-remote-dialog');
    expect(dialog).toBeTruthy();
    expect(dialog.querySelector('[data-remote-action="remove"]')).toBeTruthy();

    dialog.querySelector('#gitRemoteName').value = 'upstream';
    dialog.querySelector('#gitRemoteUrl').value = 'git@github.com:o/r.git';
    dialog.querySelector('#gitRemoteAddBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitRemoteAdd).toHaveBeenCalledWith('/repo', 'upstream', 'git@github.com:o/r.git');

    dialog.querySelector('[data-remote-action="remove"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    document.querySelector('.modal-overlay .modal-btn-confirm')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(mocks.gitRemoteRemove).toHaveBeenCalledWith('/repo', 'origin');
  });
});
