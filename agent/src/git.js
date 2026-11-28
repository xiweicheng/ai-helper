// agent/src/git.js - Git 源代码管理后端
//
// 边界：
//   - 只处理「工作目录可见范围」内的仓库：工作目录所在仓库（含祖先仓库）或工作目录下的子仓库。
//   - 所有命令都以 argv 形式 spawn，不经过 shell，避免路径/引号注入。
//   - 仓库路径不接受客户端任意指定，必须能在 discoverRepos(workdir) 的结果中命中。
import { spawn } from 'child_process';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'path';

const GIT_TIMEOUT_MS = 20000;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_DIFF_BYTES = 1024 * 1024;
const MAX_UNTRACKED_PREVIEW = 512 * 1024;
const DISCOVERY_TTL_MS = 5000;
const MAX_REPOS = 20;
// 向下扫描的目录层数：1 表示只看直接子目录，2 表示再看一层孙子目录
const MAX_SCAN_DEPTH = 2;
// 单个工作目录最多检查的目录数：防止误选 Home 等超大目录时卡住
const MAX_SCAN_DIRS = 300;
const MAX_PATHS_PER_ACTION = 500;

// 扫描子仓库时跳过的重型/生成目录，避免在大仓库或 home 目录下做无意义遍历
const SKIP_DIRS = new Set([
  'node_modules', 'bower_components', 'dist', 'build', 'out', 'target',
  'vendor', 'venv', '.venv', '__pycache__', '.next', '.nuxt', 'coverage',
  '.cache', '.turbo', '.gradle', '.m2',
]);

// 未合并状态组合（porcelain v1 的 XY 两位）
const UNMERGED_PAIRS = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);

let gitAvailableCache = null;

/**
 * 执行 git 命令（argv 形式，永不经过 shell）
 * @param {string[]} args
 * @param {string} cwd
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<{ ok: boolean, code: number, stdout: string, stderr: string, truncated: boolean }>}
 */
export function runGit(args, cwd, options = {}) {
  const timeoutMs = options.timeoutMs || GIT_TIMEOUT_MS;
  return new Promise((done) => {
    let child;
    try {
      child = spawn('git', args, {
        cwd,
        windowsHide: true,
        // 禁止凭据交互与分页器：后台进程没有终端，任何等待都会把请求挂死
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LC_ALL: 'C' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      done({ ok: false, code: -1, stdout: '', stderr: err.message, truncated: false });
      return;
    }

    let stdout = '';
    let stderr = '';
    let truncated = false;
    let finished = false;

    const timer = setTimeout(() => {
      truncated = true;
      try { child.kill('SIGKILL'); } catch { /* 进程可能已退出 */ }
    }, timeoutMs);

    const collect = (current, chunk) => {
      if (current.length >= MAX_OUTPUT_BYTES) {
        truncated = true;
        return current;
      }
      const next = current + chunk.toString('utf8');
      if (next.length > MAX_OUTPUT_BYTES) {
        truncated = true;
        return next.slice(0, MAX_OUTPUT_BYTES);
      }
      return next;
    };

    child.stdout.on('data', (chunk) => { stdout = collect(stdout, chunk); });
    child.stderr.on('data', (chunk) => { stderr = collect(stderr, chunk); });

    const finish = (code, err) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      done({
        ok: !err && code === 0,
        code: err ? -1 : code,
        stdout,
        stderr: err ? err.message : stderr,
        truncated,
      });
    };

    child.on('error', (err) => finish(-1, err));
    child.on('close', (code) => finish(code));
  });
}

/**
 * 本机是否可用 git（结果缓存；安装/卸载后重启 Agent 生效）
 */
export async function isGitAvailable() {
  if (gitAvailableCache !== null) return gitAvailableCache;
  const result = await runGit(['--version'], process.cwd(), { timeoutMs: 5000 });
  gitAvailableCache = result.ok && /git version/i.test(result.stdout);
  return gitAvailableCache;
}

function safeRealpath(p) {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

function isInside(parent, child) {
  const rel = relative(resolve(parent), resolve(child));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function toPosix(p) {
  return String(p).split(sep).join('/');
}

function samePath(a, b) {
  const left = toPosix(resolve(a));
  const right = toPosix(resolve(b));
  // Windows/macOS 常见大小写不敏感文件系统；Linux 保持大小写敏感
  return process.platform === 'linux' ? left === right : left.toLowerCase() === right.toLowerCase();
}

function hasGitMarker(dir) {
  try {
    // .git 可能是目录（普通仓库），也可能是文件（worktree / submodule）
    return existsSync(join(dir, '.git'));
  } catch {
    return false;
  }
}

/**
 * 向下浅扫描工作目录中的子仓库
 * @param {string} workdir
 * @returns {string[]} 仓库根绝对路径（已 realpath）
 */
function scanNestedRepos(workdir) {
  const found = [];
  const queue = [{ dir: workdir, depth: 0 }];
  let visited = 0;
  while (queue.length > 0 && found.length < MAX_REPOS && visited < MAX_SCAN_DIRS) {
    const { dir, depth } = queue.shift();
    visited += 1;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (found.length >= MAX_REPOS) break;
      // 符号链接一律不跟进：避免扫描到工作目录之外
      if (!entry.isDirectory()) continue;
      if (SKIP_DIRS.has(entry.name)) continue;
      if (entry.name.startsWith('.')) continue;
      const child = join(dir, entry.name);
      if (hasGitMarker(child)) {
        found.push(safeRealpath(child));
        continue;
      }
      if (depth + 1 < MAX_SCAN_DEPTH) {
        queue.push({ dir: child, depth: depth + 1 });
      }
    }
  }
  return found;
}

// 仓库发现缓存：同一工作目录连续刷新（面板重渲染/多次 diff）不必重复扫描
const discoveryCache = new Map();

/**
 * 发现工作目录关联的仓库
 * - 工作目录在某个仓库内（含自身就是仓库根）：返回该仓库
 * - 否则向下扫描子目录，返回子仓库列表（可能为空）
 * @param {string} workdir
 * @param {{ fresh?: boolean }} [options]
 * @returns {Promise<{ gitAvailable: boolean, workdir: string, repos: Array<{root: string, name: string, mode: 'inside'|'nested'}> }>}
 */
export async function discoverRepos(workdir, options = {}) {
  const key = resolve(workdir);
  const cached = discoveryCache.get(key);
  if (!options.fresh && cached && Date.now() - cached.ts < DISCOVERY_TTL_MS) {
    return cached.value;
  }

  const value = { gitAvailable: await isGitAvailable(), workdir: key, repos: [] };
  if (value.gitAvailable) {
    // 向上查找：命中说明工作目录位于某个仓库内（不要求是仓库根）
    const top = await runGit(['rev-parse', '--show-toplevel'], key, { timeoutMs: 5000 });
    if (top.ok && top.stdout.trim()) {
      const root = safeRealpath(top.stdout.trim().split('\n')[0]);
      if (existsSync(root)) {
        value.repos.push({ root, name: basename(root) || root, mode: 'inside' });
      }
    } else {
      value.repos = scanNestedRepos(key).map(root => ({
        root,
        name: basename(root) || root,
        mode: 'nested',
      }));
    }
  }

  discoveryCache.set(key, { ts: Date.now(), value });
  return value;
}

/**
 * 从发现结果中取出客户端请求的仓库
 * @param {{ repos: Array<{root: string}> }} discovery
 * @param {string} [hint] 客户端回传的仓库根；缺省取第一个
 */
export function pickRepo(discovery, hint) {
  if (!discovery || !Array.isArray(discovery.repos) || discovery.repos.length === 0) return null;
  if (!hint) return discovery.repos[0];
  if (typeof hint !== 'string') return null;
  const wanted = safeRealpath(hint);
  return discovery.repos.find(repo => samePath(repo.root, wanted)) || null;
}

/**
 * 清理仓库发现缓存（切换工作目录 / 变更操作之后调用）
 * @param {string} [workdir] 缺省清空全部
 */
export function clearRepoDiscoveryCache(workdir) {
  if (workdir) discoveryCache.delete(resolve(workdir));
  else discoveryCache.clear();
}

/**
 * 解析 porcelain v1 `-z` 输出
 * 格式：`XY path\0`；重命名/复制为 `XY newPath\0oldPath\0`
 * @param {string} output
 * @returns {Array<{x: string, y: string, path: string, oldPath?: string}>}
 */
export function parsePorcelainZ(output) {
  const tokens = String(output || '').split('\0');
  const entries = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token || token.length < 4) continue;
    const x = token[0];
    const y = token[1];
    const path = token.slice(3);
    if (!path) continue;
    let oldPath;
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
      const next = tokens[i + 1];
      if (next) {
        oldPath = next;
        i += 1;
      }
    }
    entries.push({ x, y, path, oldPath });
  }
  return entries;
}

/**
 * 把 XY 状态归类给 UI 使用
 * @param {{x: string, y: string}} entry
 */
export function classifyChange(entry) {
  const pair = `${entry.x}${entry.y}`;
  if (entry.x === '?' && entry.y === '?') {
    return { kind: 'untracked', staged: false, unstaged: true, conflicted: false, code: 'U' };
  }
  if (UNMERGED_PAIRS.has(pair)) {
    return { kind: 'conflicted', staged: false, unstaged: true, conflicted: true, code: '!' };
  }
  const staged = entry.x !== ' ' && entry.x !== '?';
  const unstaged = entry.y !== ' ' && entry.y !== '?';
  return {
    kind: 'tracked',
    staged,
    unstaged,
    conflicted: false,
    // 未暂存优先展示工作区状态（用户正在改的那一份）
    code: unstaged ? entry.y : entry.x,
  };
}

/**
 * 读取仓库分支信息（无提交 / detached HEAD 都按可用信息降级返回）
 */
async function getBranchInfo(repoRoot) {
  let branch = '';
  let detached = false;
  let unborn = false;
  let head = '';

  const headRes = await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot, { timeoutMs: 5000 });
  if (headRes.ok) {
    branch = headRes.stdout.trim();
    if (branch === 'HEAD') {
      detached = true;
      const shaRes = await runGit(['rev-parse', '--short', 'HEAD'], repoRoot, { timeoutMs: 5000 });
      head = shaRes.ok ? shaRes.stdout.trim() : '';
    }
  } else {
    // 尚无任何提交：HEAD 还没指向具体提交，但分支名已经存在
    unborn = true;
    const symRes = await runGit(['symbolic-ref', '--short', 'HEAD'], repoRoot, { timeoutMs: 5000 });
    branch = symRes.ok ? symRes.stdout.trim() : '';
  }

  let ahead = 0;
  let behind = 0;
  const countRes = await runGit(
    ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'],
    repoRoot,
    { timeoutMs: 5000 }
  );
  if (countRes.ok) {
    const [a, b] = countRes.stdout.trim().split(/\s+/).map(n => Number(n) || 0);
    ahead = a;
    behind = b;
  }

  return { branch, detached, unborn, head, ahead, behind };
}

/**
 * 计算「工作目录相对仓库根」的前缀；工作目录就是仓库根（或位于仓库外）时返回空串
 * 用于把状态展示与文件操作都限制在用户真正打开的工作目录范围内。
 * @param {string} repoRoot
 * @param {string} workdir
 * @returns {string} posix 风格相对路径，如 `packages/app`
 */
export function getScopePrefix(repoRoot, workdir) {
  // macOS 的 /tmp、/var 等是符号链接，工作目录字符串与 rev-parse 返回的路径可能不同形，
  // 直接用字符串求相对路径会得到 `../..`，导致范围过滤静默失效。
  const workdirReal = safeRealpath(workdir);
  const rel = relative(repoRoot, workdirReal);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return '';
  return toPosix(rel);
}

/**
 * 读取工作目录可见范围内的工作区状态
 * @param {{root: string, mode: string}} repo
 * @param {string} workdir
 */
export async function getStatus(repo, workdir) {
  const scoped = getScopePrefix(repo.root, workdir);

  const args = [
    '--no-optional-locks', '-c', 'core.quotepath=false',
    'status', '--porcelain=v1', '-z', '--untracked-files=all',
  ];
  if (scoped) args.push('--', scoped);

  const statusRes = await runGit(args, repo.root);
  if (!statusRes.ok) {
    return { error: statusRes.stderr || statusRes.stdout || 'git status failed' };
  }

  const changes = parsePorcelainZ(statusRes.stdout).map((entry) => ({
    path: entry.path,
    oldPath: entry.oldPath || null,
    x: entry.x,
    y: entry.y,
    ...classifyChange(entry),
  }));

  const branchInfo = await getBranchInfo(repo.root);

  return {
    root: repo.root,
    name: repo.name,
    mode: repo.mode,
    scope: scoped,
    scopeLimited: !!scoped,
    ...branchInfo,
    changes,
    truncated: statusRes.truncated,
  };
}

/**
 * 校验并规范化客户端传入的仓库内相对路径
 * @returns {{ rel: string } | { error: string }}
 */
function normalizeRelPath(repoRoot, rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return { error: 'invalid_path' };
  const abs = resolve(repoRoot, rawPath);
  if (!isInside(repoRoot, abs)) return { error: 'path_out_of_repo' };
  const rel = toPosix(relative(repoRoot, abs));
  if (!rel) return { error: 'invalid_path' };
  return { rel };
}

/**
 * 规范化路径，并校验其是否落在工作目录可见范围内
 * @param {string} repoRoot
 * @param {string} scopePrefix getScopePrefix 的结果
 * @param {string} rawPath
 * @returns {{ rel: string } | { error: string }}
 */
export function normalizeScopedPath(repoRoot, scopePrefix, rawPath) {
  const normalized = normalizeRelPath(repoRoot, rawPath);
  if (!normalized.rel) return { error: normalized.error };
  const rel = normalized.rel;
  if (scopePrefix && rel !== scopePrefix && !rel.startsWith(`${scopePrefix}/`)) {
    return { error: 'path_out_of_scope' };
  }
  return { rel };
}

function normalizeRelPaths(repoRoot, rawPaths) {
  const list = Array.isArray(rawPaths) ? rawPaths : [];
  const rels = [];
  for (const item of list.slice(0, MAX_PATHS_PER_ACTION)) {
    const normalized = normalizeRelPath(repoRoot, item);
    if (normalized.rel) rels.push(normalized.rel);
  }
  return rels;
}

async function isUntracked(repoRoot, relPath) {
  const res = await runGit(['ls-files', '--error-unmatch', '--', relPath], repoRoot, { timeoutMs: 5000 });
  return !res.ok;
}

/**
 * 读取单个文件的 diff（未跟踪文件直接返回内容，由前端按全新增渲染）
 * @param {string} repoRoot
 * @param {string} rawPath 仓库内相对路径
 * @param {{ staged?: boolean }} [options]
 */
export async function getDiff(repoRoot, rawPath, options = {}) {
  const normalized = normalizeRelPath(repoRoot, rawPath);
  if (!normalized.rel) return { error: normalized.error };
  const relPath = normalized.rel;

  const args = [
    '--no-optional-locks', '-c', 'core.quotepath=false',
    'diff', '--no-color', '--no-ext-diff',
  ];
  if (options.staged) args.push('--cached');
  args.push('--', relPath);

  const res = await runGit(args, repoRoot);
  if (!res.ok) return { error: res.stderr || res.stdout || 'git diff failed' };

  let diff = res.stdout;
  let truncated = res.truncated;

  if (!diff && !options.staged) {
    const untracked = await isUntracked(repoRoot, relPath);
    if (untracked) {
      const absPath = resolve(repoRoot, relPath);
      let size = 0;
      try {
        size = statSync(absPath).size;
      } catch { /* 文件可能已被删除 */ }
      if (size > MAX_UNTRACKED_PREVIEW) {
        return { untracked: true, tooLarge: true, size, diff: '' };
      }
      let content = '';
      try {
        content = readFileSync(absPath, 'utf-8');
      } catch (err) {
        return { error: err.message };
      }
      return { diff: '', untracked: true, content, truncated: false };
    }
  }

  if (diff.length > MAX_DIFF_BYTES) {
    diff = diff.slice(0, MAX_DIFF_BYTES);
    truncated = true;
  }

  return {
    diff,
    untracked: false,
    binary: /^Binary files /m.test(diff) || /^GIT binary patch/m.test(diff),
    truncated,
  };
}

/**
 * 暂存指定文件
 */
export async function stagePaths(repoRoot, rawPaths) {
  const rels = normalizeRelPaths(repoRoot, rawPaths);
  if (rels.length === 0) return { ok: false, error: 'no_paths' };
  const res = await runGit(['add', '-A', '--', ...rels], repoRoot);
  return res.ok ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
}

/**
 * 取消暂存指定文件（尚无提交时回退到 rm --cached）
 */
export async function unstagePaths(repoRoot, rawPaths) {
  const rels = normalizeRelPaths(repoRoot, rawPaths);
  if (rels.length === 0) return { ok: false, error: 'no_paths' };
  const res = await runGit(['reset', '-q', 'HEAD', '--', ...rels], repoRoot);
  if (res.ok) return { ok: true };
  const fallback = await runGit(['rm', '--cached', '-r', '-q', '--', ...rels], repoRoot);
  if (fallback.ok) return { ok: true };
  return { ok: false, error: fallback.stderr || res.stderr };
}

/**
 * 撤销工作区改动（仅已跟踪文件；未跟踪/新文件不在这里删除）
 * @returns {Promise<{ ok: boolean, failed: Array<{path: string, error: string}> }>}
 */
export async function discardPaths(repoRoot, rawPaths) {
  const rels = normalizeRelPaths(repoRoot, rawPaths);
  const failed = [];
  for (const rel of rels) {
    const res = await runGit(['checkout', '--', rel], repoRoot);
    if (res.ok) continue;
    // 新版 git 推荐 restore；checkout 失败时再试一次（例如 sparse checkout 场景）
    const fallback = await runGit(['restore', '--worktree', '--source=HEAD', '--', rel], repoRoot);
    if (!fallback.ok) {
      failed.push({ path: rel, error: fallback.stderr || res.stderr });
    }
  }
  return { ok: failed.length === 0, failed };
}

/**
 * 提交已暂存改动
 */
export async function commitChanges(repoRoot, message) {
  const msg = String(message || '').trim();
  if (!msg) return { ok: false, error: 'empty_message' };
  if (msg.length > 5000) return { ok: false, error: 'message_too_long' };
  const res = await runGit(['commit', '-m', msg], repoRoot, { timeoutMs: 60000 });
  return {
    ok: res.ok,
    stdout: res.stdout,
    stderr: res.stderr,
    error: res.ok ? null : (res.stderr || res.stdout || 'git commit failed'),
  };
}
