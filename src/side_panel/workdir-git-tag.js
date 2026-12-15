// workdir-git-tag.js - 输入区信息带里的「分支 chip」：显示当前仓库/分支，并支持就地切换
//
// 设计要点：
// - 只做展示与切换，不参与 Git 面板的仓库视图状态；仓库记忆统一走 git-panel 的
//   `gitSelectedRepo_<sessionId>`，否则同一屏两处会显示不同仓库（比不显示更糟）。
// - 目录即仓库根时只显示分支（仓库名与目录名重复）；工作目录里才是子仓库时
//   显示「仓库名/分支」，避免把子项目分支误读成整个工作目录的分支。
// - 状态请求按「会话 + 目录」短时缓存：会话/目录切换、打开菜单、切分支后各刷一次，
//   不做定时轮询（git status 会遍历目录下的仓库，成本不低）。缓存只保留一条，
//   并且 Git 面板发出分支状态变化事件时立即失效，避免两处显示不一致。

import { t, registerTranslations } from '../shared/i18n.js';
import state from './state.js';
import { escapeAttr, escapeHtml, showToast } from './utils.js';
import { gitStatus, gitBranches, gitCheckout, gitCheckoutRemote } from './workspace-manager.js';
import {
  getRememberedRepo,
  setRememberedRepo,
  syncGitRepoFromChip,
  confirmModal,
  refreshGitView,
  GIT_STATE_CHANGED_EVENT,
} from './git-panel.js';
import logger from '../shared/logger.js';

registerTranslations('zh', {
  workdirGit: {
    branchTagHint: '点击切换仓库或分支',
    branchTagAria: '当前 Git 分支，点击切换',
    menuTitleBranch: '分支',
    menuTitleRepo: '仓库',
    menuTitleRemote: '远程分支',
    searchPlaceholder: '搜索分支',
    loading: '加载中…',
    emptyRepo: '这个目录下没有 Git 仓库',
    emptyBranch: '没有可切换的分支',
    loadFailed: '分支信息加载失败',
    currentMark: '当前',
    detached: '游离 HEAD',
    detachedShort: '游离',
    checkoutSuccess: '已切换到 {branch}',
    checkoutFailed: '切换分支失败',
    repoSwitched: '已切换到仓库 {repo}',
    dirtyTitle: '切换分支',
    dirtyMessage: '当前仓库有未提交的改动，切换后这些改动会跟着带到新分支。确定切换到 {branch} 吗？',
    dirtyConfirm: '仍然切换',
    cancel: '取消',
    remoteHint: '远程分支会创建同名本地分支',
    checkoutBusy: '正在切换…',
  },
});

registerTranslations('en', {
  workdirGit: {
    branchTagHint: 'Click to switch repository or branch',
    branchTagAria: 'Current Git branch, click to switch',
    menuTitleBranch: 'Branches',
    menuTitleRepo: 'Repositories',
    menuTitleRemote: 'Remote branches',
    searchPlaceholder: 'Filter branches',
    loading: 'Loading…',
    emptyRepo: 'No Git repository under this directory',
    emptyBranch: 'No branch to switch to',
    loadFailed: 'Failed to load branch info',
    currentMark: 'Current',
    detached: 'Detached HEAD',
    detachedShort: 'detached',
    checkoutSuccess: 'Switched to {branch}',
    checkoutFailed: 'Failed to switch branch',
    repoSwitched: 'Switched to repository {repo}',
    dirtyTitle: 'Switch branch',
    dirtyMessage: 'This repository has uncommitted changes; they will carry over to {branch}. Switch anyway?',
    dirtyConfirm: 'Switch anyway',
    cancel: 'Cancel',
    remoteHint: 'A remote branch creates a local branch with the same name',
    checkoutBusy: 'Switching…',
  },
});

// chip 数据缓存有效期：短时间内重复刷新（切会话、重开菜单）直接复用，避免连发请求
const CACHE_TTL = 15000;
// 分支数超过该值时菜单里才展示搜索框
const SEARCH_THRESHOLD = 8;
const MENU_WIDTH = 280;

const BRANCH_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="5" r="2.2"/><circle cx="6" cy="19" r="2.2"/><circle cx="18" cy="8" r="2.2"/><path d="M6 7.2v9.6"/><path d="M18 10.2v1a4 4 0 0 1-4 4H6"/></svg>';
const CHECK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>';
// 与 Git 面板仓库选择菜单（git-panel.js 的 .git-repo-item-icon）保持同一图标
const REPO_ICON = '<svg viewBox="0 0 16 16" fill="currentColor" width="12" height="12"><path d="M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Zm10.5-1h-8a1 1 0 0 0-1 1v6.708A2.486 2.486 0 0 1 4.5 9h8ZM5 12.25a.25.25 0 0 1 .25-.25h3.5a.25.25 0 0 1 .25.25v3.25a.25.25 0 0 1-.4.2l-1.45-1.087a.249.249 0 0 0-.3 0L5.4 15.7a.25.25 0 0 1-.4-.2Z"/></svg>';

// 当前 chip 的上下文（由 updateWorkdirTag 每次解析结果驱动）
let ctx = { workdir: '', sessionId: null };
let reqToken = 0;
// 单条缓存：chip 同一时刻只展示一个「会话 + 目录」，保留一条即可，不会跨会话累积
let cacheEntry = null;

let menuEl = null;
let branchBtnEl = null;
let menuOpen = false;
let menuBusy = false;
let menuQuery = '';
// 菜单当前数据：{ repos, repo, branches, remotes, current, detached, loading, error }
let menuData = null;
let lastRenderedWorkdir = null;
// 焦点/可见性触发的强制刷新去重时间戳（两者常成对触发，避免连发两次请求）
let lastReturnRefresh = 0;

/** 路径比较：忽略大小写与末尾分隔符，避免同一目录两种写法被当成不同仓库 */
function samePath(a, b) {
  const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return !!a && !!b && norm(a) === norm(b);
}

function ctxKey() {
  return `${ctx.sessionId || ''}::${ctx.workdir || ''}`;
}

function isActiveSession() {
  return (ctx.sessionId || null) === (state.activeSessionId || null);
}

/** 命中未过期的缓存（key 必须与当前上下文一致，否则视为未命中） */
function readCache() {
  if (!cacheEntry || cacheEntry.key !== ctxKey()) return null;
  return Date.now() - cacheEntry.ts < CACHE_TTL ? cacheEntry.data : null;
}

function writeCache(key, data) {
  cacheEntry = { key, ts: Date.now(), data };
}

function invalidateCache() {
  cacheEntry = null;
}

/**
 * 取（并缓存）当前会话工作目录的 Git 状态
 * @param {boolean} force 忽略缓存
 * @returns {Promise<{ ok: boolean, repos: Array, repo: object|null, branches?: Array, remotes?: Array, current?: string, detached?: boolean, error?: string }>}
 */
async function fetchGitState(force) {
  const key = ctxKey();
  if (!force) {
    const hit = readCache();
    if (hit) return hit;
  }
  if (!ctx.workdir || !isActiveSession()) {
    return { ok: false, repos: [], repo: null, error: 'stale' };
  }
  const remembered = await getRememberedRepo(ctx.sessionId);
  const result = await gitStatus(remembered || undefined);
  // 请求期间会话/目录变了：结果作废，不写缓存也不渲染
  if (key !== ctxKey()) return { ok: false, repos: [], repo: null, error: 'stale' };
  if (!result || result.success === false || result.gitAvailable === false) {
    const empty = { ok: false, repos: [], repo: null, error: (result && result.error) || '' };
    writeCache(key, empty);
    return empty;
  }
  const repos = Array.isArray(result.repos) ? result.repos : [];
  const repo = result.repo || null;
  // 与 Git 面板同源：Agent 回落的实际仓库要写回记忆，避免两处选中不一致
  if (repo && repo.root) setRememberedRepo(ctx.sessionId, repo.root);
  const data = { ok: true, repos, repo };
  writeCache(key, data);
  return data;
}

/** 分支 chip 的展示文案：目录即仓库根时只显示分支，子仓库时带仓库短名 */
function branchLabel(repo) {
  const branchText = repo.detached
    ? (repo.head || t('workdirGit.detachedShort'))
    : (repo.branch || '');
  if (!branchText) return '';
  return samePath(repo.root, ctx.workdir) ? branchText : `${repo.name}/${branchText}`;
}

function tooltipText(repo) {
  const lines = [repo.root || ''];
  const branchText = repo.detached
    ? `${t('workdirGit.detached')}${repo.head ? ` ${repo.head}` : ''}`
    : (repo.branch || '');
  const sync = [repo.ahead ? `↑${repo.ahead}` : '', repo.behind ? `↓${repo.behind}` : ''].filter(Boolean).join(' ');
  lines.push(sync ? `${branchText} ${sync}` : branchText);
  lines.push(t('workdirGit.branchTagHint'));
  return lines.filter(Boolean).join('\n');
}

/** 渲染分支 chip（数据不可用时整块隐藏，不回退成半截文案） */
function renderBranchTag(data) {
  if (!branchBtnEl) return;
  const repo = data && data.ok ? data.repo : null;
  const label = repo ? branchLabel(repo) : '';
  if (!repo || !label) {
    branchBtnEl.style.display = 'none';
    return;
  }
  const nameEl = branchBtnEl.querySelector('.workdir-branch-tag-name');
  if (nameEl) nameEl.textContent = label;
  branchBtnEl.title = tooltipText(repo);
  branchBtnEl.setAttribute('aria-label', `${label} · ${t('workdirGit.branchTagAria')}`);
  branchBtnEl.style.display = '';
  lastRenderedWorkdir = ctx.workdir;
}

/**
 * 工作目录 chip 刷新后同步分支 chip
 * @param {{ workdir: string, sessionId: string|null }} next
 * @param {boolean} [force] 忽略缓存（外部 Git 状态变化时使用）
 */
export async function updateWorkdirBranchTag(next, force = false) {
  const workdir = (next && next.workdir) || '';
  const sessionId = (next && next.sessionId) || null;
  const sessionChanged = sessionId !== ctx.sessionId;
  const workdirChanged = workdir !== ctx.workdir;
  ctx = { workdir, sessionId };
  const token = ++reqToken;
  if (!workdir) {
    renderBranchTag(null);
    return;
  }
  // 目录变了：先收起旧目录的分支，避免短暂展示上一个目录的信息；
  // 仅会话切换时保留原值（目录通常不变，等新结果覆盖即可，减少闪烁）
  if (workdirChanged && lastRenderedWorkdir !== workdir && branchBtnEl) {
    branchBtnEl.style.display = 'none';
  }
  try {
    const stateData = await fetchGitState(force || sessionChanged || workdirChanged);
    if (token !== reqToken) return;
    renderBranchTag(stateData);
  } catch (err) {
    if (token !== reqToken) return;
    logger.debug('[WorkdirGit] update branch tag failed:', err && err.message);
    renderBranchTag(null);
  }
}

/** 工作目录 chip 整块隐藏时同步隐藏分支 chip 并关闭菜单 */
export function hideWorkdirBranchTag() {
  ctx = { workdir: '', sessionId: null };
  reqToken += 1;
  closeMenu();
  invalidateCache();
  renderBranchTag(null);
}

// ==================== 菜单 ====================

function ensureMenu() {
  if (menuEl && document.body.contains(menuEl)) return menuEl;
  menuEl = document.createElement('div');
  menuEl.className = 'workdir-git-menu';
  menuEl.id = 'workdirGitMenu';
  menuEl.setAttribute('role', 'dialog');
  menuEl.style.display = 'none';
  menuEl.addEventListener('click', onMenuClick);
  document.body.appendChild(menuEl);
  return menuEl;
}

function positionMenu() {
  if (!menuEl || !branchBtnEl) return;
  const rect = branchBtnEl.getBoundingClientRect();
  const width = Math.min(MENU_WIDTH, window.innerWidth - 16);
  const left = Math.min(Math.max(8, rect.left - 8), window.innerWidth - width - 8);
  // 输入区在底部：菜单向上展开，高度不超过可用空间
  const maxHeight = Math.max(160, Math.min(360, rect.top - 24));
  menuEl.style.width = `${width}px`;
  menuEl.style.left = `${left}px`;
  menuEl.style.bottom = `${window.innerHeight - rect.top + 6}px`;
  menuEl.style.maxHeight = `${maxHeight}px`;
}

function closeMenu() {
  menuOpen = false;
  menuBusy = false;
  menuQuery = '';
  if (menuEl) menuEl.style.display = 'none';
  if (branchBtnEl) branchBtnEl.setAttribute('aria-expanded', 'false');
}

async function toggleMenu() {
  if (menuOpen) {
    closeMenu();
    return;
  }
  if (!ctx.workdir) return;
  ensureMenu();
  menuOpen = true;
  menuQuery = '';
  if (branchBtnEl) branchBtnEl.setAttribute('aria-expanded', 'true');
  menuData = { loading: true, repos: [], repo: null };
  renderMenu();
  positionMenu();
  menuEl.style.display = '';
  await loadMenuData();
}

async function loadMenuData() {
  const key = ctxKey();
  let data;
  try {
    data = await fetchGitState(true);
  } catch (err) {
    logger.debug('[WorkdirGit] load menu status failed:', err && err.message);
    data = { ok: false, repos: [], repo: null, error: 'failed' };
  }
  if (!menuOpen || key !== ctxKey()) return;
  menuData = { ...data, loading: true };
  renderMenu();
  if (!data.ok || !data.repo) {
    menuData = { ...data, loading: false };
    renderMenu();
    return;
  }
  let branchesResult;
  try {
    branchesResult = await gitBranches(data.repo.root);
  } catch (err) {
    logger.debug('[WorkdirGit] load branches failed:', err && err.message);
    branchesResult = { success: false };
  }
  if (!menuOpen || key !== ctxKey()) return;
  if (!branchesResult || branchesResult.success === false) {
    menuData = { ...data, loading: false, error: (branchesResult && branchesResult.error) || '' };
    renderMenu();
    return;
  }
  menuData = {
    ...data,
    loading: false,
    branches: Array.isArray(branchesResult.branches) ? branchesResult.branches : [],
    remotes: Array.isArray(branchesResult.remotes) ? branchesResult.remotes : [],
    current: branchesResult.current || data.repo.branch || '',
    detached: !!branchesResult.detached || !!data.repo.detached,
  };
  renderMenu();
}

function branchRow(item, kind) {
  const name = item && item.name ? item.name : '';
  const current = !menuData.detached && kind === 'local' && name === menuData.current;
  return `
    <button type="button" class="workdir-git-row${current ? ' current' : ''}"
      data-branch="${escapeAttr(name)}" data-branch-kind="${kind}">
      <span class="workdir-git-row-icon">${BRANCH_ICON}</span>
      <span class="workdir-git-row-name">${escapeHtml(name)}</span>
      ${current ? `<span class="workdir-git-row-mark">${CHECK_ICON}</span>` : ''}
    </button>`;
}

function renderMenu() {
  if (!menuEl || !menuOpen) return;
  const data = menuData || {};
  const repo = data.repo || null;
  const branchText = repo
    ? (repo.detached ? (repo.head || t('workdirGit.detachedShort')) : (repo.branch || ''))
    : '';

  const totalBranches = (data.branches || []).length + (data.remotes || []).length;
  const showSearch = !data.loading && !!data.ok && !!repo && !data.error && totalBranches > SEARCH_THRESHOLD;
  // 搜索框只在开菜单时建一次：每次输入都重建输入框会丢焦点/打断输入法组合
  menuEl.innerHTML = `
    <div class="workdir-git-menu-head">
      <span class="workdir-git-menu-title" title="${escapeAttr(repo ? repo.root : '')}">
        ${escapeHtml(repo ? repo.name : t('workdirGit.menuTitleBranch'))}
      </span>
      <span class="workdir-git-menu-branch">${escapeHtml(branchText)}</span>
    </div>
    ${showSearch
    ? `<div class="workdir-git-search-wrap">
         <input type="text" class="workdir-git-search" id="workdirGitSearch" autocomplete="off"
           placeholder="${escapeAttr(t('workdirGit.searchPlaceholder'))}" value="${escapeAttr(menuQuery)}" />
       </div>`
    : ''}
    <div class="workdir-git-menu-body"><div class="workdir-git-results"></div></div>`;
  renderResults();
}

/** 只重绘结果区：搜索框保持不变，输入法与焦点都不受影响 */
function renderResults() {
  if (!menuEl) return;
  const host = menuEl.querySelector('.workdir-git-results');
  if (!host) return;
  const data = menuData || {};
  const repo = data.repo || null;
  if (menuBusy) {
    host.innerHTML = `<div class="workdir-git-empty">${escapeHtml(t('workdirGit.checkoutBusy'))}</div>`;
    return;
  }
  if (data.loading) {
    host.innerHTML = `<div class="workdir-git-empty">${escapeHtml(t('workdirGit.loading'))}</div>`;
    return;
  }
  if (!data.ok || !repo) {
    // 请求失败（代理未连接/超时）与「目录里没有仓库」要分开说，否则会误报成没有仓库
    const failed = !!data.error && data.error !== 'stale';
    host.innerHTML = `<div class="workdir-git-empty">${escapeHtml(t(failed ? 'workdirGit.loadFailed' : 'workdirGit.emptyRepo'))}</div>`;
    return;
  }
  if (data.error) {
    host.innerHTML = `<div class="workdir-git-empty">${escapeHtml(t('workdirGit.loadFailed'))}</div>`;
    return;
  }

  const query = menuQuery.trim().toLowerCase();
  const locals = (data.branches || []).filter((item) => !query || item.name.toLowerCase().includes(query));
  const remotes = (data.remotes || []).filter((item) => !query || item.name.toLowerCase().includes(query));
  // 当前分支置顶，剩下的保持 Agent 返回顺序（按提交时间）
  const localRows = locals
    .slice()
    .sort((a, b) => Number(b.name === data.current) - Number(a.name === data.current))
    .map((item) => branchRow(item, 'local'))
    .join('');
  const remoteRows = remotes.map((item) => branchRow(item, 'remote')).join('');

  const repoSection = (data.repos || []).length > 1
    ? `
      <div class="workdir-git-section-label">${escapeHtml(t('workdirGit.menuTitleRepo'))}</div>
      <div class="workdir-git-repos">
        ${data.repos.map((item) => `
          <button type="button" class="workdir-git-row${samePath(item.root, repo.root) ? ' current' : ''}"
            data-repo-root="${escapeAttr(item.root)}" title="${escapeAttr(item.root)}">
            <span class="workdir-git-row-icon">${REPO_ICON}</span>
            <span class="workdir-git-row-name">${escapeHtml(item.name)}</span>
            ${samePath(item.root, repo.root) ? `<span class="workdir-git-row-mark">${CHECK_ICON}</span>` : ''}
          </button>`).join('')}
      </div>`
    : '';

  const branchSection = localRows
    ? `<div class="workdir-git-section-label">${escapeHtml(t('workdirGit.menuTitleBranch'))}</div>
       <div class="workdir-git-list">${localRows}</div>`
    : `<div class="workdir-git-empty">${escapeHtml(t('workdirGit.emptyBranch'))}</div>`;

  const remoteSection = remoteRows
    ? `<div class="workdir-git-section-label">${escapeHtml(t('workdirGit.menuTitleRemote'))}</div>
       <div class="workdir-git-list">${remoteRows}</div>
       <div class="workdir-git-hint">${escapeHtml(t('workdirGit.remoteHint'))}</div>`
    : '';

  host.innerHTML = `${repoSection}${branchSection}${remoteSection}`;
}

function onMenuClick(event) {
  const repoRow = event.target.closest('[data-repo-root]');
  if (repoRow) {
    switchRepo(repoRow.getAttribute('data-repo-root'));
    return;
  }
  const branchRowEl = event.target.closest('[data-branch]');
  if (branchRowEl) {
    const name = branchRowEl.getAttribute('data-branch');
    const kind = branchRowEl.getAttribute('data-branch-kind');
    requestCheckout(name, kind);
  }
}

/** 搜索框输入：只筛结果区，输入框本身不重建 */
function onMenuInput(event) {
  const input = event.target.closest('.workdir-git-search');
  if (!input) return;
  menuQuery = input.value;
  renderResults();
}

async function switchRepo(repoRoot) {
  if (!repoRoot || menuBusy) return;
  const repo = menuData && menuData.repo;
  if (repo && samePath(repoRoot, repo.root)) return;
  setRememberedRepo(ctx.sessionId, repoRoot);
  menuQuery = '';
  // 与 Git 面板联动：面板开着时同步切过去，没开只落记忆（下次打开自动对齐）
  try {
    syncGitRepoFromChip(repoRoot);
  } catch (err) {
    logger.debug('[WorkdirGit] sync repo to git panel failed:', err && err.message);
  }
  const name = (menuData.repos || []).find((item) => samePath(item.root, repoRoot));
  showToast(t('workdirGit.repoSwitched', { repo: (name && name.name) || repoRoot }), 'success');
  // 菜单保持打开，切到新仓库的分支列表；chip 也同步刷新
  await loadMenuData();
  updateWorkdirBranchTag({ workdir: ctx.workdir, sessionId: ctx.sessionId });
}

async function requestCheckout(branch, kind) {
  if (!branch || menuBusy) return;
  const repo = menuData && menuData.repo;
  if (!repo) return;
  if (kind !== 'remote' && !menuData.detached && branch === menuData.current) {
    closeMenu();
    return;
  }
  const dirty = Array.isArray(repo.changes) && repo.changes.length > 0;
  const inProgress = !!repo.operation;
  if (dirty || inProgress) {
    confirmModal({
      title: t('workdirGit.dirtyTitle'),
      message: t('workdirGit.dirtyMessage', { branch }),
      confirmText: t('workdirGit.dirtyConfirm'),
      onConfirm: () => doCheckout(repo.root, branch, kind),
    });
    return;
  }
  await doCheckout(repo.root, branch, kind);
}

async function doCheckout(repoRoot, branch, kind) {
  if (menuBusy) return;
  menuBusy = true;
  renderMenu();
  try {
    const result = kind === 'remote'
      ? await gitCheckoutRemote(repoRoot, branch)
      : await gitCheckout(repoRoot, branch);
    if (!result || result.success === false) {
      showToast((result && result.error) || t('workdirGit.checkoutFailed'), 'error');
      return;
    }
    showToast(t('workdirGit.checkoutSuccess', { branch: (result && result.branch) || branch }), 'success');
    closeMenu();
    invalidateCache();
    updateWorkdirBranchTag({ workdir: ctx.workdir, sessionId: ctx.sessionId });
    // Git 面板开着时同步刷新（未打开时该调用自身会直接返回）
    try {
      refreshGitView();
    } catch (err) {
      logger.debug('[WorkdirGit] refresh git view failed:', err && err.message);
    }
  } finally {
    menuBusy = false;
    if (menuOpen) renderMenu();
  }
}

// ==================== 初始化 ====================

/** 绑定分支 chip 的点击与全局关闭逻辑（只执行一次） */
export function initWorkdirBranchTag() {
  branchBtnEl = document.getElementById('workdirBranchTag');
  if (!branchBtnEl) return;
  branchBtnEl.addEventListener('click', (event) => {
    event.stopPropagation();
    toggleMenu();
  });
  document.addEventListener('click', (event) => {
    if (!menuOpen) return;
    if (menuEl && menuEl.contains(event.target)) return;
    if (branchBtnEl && branchBtnEl.contains(event.target)) return;
    closeMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (menuOpen && event.key === 'Escape') {
      event.stopPropagation();
      closeMenu();
    }
  }, true);
  document.addEventListener('input', (event) => {
    if (menuOpen) onMenuInput(event);
  });
  window.addEventListener('resize', () => {
    if (menuOpen) positionMenu();
  });
  // Git 面板侧的分支/HEAD 变化（切分支、提交、合并等）：清缓存后强制刷新，
  // 否则 chip 会一直显示切换前的分支
  document.addEventListener(GIT_STATE_CHANGED_EVENT, () => {
    if (!ctx.workdir) return;
    invalidateCache();
    updateWorkdirBranchTag({ workdir: ctx.workdir, sessionId: ctx.sessionId }, true);
    // 菜单开着时把分支列表与当前标记一起刷新；正在切换就等它自己收尾
    if (menuOpen && !menuBusy) loadMenuData();
  });
  // 窗口重新获得焦点 / 页面重新可见：可能刚在终端或其它编辑器里改过分支，
  // 必须绕过缓存，否则 15 秒内的改动会被旧数据挡住（focus 与 visibilitychange 常成对触发，做一次去重）
  const refreshOnReturn = () => {
    if (!ctx.workdir || menuOpen) return;
    const now = Date.now();
    if (now - lastReturnRefresh < 800) return;
    lastReturnRefresh = now;
    updateWorkdirBranchTag({ workdir: ctx.workdir, sessionId: ctx.sessionId }, true);
  };
  window.addEventListener('focus', refreshOnReturn);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    refreshOnReturn();
  });
}
