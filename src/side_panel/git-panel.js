// git-panel.js - 工作目录的 Git 源代码管理视图
//
// 只负责「展示与操作」：仓库发现、路径校验、git 命令全部在 Agent 端完成。
// 视图复用工作目录面板的容器与预览浮层，进入/退出由 workspace-panel.js 切换 class 控制。
import { t, registerTranslations } from '../shared/i18n.js';
import { showToast, escapeHtml } from './utils.js';
import { formatFileSize } from './workspace-manager.js';
import {
  gitStatus,
  gitDiff,
  gitStage,
  gitUnstage,
  gitDiscard,
  gitCommit,
} from './workspace-manager.js';

registerTranslations('zh', {
  gitView: {
    tab: 'Git',
    refresh: '刷新 Git 状态',
    stageAll: '暂存全部',
    unstageAll: '取消全部暂存',
    staged: '已暂存',
    changes: '更改',
    branch: '当前分支',
    detached: '分离 HEAD',
    scopeNote: '仅显示 {scope} 内的变更；提交作用于整个仓库',
    noChanges: '没有变更',
    noRepo: '当前工作目录不在 Git 仓库内，子目录中也未发现仓库',
    gitMissing: '未检测到 Git，请先安装并确保已加入 PATH',
    loadFailed: '读取 Git 状态失败',
    loadFailedDetail: '读取 Git 状态失败: {message}',
    untracked: '未跟踪',
    commitPlaceholder: '提交信息（Ctrl/Cmd + Enter 提交）',
    commit: '提交',
    commitSuccess: '提交成功',
    noStaged: '请先暂存要提交的变更',
    stage: '暂存',
    unstage: '取消暂存',
    discard: '撤销更改',
    discardTitle: '撤销更改',
    discardMessage: '将丢弃 {count} 个文件的未暂存改动，且无法恢复。',
    discardConfirm: '撤销',
    cancel: '取消',
    diffEmpty: '没有可显示的差异',
    diffTruncated: '差异过大，仅显示前 {lines} 行',
    binaryDiff: '二进制文件，无法显示文本差异',
    untrackedTooLarge: '文件过大，无法预览（{size}）',
    loading: '正在读取 Git 状态…',
    renamedFrom: '原路径: {path}',
    operationFailed: '操作失败: {message}',
    loadingDiff: '正在读取差异…',
  },
});

registerTranslations('en', {
  gitView: {
    tab: 'Git',
    refresh: 'Refresh Git status',
    stageAll: 'Stage all',
    unstageAll: 'Unstage all',
    staged: 'Staged',
    changes: 'Changes',
    branch: 'Branch',
    detached: 'Detached HEAD',
    scopeNote: 'Showing changes under {scope}; commit applies to the whole repository',
    noChanges: 'No changes',
    noRepo: 'The working directory is not a Git repository and no nested repository was found',
    gitMissing: 'Git was not detected. Install Git and make sure it is on PATH',
    loadFailed: 'Failed to read Git status',
    loadFailedDetail: 'Failed to read Git status: {message}',
    untracked: 'Untracked',
    commitPlaceholder: 'Commit message (Ctrl/Cmd + Enter to commit)',
    commit: 'Commit',
    commitSuccess: 'Committed',
    noStaged: 'Stage changes before committing',
    stage: 'Stage',
    unstage: 'Unstage',
    discard: 'Discard changes',
    discardTitle: 'Discard changes',
    discardMessage: 'Discard unstaged changes in {count} file(s)? This cannot be undone.',
    discardConfirm: 'Discard',
    cancel: 'Cancel',
    diffEmpty: 'No diff to display',
    diffTruncated: 'Diff is large; showing first {lines} lines',
    binaryDiff: 'Binary file — text diff is not available',
    untrackedTooLarge: 'File is too large to preview ({size})',
    loading: 'Reading Git status…',
    renamedFrom: 'Original path: {path}',
    operationFailed: 'Operation failed: {message}',
    loadingDiff: 'Reading diff…',
  },
});

const MAX_DIFF_LINES = 4000;

const state = {
  initialized: false,
  loading: false,
  busy: false,
  repoRoot: '',
  repos: [],
  repo: null,
  changes: [],
  gitAvailable: true,
};

function $(id) {
  return document.getElementById(id);
}

function isGitMode() {
  const panel = $('workspacePanel');
  return !!panel && panel.classList.contains('git-mode');
}

function displayPath(repoRelativePath) {
  const repo = state.repo;
  if (!repo || !repo.scopeLimited || !repo.scope) return repoRelativePath;
  const prefix = `${repo.scope}/`;
  return repoRelativePath.startsWith(prefix)
    ? repoRelativePath.slice(prefix.length)
    : repoRelativePath;
}

function changeGroups() {
  const staged = [];
  const unstaged = [];
  for (const change of state.changes) {
    if (change.staged) staged.push(change);
    if (change.unstaged) unstaged.push(change);
  }
  return { staged, unstaged };
}

function statusClass(code) {
  if (code === 'U') return 'untracked';
  if (code === 'A') return 'added';
  if (code === 'D') return 'deleted';
  if (code === 'R' || code === 'C') return 'renamed';
  if (code === '!') return 'conflict';
  return 'modified';
}

function setBusy(busy) {
  state.busy = busy;
  const refreshBtn = $('gitRefreshBtn');
  const stageAllBtn = $('gitStageAllBtn');
  const commitBtn = $('gitCommitBtn');
  if (refreshBtn) refreshBtn.disabled = busy;
  if (stageAllBtn) stageAllBtn.disabled = busy;
  if (commitBtn) commitBtn.disabled = busy || !canCommit();
}

function canCommit() {
  const message = ($('gitCommitMessage')?.value || '').trim();
  const { staged } = changeGroups();
  return !!state.repo && staged.length > 0 && !!message;
}

/**
 * 渲染一条变更
 */
function renderChangeRow(change, group) {
  const label = displayPath(change.path);
  const title = change.oldPath
    ? `${label}\n${t('gitView.renamedFrom', { path: change.oldPath })}`
    : label;
  const rowClass = group === 'staged' ? 'staged' : 'unstaged';
  const action = group === 'staged'
    ? `<button class="git-change-action" data-action="unstage" title="${t('gitView.unstage')}">−</button>`
    : `<button class="git-change-action" data-action="stage" title="${t('gitView.stage')}">+</button>`;

  const discard = (group === 'unstaged' && change.kind === 'tracked')
    ? `<button class="git-change-action" data-action="discard" title="${t('gitView.discard')}">↺</button>`
    : '';

  return `
    <div class="git-change-item ${rowClass}" data-path="${escapeHtml(change.path)}" data-group="${group}" title="${escapeHtml(title)}">
      <span class="git-status-badge ${statusClass(change.code)}">${escapeHtml(change.code)}</span>
      <span class="git-change-name">${escapeHtml(label)}</span>
      <span class="git-change-actions">
        ${action}
        ${discard}
      </span>
    </div>`;
}

function renderGroup(group, title, changes) {
  if (changes.length === 0) return '';
  const allAction = group === 'staged'
    ? `<button class="git-group-btn" data-action="unstage-all" title="${t('gitView.unstageAll')}">−</button>`
    : `<button class="git-group-btn" data-action="stage-all" title="${t('gitView.stageAll')}">+</button>`;
  return `
    <section class="git-group" data-group="${group}">
      <div class="git-group-header">
        <span class="git-group-title">${escapeHtml(title)}</span>
        <span class="git-group-count">${changes.length}</span>
        <span class="git-group-actions">${allAction}</span>
      </div>
      ${changes.map(change => renderChangeRow(change, group)).join('')}
    </section>`;
}

/**
 * 渲染空状态/错误
 */
function renderEmpty(message) {
  const content = $('workspacePanelContent');
  if (!content) return;
  content.innerHTML = `<div class="workspace-panel-empty git-empty">${escapeHtml(message)}</div>`;
}

function updateToolbar() {
  const repoSelect = $('gitRepoSelect');
  if (!repoSelect) return;

  if (state.repos.length > 1) {
    repoSelect.style.display = '';
    repoSelect.innerHTML = state.repos.map((repo) => {
      const selected = state.repo && repo.root === state.repo.root ? ' selected' : '';
      return `<option value="${escapeHtml(repo.root)}"${selected}>${escapeHtml(repo.name)}</option>`;
    }).join('');
  } else {
    repoSelect.style.display = 'none';
    repoSelect.innerHTML = '';
  }

  const branchEl = $('gitBranch');
  if (branchEl) {
    const repo = state.repo;
    if (!repo) {
      branchEl.textContent = '';
      branchEl.removeAttribute('title');
    } else {
      const parts = [];
      if (repo.branch) parts.push(repo.detached ? t('gitView.detached') : repo.branch);
      if (repo.ahead) parts.push(`↑${repo.ahead}`);
      if (repo.behind) parts.push(`↓${repo.behind}`);
      branchEl.textContent = parts.join(' ');
      branchEl.title = repo.root;
    }
  }

  const scopeNote = $('gitScopeNote');
  if (scopeNote) {
    if (state.repo && state.repo.scopeLimited) {
      scopeNote.textContent = t('gitView.scopeNote', { scope: state.repo.scope });
      scopeNote.style.display = '';
    } else {
      scopeNote.textContent = '';
      scopeNote.style.display = 'none';
    }
  }

  const commitBox = $('workspaceGitCommit');
  if (commitBox) commitBox.style.display = state.repo ? '' : 'none';

  const { unstaged } = changeGroups();
  const stageAllBtn = $('gitStageAllBtn');
  if (stageAllBtn) stageAllBtn.disabled = state.busy || unstaged.length === 0;
  const commitBtn = $('gitCommitBtn');
  if (commitBtn) commitBtn.disabled = state.busy || !canCommit();
}

/**
 * 全量刷新状态
 */
export async function loadGitStatus(options = {}) {
  if (state.loading) return;
  state.loading = true;
  const content = $('workspacePanelContent');
  if (content && !options.silent) {
    content.innerHTML = `<div class="workspace-panel-loading">${t('gitView.loading')}</div>`;
  }

  try {
    const result = await gitStatus(state.repoRoot || undefined);
    if (!result || result.success === false) {
      // 未安装 git / 未配对等：统一走空态，避免面板里出现一长串原始错误
      state.repo = null;
      state.repos = [];
      state.changes = [];
      updateToolbar();
      renderEmpty((result && result.error) || t('gitView.loadFailed'));
      return;
    }

    state.gitAvailable = result.gitAvailable !== false;
    state.repos = Array.isArray(result.repos) ? result.repos : [];
    state.repo = result.repo || null;
    state.changes = state.repo && Array.isArray(state.repo.changes) ? state.repo.changes : [];
    if (state.repo) state.repoRoot = state.repo.root;

    updateToolbar();

    if (!state.gitAvailable) {
      renderEmpty(t('gitView.gitMissing'));
      return;
    }
    if (!state.repo) {
      renderEmpty(t('gitView.noRepo'));
      return;
    }

    const { staged, unstaged } = changeGroups();
    if (staged.length === 0 && unstaged.length === 0) {
      renderEmpty(t('gitView.noChanges'));
      return;
    }

    if (content) {
      content.innerHTML = `
        <div class="git-changes">
          ${renderGroup('staged', t('gitView.staged'), staged)}
          ${renderGroup('unstaged', t('gitView.changes'), unstaged)}
        </div>`;
    }
  } finally {
    state.loading = false;
  }
}

/**
 * 打开差异预览（复用工作目录面板的预览浮层）
 */
async function openDiff(change, group) {
  const overlay = $('workspacePreviewArea');
  const content = $('workspacePreviewContent');
  if (!overlay || !content || !state.repo) return;

  const staged = group === 'staged';
  const fileName = displayPath(change.path);
  overlay.style.display = 'flex';
  content.classList.remove('markdown-rendered', 'xlsx-mode');
  content.innerHTML = `<div class="workspace-panel-loading">${t('gitView.loadingDiff')}</div>`;
  $('workspacePreviewFilename').textContent = fileName;
  $('workspacePreviewLineCount').textContent = staged ? t('gitView.staged') : t('gitView.changes');
  overlay.dataset.gitDiff = 'true';
  overlay.dataset.previewPath = `${state.repo.root}/${change.path}`;
  overlay.dataset.previewName = fileName;

  // 隐藏文件预览专属按钮，只保留关闭
  [
    'workspacePreviewCopyBtn',
    'workspacePreviewDownloadBtn',
    'workspacePreviewOpenBrowserBtn',
    'workspacePreviewFullscreenBtn',
    'workspacePreviewMdToggleBtn',
    'workspacePreviewEditBtn',
    'workspacePreviewSaveBtn',
    'workspacePreviewCancelBtn',
  ].forEach((id) => {
    const el = $(id);
    if (el) el.style.display = 'none';
  });
  const exportMenu = $('workspacePreviewExportMenu');
  if (exportMenu) exportMenu.style.display = 'none';

  const result = await gitDiff(state.repo.root, change.path, staged);
  if (!result || !result.success) {
    content.innerHTML = `<div class="workspace-panel-error">${escapeHtml((result && result.error) || t('gitView.loadFailed'))}</div>`;
    return;
  }

  if (result.untracked) {
    if (result.tooLarge) {
      content.innerHTML = `<div class="workspace-panel-error">${escapeHtml(t('gitView.untrackedTooLarge', { size: formatFileSize(result.size) }))}</div>`;
      return;
    }
    content.innerHTML = renderDiffHtml(result.content || '', { untracked: true });
    return;
  }

  if (result.binary) {
    content.innerHTML = `<div class="workspace-panel-empty">${escapeHtml(t('gitView.binaryDiff'))}</div>`;
    return;
  }

  if (!result.diff) {
    content.innerHTML = `<div class="workspace-panel-empty">${escapeHtml(t('gitView.diffEmpty'))}</div>`;
    return;
  }

  content.innerHTML = renderDiffHtml(result.diff, { truncated: !!result.truncated });
}

/**
 * 把 diff 文本渲染成带行级配色的列表
 */
function renderDiffHtml(text, options = {}) {
  const lines = String(text || '').split('\n');
  const total = lines.length;
  const shown = lines.slice(0, MAX_DIFF_LINES);
  let html = '<pre class="git-diff-pre">';
  for (const line of shown) {
    let cls = '';
    if (options.untracked) {
      cls = 'add';
    } else if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ')
      || line.startsWith('index ') || line.startsWith('new file') || line.startsWith('deleted file')
      || line.startsWith('similarity') || line.startsWith('rename')) {
      cls = 'meta';
    } else if (line.startsWith('@@')) {
      cls = 'hunk';
    } else if (line.startsWith('+')) {
      cls = 'add';
    } else if (line.startsWith('-')) {
      cls = 'del';
    }
    html += `<span class="git-diff-line ${cls}">${line === '' ? ' ' : escapeHtml(line)}</span>`;
  }
  html += '</pre>';

  const truncated = options.truncated || total > MAX_DIFF_LINES;
  if (truncated) {
    html += `<div class="git-diff-note">${escapeHtml(t('gitView.diffTruncated', { lines: MAX_DIFF_LINES }))}</div>`;
  }
  return html;
}

/**
 * 自定义确认弹窗（不使用浏览器原生 confirm）
 */
function confirmDiscard(count, onConfirm) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container" style="max-width:360px;width:90%;box-sizing:border-box;">
      <div class="modal-title">${escapeHtml(t('gitView.discardTitle'))}</div>
      <div style="font-size:13px;color:var(--text-secondary);line-height:1.6;margin:8px 0 16px;">
        ${escapeHtml(t('gitView.discardMessage', { count }))}
      </div>
      <div class="modal-actions" style="display:flex;justify-content:flex-end;gap:8px;">
        <button class="modal-btn-cancel" style="padding:6px 16px;border:1px solid var(--border-default);border-radius:6px;background:var(--bg-surface);cursor:pointer;">${escapeHtml(t('gitView.cancel'))}</button>
        <button class="modal-btn-confirm" style="padding:6px 16px;border:none;border-radius:6px;background:var(--danger-500, #e8463a);color:#fff;cursor:pointer;">${escapeHtml(t('gitView.discardConfirm'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const confirmBtn = overlay.querySelector('.modal-btn-confirm');
  const cancelBtn = overlay.querySelector('.modal-btn-cancel');
  let settled = false;
  const close = () => {
    if (settled) return;
    settled = true;
    overlay.remove();
    document.removeEventListener('keydown', onKeydown, true);
  };
  const onKeydown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      close();
      onConfirm();
    }
  };
  cancelBtn.addEventListener('click', close);
  confirmBtn.addEventListener('click', () => {
    close();
    onConfirm();
  });
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  document.addEventListener('keydown', onKeydown, true);
  confirmBtn.focus();
}

async function runStage(paths) {
  if (!state.repo || state.busy || paths.length === 0) return;
  setBusy(true);
  try {
    const result = await gitStage(state.repo.root, paths);
    if (!result.success) {
      showToast(result.error || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    await loadGitStatus({ silent: true });
  } finally {
    setBusy(false);
  }
}

async function runUnstage(paths) {
  if (!state.repo || state.busy || paths.length === 0) return;
  setBusy(true);
  try {
    const result = await gitUnstage(state.repo.root, paths);
    if (!result.success) {
      showToast(result.error || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    await loadGitStatus({ silent: true });
  } finally {
    setBusy(false);
  }
}

async function runDiscard(paths) {
  if (!state.repo || state.busy || paths.length === 0) return;
  setBusy(true);
  try {
    const result = await gitDiscard(state.repo.root, paths);
    if (!result.success) {
      showToast(result.error || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    await loadGitStatus({ silent: true });
  } finally {
    setBusy(false);
  }
}

async function runCommit() {
  if (!state.repo || state.busy) return;
  const input = $('gitCommitMessage');
  const message = (input?.value || '').trim();
  if (!message) {
    showToast(t('gitView.noStaged'), 'error');
    return;
  }
  setBusy(true);
  try {
    const result = await gitCommit(state.repo.root, message);
    if (!result.success) {
      showToast(result.error || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    if (input) input.value = '';
    showToast(t('gitView.commitSuccess'), 'success');
    await loadGitStatus({ silent: true });
  } finally {
    setBusy(false);
  }
}

function findChange(path, group) {
  const { staged, unstaged } = changeGroups();
  const list = group === 'staged' ? staged : unstaged;
  return list.find(change => change.path === path) || null;
}

function handleListClick(event) {
  const actionBtn = event.target.closest('.git-change-action, .git-group-btn');
  if (actionBtn) {
    event.stopPropagation();
    const action = actionBtn.dataset.action;
    const item = actionBtn.closest('.git-change-item');
    const group = actionBtn.closest('.git-group');
    const groupName = group ? group.dataset.group : '';

    if (action === 'stage-all') {
      const { unstaged } = changeGroups();
      runStage(unstaged.map(change => change.path));
      return;
    }
    if (action === 'unstage-all') {
      const { staged } = changeGroups();
      runUnstage(staged.map(change => change.path));
      return;
    }
    if (!item) return;

    const path = item.dataset.path;
    if (action === 'stage') runStage([path]);
    else if (action === 'unstage') runUnstage([path]);
    else if (action === 'discard') {
      const change = findChange(path, groupName || item.dataset.group);
      if (!change) return;
      confirmDiscard(1, () => runDiscard([path]));
    }
    return;
  }

  const item = event.target.closest('.git-change-item');
  if (!item) return;
  const change = findChange(item.dataset.path, item.dataset.group);
  if (change) openDiff(change, item.dataset.group);
}

function init() {
  if (state.initialized) return;
  state.initialized = true;

  const content = $('workspacePanelContent');
  if (content) content.addEventListener('click', handleListClick);

  const refreshBtn = $('gitRefreshBtn');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      loadGitStatus();
    });
  }

  const stageAllBtn = $('gitStageAllBtn');
  if (stageAllBtn) {
    stageAllBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      const { unstaged } = changeGroups();
      runStage(unstaged.map(change => change.path));
    });
  }

  const repoSelect = $('gitRepoSelect');
  if (repoSelect) {
    repoSelect.addEventListener('change', () => {
      state.repoRoot = repoSelect.value;
      loadGitStatus();
    });
  }

  const commitBtn = $('gitCommitBtn');
  if (commitBtn) commitBtn.addEventListener('click', () => runCommit());

  const messageInput = $('gitCommitMessage');
  if (messageInput) {
    messageInput.addEventListener('input', () => updateToolbar());
    messageInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        runCommit();
      }
    });
  }
}

/**
 * 进入 Git 视图
 */
export async function showGitView() {
  init();
  const content = $('workspacePanelContent');
  if (content) content.scrollTop = 0;
  await loadGitStatus();
}

/**
 * 离开 Git 视图：收起 diff 预览，避免切回文件列表时残留覆盖层
 */
export function hideGitView() {
  const overlay = $('workspacePreviewArea');
  if (overlay && overlay.dataset.gitDiff === 'true') {
    overlay.style.display = 'none';
    delete overlay.dataset.gitDiff;
    delete overlay.dataset.previewPath;
    delete overlay.dataset.previewName;
    const content = $('workspacePreviewContent');
    if (content) content.innerHTML = '';
  }
}

/**
 * 工作目录/会话切换后复位缓存
 * 显示层由调用方负责重新进入视图（showGitView / openPanel），这里只清状态，
 * 避免同一次切换里连发两次状态请求。
 */
export function resetGitView() {
  state.repoRoot = '';
  state.repos = [];
  state.repo = null;
  state.changes = [];
  const messageInput = $('gitCommitMessage');
  if (messageInput) messageInput.value = '';
}

/**
 * 外部刷新入口（代理重连、目录变更）
 */
export function refreshGitView() {
  if (isGitMode()) loadGitStatus({ silent: true });
}
