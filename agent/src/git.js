// agent/src/git.js - Git 源代码管理后端
//
// 边界：
//   - 只处理「工作目录可见范围」内的仓库：工作目录所在仓库（含祖先仓库）或工作目录下的子仓库。
//   - 所有命令都以 argv 形式 spawn，不经过 shell，避免路径/引号注入。
//   - 仓库路径不接受客户端任意指定，必须能在 discoverRepos(workdir) 的结果中命中。
import { spawn } from 'child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'fs';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'path';
import { moveToTrash } from './trash.js';

const GIT_TIMEOUT_MS = 20000;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_DIFF_BYTES = 1024 * 1024;
const MAX_UNTRACKED_PREVIEW = 512 * 1024;
// 生成提交信息时送给模型的 diff 上限。改动量大时按「先文件清单、后差异」组装并截断，
// 保证模型至少知道全部涉及的文件，而不是只看前几个文件。
const COMMIT_DIFF_MAX_CHARS = 40000;
// 文件清单（git diff --stat）占用的上限，避免清单本身挤掉差异内容
const COMMIT_STAT_MAX_CHARS = 4000;
// 未跟踪文件参与总结时的单文件读取上限（用于总结，远小于预览上限）
const COMMIT_UNTRACKED_MAX_BYTES = 20 * 1024;
// 构建产物目录不参与提交信息总结：其 diff 体量大，会挤占源码改动的预算
const COMMIT_EXCLUDE_PATHSPECS = [
  ':(exclude,glob)**/dist/**',
  ':(exclude,glob)**/build/**',
];
const DISCOVERY_TTL_MS = 5000;
// 检测成功：长时间缓存（安装/卸载后需主动 reset）；检测失败：仅短缓存，避免误判后永久锁死，
// 同时防止连续请求反复 spawn git --version 造成抖动。
const GIT_AVAIL_SUCCESS_TTL_MS = 60_000;
const GIT_AVAIL_FAIL_TTL_MS = 3_000;
const MAX_REPOS = 20;
// 向下扫描的目录层数：1 表示只看直接子目录，2 表示再看一层孙子目录
const MAX_SCAN_DEPTH = 2;
// 单个工作目录最多检查的目录数：防止误选 Home 等超大目录时卡住
const MAX_SCAN_DIRS = 300;
const MAX_PATHS_PER_ACTION = 500;
// 单次状态查询最多渲染的变更数：超大仓库只展示前面一部分，避免面板卡死
const MAX_CHANGES = 2000;
const DEFAULT_LOG_LIMIT = 50;
const MAX_LOG_LIMIT = 300;
const REMOTE_TIMEOUT_MS = 120000;
const REMOTE_BRANCH_LIMIT = 200;
// 提交搜索最多扫描的条数：只在需要按关键字过滤时使用
const SEARCH_SCAN_LIMIT = 200;
const TAG_LIMIT = 200;
const BLAME_LINE_LIMIT = 2000;

// 扫描子仓库时跳过的重型/生成目录，避免在大仓库或 home 目录下做无意义遍历
const SKIP_DIRS = new Set([
  'node_modules', 'bower_components', 'dist', 'build', 'out', 'target',
  'vendor', 'venv', '.venv', '__pycache__', '.next', '.nuxt', 'coverage',
  '.cache', '.turbo', '.gradle', '.m2',
]);

// 未合并状态组合（porcelain v1 的 XY 两位）
const UNMERGED_PAIRS = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);

// 可用性缓存：{ value: boolean, ts: number }；null 表示尚未探测
let gitAvailableCache = null;
// 实际使用的 git 可执行文件：PATH 找不到时回落到常见安装位置
let gitBinCache = null;

/**
 * git 子进程环境：禁用凭据交互/分页器，并补全 GUI 进程常缺失的 PATH 目录
 */
function buildGitEnv() {
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_PAGER: 'cat',
    LC_ALL: 'C',
    // 远程操作不可交互：HTTPS 凭据弹窗直接失败，SSH 用 BatchMode 避免卡在密码输入
    GCM_INTERACTIVE: 'never',
    GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes',
  };
  const extra = process.platform === 'win32'
    ? [
        join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'cmd'),
        join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Git', 'cmd'),
        join(process.env.LOCALAPPDATA || '', 'Programs', 'Git', 'cmd'),
      ]
    : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];
  const pathKey = Object.keys(process.env).find(name => name.toLowerCase() === 'path') || 'PATH';
  env[pathKey] = [env[pathKey], ...extra].filter(Boolean).join(delimiter);
  return env;
}

function gitCandidateBins() {
  const candidates = ['git'];
  const paths = process.platform === 'win32'
    ? [
        join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'cmd', 'git.exe'),
        join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Git', 'cmd', 'git.exe'),
        join(process.env.LOCALAPPDATA || '', 'Programs', 'Git', 'cmd', 'git.exe'),
      ]
    : ['/opt/homebrew/bin/git', '/usr/local/bin/git', '/usr/bin/git'];
  for (const candidate of paths) {
    if (candidate && existsSync(candidate)) candidates.push(candidate);
  }
  return candidates;
}

/**
 * 执行指定可执行文件的 git 命令（argv 形式，永不经过 shell）
 * @param {string} bin
 * @param {string[]} args
 * @param {string} cwd
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<{ ok: boolean, code: number, stdout: string, stderr: string, truncated: boolean }>}
 */
function executeGit(bin, args, cwd, options = {}) {
  const timeoutMs = options.timeoutMs || GIT_TIMEOUT_MS;
  return new Promise((done) => {
    let child;
    try {
      child = spawn(bin, args, {
        cwd,
        windowsHide: true,
        env: buildGitEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      done({ ok: false, code: -1, stdout: '', stderr: err.message, truncated: false });
      return;
    }

    let stdout = '';
    let stderr = '';
    let truncated = false;
    let timedOut = false;
    let finished = false;

    const timer = setTimeout(() => {
      timedOut = true;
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
        timedOut,
      });
    };

    child.on('error', (err) => finish(-1, err));
    child.on('close', (code) => finish(code));
  });
}

/**
 * 执行 git 命令（对外统一入口）
 */
export function runGit(args, cwd, options = {}) {
  return executeGit(gitBinCache || 'git', args, cwd, options);
}

/**
 * 本机是否可用 git（结果带 TTL 缓存）。
 * 依次尝试 PATH 与常见安装路径，兼容 GUI 启动时 PATH 不完整的情况。
 * 成功缓存较久；失败仅短缓存，避免临时超时/未就绪导致永久锁死，
 * 用户可通过 resetGitAvailability() / /api/git/recheck 主动重探。
 */
export async function isGitAvailable() {
  const now = Date.now();
  if (gitAvailableCache) {
    const ttl = gitAvailableCache.value ? GIT_AVAIL_SUCCESS_TTL_MS : GIT_AVAIL_FAIL_TTL_MS;
    if (now - gitAvailableCache.ts < ttl) return gitAvailableCache.value;
  }
  for (const bin of gitCandidateBins()) {
    const result = await executeGit(bin, ['--version'], process.cwd(), { timeoutMs: 5000 });
    if (result.ok && /git version/i.test(result.stdout)) {
      gitBinCache = bin;
      gitAvailableCache = { value: true, ts: now };
      return true;
    }
  }
  gitAvailableCache = { value: false, ts: now };
  return false;
}

/**
 * 重置 git 可用性与仓库发现缓存：清掉可用性判定、已选可执行文件路径与仓库扫描结果，
 * 下次 isGitAvailable() / discoverRepos() 会重新探测。供「重新检测」与切换环境时调用。
 */
export function resetGitAvailability() {
  gitAvailableCache = null;
  gitBinCache = null;
  clearRepoDiscoveryCache();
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

// 仓库发现缓存：同一工作目录连续刷新（面板重渲染/多次 diff）不必重复扫描。
// 有界：TTL 过期即删 + 超出上限按插入序淘汰最旧，避免长期运行按 workdir 无限累积
const discoveryCache = new Map();
const DISCOVERY_CACHE_MAX = 50;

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
  if (cached) {
    const fresh = Date.now() - cached.ts < DISCOVERY_TTL_MS;
    if (!options.fresh && fresh) return cached.value;
    // 过期或强制刷新：先删掉旧条目，避免过期数据滞留
    discoveryCache.delete(key);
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

  const now = Date.now();
  // 写入前顺手清掉其它已过期条目（TTL 只有 5s，遍历成本可忽略）
  for (const [k, entry] of discoveryCache) {
    if (now - entry.ts >= DISCOVERY_TTL_MS) discoveryCache.delete(k);
  }
  discoveryCache.set(key, { ts: now, value });
  while (discoveryCache.size > DISCOVERY_CACHE_MAX) {
    discoveryCache.delete(discoveryCache.keys().next().value);
  }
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
 * 在工作目录初始化一个 Git 仓库（git init）
 * 分支名不写死，跟随本机 init.defaultBranch 配置；已在仓库内（含子目录）时拒绝，
 * 避免在既有仓库里静默造出嵌套仓库。
 * @param {string} workdir 目标目录
 * @returns {Promise<{ ok: boolean, root?: string, code?: string, error?: string }>}
 */
export async function initRepo(workdir) {
  const target = resolve(workdir || '');
  if (!workdir || !existsSync(target)) {
    return { ok: false, code: 'missing_dir', error: 'directory not found' };
  }
  if (!(await isGitAvailable())) {
    return { ok: false, code: 'git_missing', error: 'git not available' };
  }
  const inside = await runGit(['rev-parse', '--show-toplevel'], target, { timeoutMs: 5000 });
  if (inside.ok && inside.stdout.trim()) {
    return { ok: false, code: 'already_repo', error: 'already inside a git repository' };
  }
  // 只有 git 明确回报「不是仓库」才继续 init：超时（无 stderr）、safe.directory 归属校验、
  // .git 损坏等失败同样返回 ok=false，此时目录可能仍属于既有仓库，继续 init 会静默造出嵌套仓库
  if (!inside.ok && !/not a git repository/i.test(inside.stderr || '')) {
    return { ok: false, code: 'probe_failed', error: (inside.stderr || '').trim() || 'rev-parse failed' };
  }
  const result = await runGit(['init'], target, { timeoutMs: 30000 });
  if (!result.ok) {
    return { ok: false, code: 'init_failed', error: result.stderr.trim() || result.stdout.trim() || 'git init failed' };
  }
  // 新建仓库后必须让发现缓存失效，否则面板仍会拿到「没有仓库」的旧结果
  clearRepoDiscoveryCache(target);
  return { ok: true, root: target };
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
 * 读取仓库进行中的 Git 操作（合并 / 变基 / cherry-pick / revert）
 * 只看 .git 目录里的状态文件，避免额外启动多个 git 进程
 * @param {string} repoRoot
 * @returns {Promise<{ type: '' | 'merge' | 'rebase' | 'cherry-pick' | 'revert' }>}
 */
export async function getOperationState(repoRoot) {
  const res = await runGit(['rev-parse', '--absolute-git-dir'], repoRoot, { timeoutMs: 5000 });
  if (!res.ok) return { type: '' };
  const gitDir = res.stdout.trim();
  if (!gitDir) return { type: '' };
  const has = name => existsSync(join(gitDir, name));
  // 变基过程中的冲突也会留下 CHERRY_PICK_HEAD，必须优先判断
  if (has('rebase-merge') || has('rebase-apply')) return { type: 'rebase' };
  if (has('MERGE_HEAD')) return { type: 'merge' };
  if (has('CHERRY_PICK_HEAD')) return { type: 'cherry-pick' };
  if (has('REVERT_HEAD')) return { type: 'revert' };
  return { type: '' };
}

/**
 * 列出仓库中仍未合并的文件（不受工作目录范围限制）
 * @param {string} repoRoot
 */
async function listUnmergedPaths(repoRoot) {
  const res = await runGit(['--no-optional-locks', 'status', '--porcelain=v1', '-z', '-uall'], repoRoot);
  if (!res.ok) return { error: res.stderr || 'git status failed' };
  const paths = parsePorcelainZ(res.stdout)
    .filter(entry => UNMERGED_PAIRS.has(`${entry.x}${entry.y}`))
    .map(entry => entry.path);
  return { paths };
}

/**
 * 冲突文件按一侧解决并标记为已暂存
 * @param {string} repoRoot
 * @param {string} rawPath
 * @param {'ours' | 'theirs'} strategy
 */
export async function resolveConflict(repoRoot, rawPath, strategy) {
  const side = strategy === 'ours' ? '--ours' : (strategy === 'theirs' ? '--theirs' : '');
  if (!side) return { ok: false, code: 'invalid_strategy', error: 'invalid strategy' };
  const normalized = normalizeRelPath(repoRoot, rawPath);
  if (normalized.error) return { ok: false, code: 'invalid_path', error: normalized.error };
  const rel = normalized.rel;

  const unmerged = await listUnmergedPaths(repoRoot);
  if (unmerged.error) return { ok: false, code: 'failed', error: unmerged.error };
  if (!unmerged.paths.includes(rel)) {
    return { ok: false, code: 'not_conflicted', error: 'file is not conflicted' };
  }

  const checkout = await runGit(['checkout', side, '--', rel], repoRoot, { timeoutMs: 30000 });
  if (!checkout.ok) {
    return { ok: false, code: 'failed', error: checkout.stderr || checkout.stdout || 'git checkout failed' };
  }
  const add = await runGit(['add', '--', rel], repoRoot, { timeoutMs: 30000 });
  if (!add.ok) {
    return { ok: false, code: 'failed', error: add.stderr || add.stdout || 'git add failed' };
  }
  return { ok: true, path: rel, strategy };
}

function operationArgs(type, flag) {
  if (type === 'merge') return ['merge', flag];
  if (type === 'rebase') return ['rebase', flag];
  if (type === 'cherry-pick') return ['cherry-pick', flag];
  if (type === 'revert') return ['revert', flag];
  return null;
}

/**
 * 继续当前 Git 操作（要求冲突已全部解决）
 * @param {string} repoRoot
 */
export async function continueOperation(repoRoot) {
  const state = await getOperationState(repoRoot);
  if (!state.type) return { ok: false, code: 'no_operation', error: 'no operation in progress' };

  const unmerged = await listUnmergedPaths(repoRoot);
  if (unmerged.error) return { ok: false, code: 'failed', error: unmerged.error };
  if (unmerged.paths.length > 0) {
    return { ok: false, code: 'unresolved', count: unmerged.paths.length, error: 'conflicts unresolved' };
  }

  const args = operationArgs(state.type, '--continue');
  // core.editor=true 防止弹出编辑器卡住侧边栏
  const res = await runGit(['-c', 'core.editor=true', ...args], repoRoot, { timeoutMs: 60000 });
  if (!res.ok) {
    return { ok: false, code: 'failed', type: state.type, error: res.stderr || res.stdout || 'git continue failed' };
  }
  return { ok: true, type: state.type };
}

/**
 * 中止当前 Git 操作，恢复到操作前状态
 * @param {string} repoRoot
 */
export async function abortOperation(repoRoot) {
  const state = await getOperationState(repoRoot);
  if (!state.type) return { ok: false, code: 'no_operation', error: 'no operation in progress' };
  const args = operationArgs(state.type, '--abort');
  const res = await runGit(['-c', 'core.editor=true', ...args], repoRoot, { timeoutMs: 60000 });
  if (!res.ok) {
    return { ok: false, code: 'failed', type: state.type, error: res.stderr || res.stdout || 'git abort failed' };
  }
  return { ok: true, type: state.type };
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

// 未跟踪文件行数统计的单文件读取上限：超出或二进制文件不展示行数统计
const MAX_UNTRACKED_STAT_BYTES = 1024 * 1024;
// 未跟踪文件统计缓存：key 为真实文件绝对路径，按 mtime/size 失效。
// 自动刷新每 5 秒触发一次，避免重复读取上千个未变化的未跟踪文件（如未忽略的 node_modules）
const UNTRACKED_STATS_CACHE_MAX = 5000;
const untrackedStatsCache = new Map();

/**
 * 解析 `git diff --numstat -z` 输出，返回 path -> { additions, deletions }。
 * 二进制文件（输出为 `-\t-\tpath`）不参与行数统计，直接忽略；
 * 重命名/复制条目为 `add\tdel\t\0oldPath\0newPath\0`，按新路径归并。
 * @param {string} output
 * @returns {Map<string, {additions: number, deletions: number}>}
 */
function parseNumstatZ(output) {
  const tokens = String(output || '').split('\0');
  const stats = new Map();
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token) continue;
    const firstTab = token.indexOf('\t');
    if (firstTab < 0) continue;
    const secondTab = token.indexOf('\t', firstTab + 1);
    if (secondTab < 0) continue;
    let filePath = token.slice(secondTab + 1);
    if (!filePath) {
      const oldPath = tokens[i + 1] || '';
      const newPath = tokens[i + 2] || '';
      i += 2;
      filePath = newPath || oldPath;
    }
    if (!filePath) continue;
    const additions = Number(token.slice(0, firstTab));
    const deletions = Number(token.slice(firstTab + 1, secondTab));
    if (Number.isFinite(additions) && Number.isFinite(deletions)) {
      stats.set(filePath, { additions, deletions });
    }
  }
  return stats;
}

/**
 * 读取已暂存 / 未暂存分组的文件增删行数（各调用一次 git diff --numstat）
 * @param {string} repoRoot
 * @param {string} scoped 工作目录相对仓库根的前缀，空串表示整个仓库
 * @returns {Promise<{staged: Map, unstaged: Map}>}
 */
async function getDiffStats(repoRoot, scoped) {
  const scopeArgs = scoped ? ['--', scoped] : [];
  const base = ['--no-optional-locks', 'diff', '--numstat', '-z', '--no-ext-diff', '--no-color'];
  const [unstagedRes, stagedRes] = await Promise.all([
    runGit([...base, ...scopeArgs], repoRoot),
    runGit([...base, '--cached', ...scopeArgs], repoRoot),
  ]);
  return {
    staged: stagedRes.ok ? parseNumstatZ(stagedRes.stdout) : new Map(),
    unstaged: unstagedRes.ok ? parseNumstatZ(unstagedRes.stdout) : new Map(),
  };
}

/**
 * 未跟踪文件不在 git diff 输出中，直接按文件内容统计新增行数；
 * 符号链接（如 node_modules/.bin 下的入口脚本）跟随到真实文件后再统计；
 * 二进制、目标越出仓库或超过大小上限时返回 null（不展示统计）。
 * @param {string} repoRoot
 * @param {string} relPath 仓库内相对路径
 */
function countUntrackedFileStats(repoRoot, relPath) {
  try {
    const abs = join(repoRoot, relPath);
    const info = lstatSync(abs);
    let target = abs;
    let targetInfo = info;
    if (!info.isFile()) {
      if (!info.isSymbolicLink()) return null;
      const real = realpathSync(abs);
      if (!isInside(safeRealpath(repoRoot), real)) return null;
      targetInfo = statSync(real);
      if (!targetInfo.isFile()) return null;
      target = real;
    }
    if (targetInfo.size > MAX_UNTRACKED_STAT_BYTES) return null;

    const cached = untrackedStatsCache.get(target);
    if (cached && cached.mtimeMs === targetInfo.mtimeMs && cached.size === targetInfo.size) {
      untrackedStatsCache.delete(target);
      untrackedStatsCache.set(target, cached);
      return cached.stats;
    }

    const buf = readFileSync(target);
    let stats = null;
    if (buf.length === 0) {
      stats = { additions: 0, deletions: 0 };
    } else if (!buf.subarray(0, 8000).includes(0)) {
      let additions = 0;
      let idx = buf.indexOf(10);
      while (idx !== -1) {
        additions += 1;
        idx = buf.indexOf(10, idx + 1);
      }
      // 末尾没有换行符时最后一行也要计入
      if (buf[buf.length - 1] !== 10) additions += 1;
      stats = { additions, deletions: 0 };
    }

    untrackedStatsCache.delete(target);
    untrackedStatsCache.set(target, {
      mtimeMs: targetInfo.mtimeMs,
      size: targetInfo.size,
      stats,
    });
    while (untrackedStatsCache.size > UNTRACKED_STATS_CACHE_MAX) {
      untrackedStatsCache.delete(untrackedStatsCache.keys().next().value);
    }
    return stats;
  } catch {
    return null;
  }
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

  const allChanges = parsePorcelainZ(statusRes.stdout).map((entry) => ({
    path: entry.path,
    oldPath: entry.oldPath || null,
    x: entry.x,
    y: entry.y,
    ...classifyChange(entry),
  }));
  const totalChanges = allChanges.length;
  const truncatedChanges = totalChanges > MAX_CHANGES;
  const limited = truncatedChanges ? allChanges.slice(0, MAX_CHANGES) : allChanges;

  const [diffStats, branchInfo, operationState] = await Promise.all([
    limited.length > 0 ? getDiffStats(repo.root, scoped) : Promise.resolve(null),
    getBranchInfo(repo.root),
    getOperationState(repo.root),
  ]);

  const changes = limited.map((entry) => {
    let unstaged = diffStats ? (diffStats.unstaged.get(entry.path) || null) : null;
    const staged = diffStats ? (diffStats.staged.get(entry.path) || null) : null;
    if (!unstaged && entry.kind === 'untracked') {
      unstaged = countUntrackedFileStats(repo.root, entry.path);
    }
    return { ...entry, stats: { staged, unstaged } };
  });

  // 冲突文件数按仓库统计（不受工作目录范围限制），供冲突横幅判断是否可继续
  let conflictCount = 0;
  if (operationState.type) {
    const unmerged = await listUnmergedPaths(repo.root);
    if (!unmerged.error) conflictCount = unmerged.paths.length;
  }

  return {
    root: repo.root,
    name: repo.name,
    mode: repo.mode,
    scope: scoped,
    scopeLimited: !!scoped,
    ...branchInfo,
    operation: operationState.type,
    conflictCount,
    changes,
    totalChanges,
    truncatedChanges,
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

async function isTracked(repoRoot, relPath) {
  const res = await runGit(['ls-files', '--error-unmatch', '--', relPath], repoRoot, { timeoutMs: 5000 });
  return res.ok;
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
    const untracked = !(await isTracked(repoRoot, relPath));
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
 * 汇总用于生成提交信息的 diff：
 *   - 存在已暂存改动 → 只取暂存区（即本次真正会提交的内容）
 *   - 否则取工作区全部改动：已跟踪文件的未暂存 diff + 未跟踪文件内容
 * 结果先给出全量文件清单，再给出差异内容，并整体截断到 COMMIT_DIFF_MAX_CHARS。
 * dist/build 等构建产物目录不参与汇总。
 * @param {string} repoRoot
 * @returns {Promise<{ diff: string, staged: boolean, truncated: boolean, error?: string }>}
 */
export async function getCommitDiff(repoRoot) {
  const baseArgs = ['--no-optional-locks', '-c', 'core.quotepath=false'];
  const pathspec = ['--', '.', ...COMMIT_EXCLUDE_PATHSPECS];

  const stagedNames = await runGit([...baseArgs, 'diff', '--cached', '--name-only', ...pathspec], repoRoot);
  const hasStaged = stagedNames.ok && stagedNames.stdout.trim().length > 0;
  const scopeFlag = hasStaged ? ['--cached'] : [];

  let truncated = false;

  const res = await runGit(
    [...baseArgs, 'diff', ...scopeFlag, '--no-color', '--no-ext-diff', ...pathspec],
    repoRoot
  );
  if (!res.ok) {
    return { error: res.stderr || res.stdout || `git diff${hasStaged ? ' --cached' : ''} failed` };
  }
  let patch = res.stdout;
  truncated = !!res.truncated;

  // 未跟踪文件没有 diff，读取其内容让模型能总结新增文件（仅「全部未暂存」时纳入，与提交语义一致）
  let untrackedNames = [];
  if (!hasStaged) {
    const untrackedRes = await runGit(
      [...baseArgs, 'ls-files', '--others', '--exclude-standard', ...pathspec],
      repoRoot
    );
    if (untrackedRes.ok) {
      untrackedNames = untrackedRes.stdout.split('\n').map(s => s.trim()).filter(Boolean);
      const chunks = [];
      let patchLen = patch.length;
      for (const rel of untrackedNames) {
        if (patchLen >= COMMIT_DIFF_MAX_CHARS) { truncated = true; break; }
        const abs = resolve(repoRoot, rel);
        let size = 0;
        try { size = statSync(abs).size; } catch { continue; }
        if (size === 0 || size > COMMIT_UNTRACKED_MAX_BYTES) continue;
        let content = '';
        try { content = readFileSync(abs, 'utf-8'); } catch { continue; }
        if (content.includes('\0')) continue; // 二进制文件跳过
        const chunk = `--- a/${rel}\n+++ b/${rel} (new file)\n${content}`;
        chunks.push(chunk);
        patchLen += chunk.length + 2;
      }
      if (chunks.length) patch += (patch ? '\n' : '') + chunks.join('\n\n');
    }
  }

  // 全量文件清单：即使差异内容被截断，模型也能看到所有涉及的文件
  const statRes = await runGit(
    [...baseArgs, 'diff', ...scopeFlag, '--stat', '--no-color', ...pathspec],
    repoRoot
  );
  let stat = statRes.ok ? statRes.stdout.trim() : '';
  if (untrackedNames.length) {
    stat += (stat ? '\n' : '') + untrackedNames.map(rel => ` ${rel} | new file`).join('\n');
  }
  if (stat.length > COMMIT_STAT_MAX_CHARS) {
    stat = `${stat.slice(0, COMMIT_STAT_MAX_CHARS)}\n…（文件清单过长已截断）`;
    truncated = true;
  }

  const header = stat ? `改动文件清单：\n${stat}\n\n差异内容：\n` : '';
  let diff = stat ? `${header}${patch}` : '';
  if (diff.length > COMMIT_DIFF_MAX_CHARS) {
    diff = diff.slice(0, COMMIT_DIFF_MAX_CHARS);
    truncated = true;
  }

  return { diff, staged: hasStaged, truncated };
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
 * 撤销改动：
 * - 已跟踪文件：恢复到 HEAD 的工作区版本
 * - 未跟踪文件：移入回收站（可恢复），不做不可逆删除
 * @param {string} repoRoot
 * @param {string[]} rawPaths
 * @param {Function} [tFn] 回收站错误文案的翻译函数
 * @returns {Promise<{ ok: boolean, failed: Array<{path: string, error: string}>, trashed: string[] }>}
 */
export async function discardPaths(repoRoot, rawPaths, tFn) {
  const rels = normalizeRelPaths(repoRoot, rawPaths);
  const failed = [];
  const trashed = [];
  for (const rel of rels) {
    if (!(await isTracked(repoRoot, rel))) {
      const absPath = resolve(repoRoot, rel);
      let stat;
      try {
        stat = lstatSync(absPath);
      } catch (err) {
        failed.push({ path: rel, error: err.message });
        continue;
      }
      if (!stat.isFile() && !stat.isSymbolicLink()) {
        failed.push({ path: rel, error: 'not_a_file' });
        continue;
      }
      const result = await moveToTrash(absPath, tFn);
      if (result.success) trashed.push(rel);
      else failed.push({ path: rel, error: result.error || 'trash_failed' });
      continue;
    }
    const res = await runGit(['checkout', '--', rel], repoRoot);
    if (res.ok) continue;
    // 新版 git 推荐 restore；checkout 失败时再试一次（例如 sparse checkout 场景）
    const fallback = await runGit(['restore', '--worktree', '--source=HEAD', '--', rel], repoRoot);
    if (!fallback.ok) {
      failed.push({ path: rel, error: fallback.stderr || res.stderr });
    }
  }
  return { ok: failed.length === 0, failed, trashed };
}

/**
 * 提交改动
 * 有暂存改动时只提交暂存部分；没有任何暂存改动时自动 `git add -A`（含未跟踪文件）再提交，
 * 这样面板里只要有变更、填了消息就能直接提交，不必先手动 stage。
 * @param {string} repoRoot
 * @param {string} message
 * @param {{ amend?: boolean }} [options]
 */
export async function commitChanges(repoRoot, message, options = {}) {
  const msg = String(message || '').trim();
  if (!msg) return { ok: false, error: 'empty_message' };
  if (msg.length > 5000) return { ok: false, error: 'message_too_long' };
  // amend 不自动暂存：避免把无关的工作区改动裹进上一次提交
  if (!options.amend) {
    // diff --cached --quiet：退出码 0 = 无暂存改动，1 = 有暂存改动（此时 ok=false）
    const staged = await runGit(['diff', '--cached', '--quiet'], repoRoot, { timeoutMs: 15000 });
    if (staged.ok) {
      const add = await runGit(['add', '-A'], repoRoot, { timeoutMs: 60000 });
      if (!add.ok) {
        return {
          ok: false,
          stdout: add.stdout,
          stderr: add.stderr,
          error: add.stderr || add.stdout || 'git add failed',
        };
      }
    }
  }
  const args = options.amend ? ['commit', '--amend', '-m', msg] : ['commit', '-m', msg];
  const res = await runGit(args, repoRoot, { timeoutMs: 60000 });
  return {
    ok: res.ok,
    stdout: res.stdout,
    stderr: res.stderr,
    error: res.ok ? null : (res.stderr || res.stdout || 'git commit failed'),
  };
}

/**
 * 保存当前改动到 stash（包含未跟踪文件）
 * @param {string} repoRoot
 * @param {string} [message]
 */
export async function stashSave(repoRoot, message) {
  const msg = String(message || '').trim();
  const args = ['stash', 'push', '-u'];
  if (msg) args.push('-m', msg);
  const res = await runGit(args, repoRoot, { timeoutMs: 60000 });
  return {
    ok: res.ok,
    stdout: res.stdout,
    stderr: res.stderr,
    error: res.ok ? null : (res.stderr || res.stdout || 'git stash failed'),
  };
}

/**
 * 解析 stash list 输出（0x1F 分隔）
 * @param {string} output
 */
export function parseStashOutput(output) {
  return String(output || '')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [ref, timestamp, subject] = line.split('\x1f');
      return {
        ref: ref || '',
        timestamp: Number(timestamp) || 0,
        subject: subject || '',
      };
    })
    .filter(item => /^stash@\{\d+\}$/.test(item.ref));
}

/**
 * stash 列表
 */
export async function getStashes(repoRoot) {
  const res = await runGit(['stash', 'list', '--format=%gd\x1f%ct\x1f%gs'], repoRoot);
  if (!res.ok) return { error: res.stderr || 'git stash list failed' };
  return { stashes: parseStashOutput(res.stdout) };
}

function isValidStashRef(ref) {
  return typeof ref === 'string' && /^stash@\{\d+\}$/.test(ref);
}

/**
 * 应用 / 弹出 / 删除指定 stash
 * @param {string} repoRoot
 * @param {'apply'|'pop'|'drop'} action
 * @param {string} ref
 */
export async function runStashAction(repoRoot, action, ref) {
  if (!['apply', 'pop', 'drop'].includes(action) || !isValidStashRef(ref)) {
    return { ok: false, code: 'invalid_stash', error: 'invalid stash reference' };
  }
  const res = await runGit(['stash', action, ref], repoRoot, { timeoutMs: 60000 });
  return {
    ok: res.ok,
    stdout: res.stdout,
    stderr: res.stderr,
    error: res.ok ? null : (res.stderr || res.stdout || `git stash ${action} failed`),
  };
}

/**
 * 查看指定 stash 的补丁内容
 * @param {string} repoRoot
 * @param {string} ref
 */
export async function getStashDiff(repoRoot, ref) {
  if (!isValidStashRef(ref)) {
    return { error: 'invalid stash reference' };
  }
  const res = await runGit(['stash', 'show', '-p', '--no-color', ref], repoRoot, { timeoutMs: 30000 });
  if (!res.ok) return { error: res.stderr || res.stdout || 'git stash show failed' };
  return { patch: res.stdout, truncated: res.truncated };
}

/**
 * 撤销上一次提交（保留改动到工作区/暂存区）
 */
export async function undoLastCommit(repoRoot) {
  const head = await runGit(['rev-parse', '--verify', 'HEAD'], repoRoot);
  if (!head.ok) return { ok: false, code: 'no_commit', error: 'no commit to undo' };
  const parent = await runGit(['rev-parse', '--verify', 'HEAD~1'], repoRoot);
  if (!parent.ok) return { ok: false, code: 'no_parent', error: 'commit has no parent' };
  const res = await runGit(['reset', '--soft', 'HEAD~1'], repoRoot, { timeoutMs: 30000 });
  return {
    ok: res.ok,
    stderr: res.stderr,
    error: res.ok ? null : (res.stderr || res.stdout || 'git reset failed'),
  };
}

/**
 * 丢弃所有已跟踪文件的改动（暂存 + 未暂存）
 */
export async function discardAllChanges(repoRoot) {
  const head = await runGit(['rev-parse', '--verify', 'HEAD'], repoRoot);
  if (!head.ok) return { ok: false, code: 'no_commit', error: 'no commit yet' };
  const res = await runGit(['reset', '--hard', 'HEAD'], repoRoot, { timeoutMs: 30000 });
  return {
    ok: res.ok,
    stderr: res.stderr,
    error: res.ok ? null : (res.stderr || res.stdout || 'git reset --hard failed'),
  };
}

/**
 * 清理未跟踪文件（移入回收站，不直接删除）
 */
export async function cleanUntrackedFiles(repoRoot, tFn) {
  const res = await runGit(['status', '--porcelain=v1', '-z', '-uall'], repoRoot);
  if (!res.ok) return { ok: false, error: res.stderr || 'git status failed' };
  const untracked = parsePorcelainZ(res.stdout)
    .filter(entry => entry.x === '?' && entry.y === '?')
    .map(entry => entry.path);
  const paths = untracked.slice(0, MAX_PATHS_PER_ACTION);
  const result = await discardPaths(repoRoot, paths, tFn);
  return {
    ...result,
    total: untracked.length,
    truncated: untracked.length > paths.length,
  };
}

/**
 * 解析 `git log --pretty=format:%H%x1f%h%x1f%an%x1f%at%x1f%s%x1f%D%x1e` 的输出
 * @param {string} output
 */
export function parseLogOutput(output) {
  return String(output || '')
    .split('\x1e')
    .map(record => record.replace(/^\n+/, ''))
    .filter(Boolean)
    .map((record) => {
      const [hash, shortHash, author, timestamp, subject, refs, parents, signature] = record.split('\x1f');
      if (!hash || !shortHash) return null;
      return {
        hash,
        shortHash,
        author: author || '',
        timestamp: Number(timestamp) || 0,
        subject: subject || '',
        refs: refs || '',
        parents: parents ? parents.split(' ').filter(Boolean) : [],
        signature: signature || 'N',
      };
    })
    .filter(Boolean);
}

/**
 * 转义正则表达式中的特殊字符（用于 --author 精确匹配）
 * @param {string} value
 */
function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 读取提交历史（仓库级，不做工作目录范围过滤，与常见 IDE 行为一致）
 * @param {string} repoRoot
 * @param {number} [limit]
 * @param {{ query?: string, branch?: string, since?: string, until?: string, author?: string, graph?: boolean }} [options]
 *   query 非空时按提交信息/作者/哈希过滤（最多扫描 SEARCH_SCAN_LIMIT 条，此时不绘制拓扑图）
 */
export async function getLog(repoRoot, limit, options = {}) {
  const max = Math.max(1, Math.min(MAX_LOG_LIMIT, Number(limit) || DEFAULT_LOG_LIMIT));
  const query = String(options.query || '').trim();
  const branch = String(options.branch || '').trim();
  const since = String(options.since || '').trim();
  const until = String(options.until || '').trim();
  const author = String(options.author || '').trim();
  const all = !!options.all;
  // 关键字过滤是取出后再筛，拓扑线会错位，因此搜索时不画图
  const withGraph = options.graph !== false && !query;
  // 非搜索场景多取一条用于判断是否还有更早的提交
  const scanLimit = query
    ? Math.max(max, SEARCH_SCAN_LIMIT)
    : Math.min(MAX_LOG_LIMIT, max + 1);
  const format = `${['%H', '%h', '%an', '%at', '%s', '%D', '%P', '%G?'].join('%x1f')}%x1e`;
  const args = [
    '--no-optional-locks', '-c', 'core.quotepath=false',
    'log', `--max-count=${scanLimit}`, `--pretty=format:${format}`,
  ];
  // 拓扑图由前端根据 %P 父子关系自行布局，这里只保证提交顺序稳定
  if (withGraph) args.push('--date-order');
  if (since) args.push(`--since=${since}`);
  if (until) args.push(`--until=${until}`);
  if (author) {
    if (author.length > 200 || /[\r\n]/.test(author)) {
      return { error: 'invalid author' };
    }
    // 作者行格式为 "Name <email>"；git 使用基础正则，锚定开头并带上空格避免子串误匹配
    args.push(`--author=^${escapeRegExp(author)} <`);
  }
  if (branch) {
    // 以 - 开头会被 git 当成选项，必须先拒绝，再做普通字符校验
    if (branch.startsWith('-') || !/^[A-Za-z0-9._/-]+$/.test(branch)) {
      return { error: 'invalid branch name' };
    }
    args.push(branch);
  } else if (all) {
    args.push('--all');
  }
  args.push('--');
  const res = await runGit(args, repoRoot);
  if (!res.ok) {
    // 尚无提交的空仓库不是错误
    if (/does not have any commits yet|unknown revision|bad revision/i.test(res.stderr)) {
      return { commits: [], truncated: false, graph: false, hasMore: false };
    }
    return { error: res.stderr || res.stdout || 'git log failed' };
  }
  let commits = parseLogOutput(res.stdout);
  let hasMore = false;
  if (query) {
    const needle = query.toLowerCase();
    commits = commits
      .filter(commit => `${commit.subject}\n${commit.author}\n${commit.shortHash}\n${commit.hash}`.toLowerCase().includes(needle))
      .slice(0, max);
  } else if (commits.length > max) {
    commits = commits.slice(0, max);
    hasMore = true;
  }
  return { commits, truncated: res.truncated, graph: withGraph, hasMore };
}

/**
 * 历史中出现过的作者（去重，最多 50 个）
 * @param {string} repoRoot
 */
export async function getLogAuthors(repoRoot) {
  const res = await runGit([
    '--no-optional-locks', '-c', 'core.quotepath=false',
    'log', '--format=%an', '--max-count=2000',
  ], repoRoot);
  if (!res.ok) {
    if (/does not have any commits yet|bad revision/i.test(res.stderr)) {
      return { authors: [] };
    }
    return { error: res.stderr || 'git log failed' };
  }
  const seen = new Set();
  const authors = [];
  for (const raw of res.stdout.split('\n')) {
    const name = raw.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    authors.push(name);
    if (authors.length >= 50) break;
  }
  return { authors };
}

/**
 * 解析 `git reflog --format=%H%x1f%h%x1f%gd%x1f%gs` 输出
 * @param {string} output
 */
export function parseReflogOutput(output) {
  return String(output || '')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash, shortHash, selector, subject] = line.split('\x1f');
      if (!hash) return null;
      return {
        hash,
        shortHash: shortHash || hash.slice(0, 7),
        selector: selector || '',
        subject: subject || '',
      };
    })
    .filter(Boolean);
}

/**
 * 读取 reflog（HEAD 的最近操作记录），用于误操作后的找回
 * @param {string} repoRoot
 * @param {number} [limit]
 */
export async function getReflog(repoRoot, limit = 50) {
  const max = Math.max(1, Math.min(200, Number(limit) || 50));
  const res = await runGit([
    '--no-optional-locks', '-c', 'core.quotepath=false',
    'reflog', `--max-count=${max}`, '--format=%H%x1f%h%x1f%gd%x1f%gs',
  ], repoRoot);
  if (!res.ok) {
    if (/does not have any commits yet|not a git repository|bad revision/i.test(res.stderr)) {
      return { entries: [] };
    }
    return { error: res.stderr || 'git reflog failed' };
  }
  return { entries: parseReflogOutput(res.stdout) };
}

/**
 * 单个文件的提交历史（跟随重命名）
 * @param {string} repoRoot
 * @param {string} rawPath 仓库内相对路径
 * @param {number} [limit]
 */
export async function getFileHistory(repoRoot, rawPath, limit = DEFAULT_LOG_LIMIT) {
  const normalized = normalizeRelPath(repoRoot, rawPath);
  if (normalized.error) return { error: 'invalid path', code: 'invalid_path' };
  const max = Math.max(1, Math.min(MAX_LOG_LIMIT, Number(limit) || DEFAULT_LOG_LIMIT));
  const format = ['%H', '%h', '%an', '%at', '%s', '%D'].join('%x1f') + '%x1e';
  const res = await runGit([
    '--no-optional-locks', '-c', 'core.quotepath=false',
    'log', `--max-count=${max}`, `--pretty=format:${format}`, '--follow', '--', normalized.rel,
  ], repoRoot);
  if (!res.ok) return { error: res.stderr || 'git log failed' };
  return { commits: parseLogOutput(res.stdout), truncated: res.truncated };
}

/**
 * 解析 git blame --line-porcelain 输出
 * @param {string} output
 */
export function parseBlamePorcelain(output) {
  const lines = String(output || '').split('\n');
  const result = [];
  let current = null;
  for (const line of lines) {
    const header = /^([0-9a-f]{4,40}) \d+ (\d+)(?: \d+)?$/.exec(line);
    if (header) {
      current = { hash: header[1], line: Number(header[2]), author: '', timestamp: 0, content: '' };
      result.push(current);
      continue;
    }
    if (!current) continue;
    if (line.startsWith('author ')) current.author = line.slice(7);
    else if (line.startsWith('author-time ')) current.timestamp = Number(line.slice(12)) || 0;
    else if (line.startsWith('\t')) current.content = line.slice(1);
  }
  return result;
}

/**
 * 逐行作者（blame），最多返回 BLAME_LINE_LIMIT 行
 * @param {string} repoRoot
 * @param {string} rawPath
 */
export async function getBlame(repoRoot, rawPath) {
  const normalized = normalizeRelPath(repoRoot, rawPath);
  if (normalized.error) return { error: 'invalid path', code: 'invalid_path' };
  const res = await runGit(['blame', '--line-porcelain', '--', normalized.rel], repoRoot, { timeoutMs: 30000 });
  if (!res.ok) return { error: res.stderr || 'git blame failed' };
  const all = parseBlamePorcelain(res.stdout);
  return {
    lines: all.slice(0, BLAME_LINE_LIMIT),
    truncated: res.truncated || all.length > BLAME_LINE_LIMIT,
  };
}

/**
 * 把忽略规则追加到仓库根目录的 .gitignore（已存在则不重复写入）
 * @param {string} repoRoot
 * @param {string} pattern
 */
export async function addToGitignore(repoRoot, pattern) {
  const value = typeof pattern === 'string' ? pattern.trim() : '';
  if (!value || value.length > 500 || /[\r\n]/.test(value)) {
    return { ok: false, code: 'invalid_pattern', error: 'invalid pattern' };
  }
  const filePath = join(repoRoot, '.gitignore');
  let existing = '';
  try {
    existing = readFileSync(filePath, 'utf8');
  } catch {
    existing = '';
  }
  const lines = existing.split(/\r?\n/).map(line => line.trim());
  if (lines.includes(value)) return { ok: true, added: false, pattern: value };
  const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
  try {
    writeFileSync(filePath, `${existing}${prefix}${value}\n`, 'utf8');
  } catch (err) {
    return { ok: false, code: 'failed', error: err.message };
  }
  return { ok: true, added: true, pattern: value };
}

/**
 * 仓库配置的远程名称列表 + 各远程的地址（urls: { name: url }）
 * @param {string} repoRoot
 */
export async function getRemotes(repoRoot) {
  const res = await runGit(['remote'], repoRoot, { timeoutMs: 5000 });
  if (!res.ok) return { error: res.stderr || 'git remote failed' };
  const remotes = res.stdout.split('\n').map(item => item.trim()).filter(Boolean);

  // 地址单独取一次：`git remote` 只给名称，`remote -v` 才能拿到 URL
  const urls = {};
  const verbose = await runGit(['remote', '-v'], repoRoot, { timeoutMs: 5000 });
  if (verbose.ok) {
    for (const line of verbose.stdout.split('\n')) {
      const match = /^(\S+)\s+(\S+)\s+\((fetch|push)\)$/.exec(line.trim());
      if (!match) continue;
      const [, name, url, kind] = match;
      // 同一远程 fetch/push 地址可能不同，界面统一展示 fetch 地址
      if (!urls[name] || kind === 'fetch') urls[name] = url;
    }
  }
  return { remotes, urls };
}

/**
 * 读取仓库根目录 .gitignore 的规则（跳过空行与注释）
 * @param {string} repoRoot
 */
export async function getGitignore(repoRoot) {
  const filePath = join(repoRoot, '.gitignore');
  let text = '';
  let exists = false;
  try {
    text = readFileSync(filePath, 'utf8');
    exists = true;
  } catch {
    exists = false;
  }
  const rules = text.split(/\r?\n/)
    .map((line, index) => ({ line: index + 1, text: line }))
    .filter(item => item.text.trim() && !item.text.trim().startsWith('#'));
  return { exists, rules, content: text };
}

/**
 * 整体保存 .gitignore 内容（原始文本编辑）
 * @param {string} repoRoot
 * @param {string} content
 */
export async function saveGitignore(repoRoot, content) {
  if (typeof content !== 'string' || content.length > 1024 * 1024 || content.includes('\0')) {
    return { ok: false, code: 'invalid_content', error: 'invalid content' };
  }
  const filePath = join(repoRoot, '.gitignore');
  // 先写临时文件再 rename，避免写入中断把 .gitignore 截断成空文件
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(tempPath, content, 'utf8');
    renameSync(tempPath, filePath);
  } catch (err) {
    try {
      if (existsSync(tempPath)) unlinkSync(tempPath);
    } catch {
      // 清理临时文件失败不影响错误返回
    }
    return { ok: false, code: 'failed', error: err.message };
  }
  return { ok: true };
}

/**
 * 解析 `.git/info/exclude` 的实际路径（兼容 worktree / submodule）
 * @param {string} repoRoot
 */
async function resolveExcludePath(repoRoot) {
  const res = await runGit(['rev-parse', '--git-path', 'info/exclude'], repoRoot);
  if (!res.ok || !res.stdout.trim()) return null;
  return resolve(repoRoot, res.stdout.trim());
}

/**
 * 读取本地私有忽略文件 `.git/info/exclude`
 * @param {string} repoRoot
 */
export async function getInfoExclude(repoRoot) {
  const filePath = await resolveExcludePath(repoRoot);
  if (!filePath) return { error: 'cannot resolve .git/info/exclude' };
  if (!existsSync(filePath)) return { exists: false, content: '' };
  try {
    return { exists: true, content: readFileSync(filePath, 'utf8') };
  } catch (err) {
    return { error: err.message };
  }
}

/**
 * 保存 `.git/info/exclude`
 * @param {string} repoRoot
 * @param {string} content
 */
export async function saveInfoExclude(repoRoot, content) {
  if (typeof content !== 'string' || content.length > 1024 * 1024 || content.includes('\0')) {
    return { ok: false, code: 'invalid_content', error: 'invalid content' };
  }
  const filePath = await resolveExcludePath(repoRoot);
  if (!filePath) return { ok: false, code: 'failed', error: 'cannot resolve .git/info/exclude' };
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, content, 'utf8');
  } catch (err) {
    return { ok: false, code: 'failed', error: err.message };
  }
  return { ok: true };
}

/**
 * 删除 .gitignore 中指定行号的规则
 * @param {string} repoRoot
 * @param {number} lineNumber 1 基行号
 */
export async function removeGitignoreRule(repoRoot, lineNumber) {
  const target = Number(lineNumber);
  if (!Number.isInteger(target) || target < 1 || target > 100000) {
    return { ok: false, code: 'invalid_line', error: 'invalid line' };
  }
  const filePath = join(repoRoot, '.gitignore');
  let existing = '';
  try {
    existing = readFileSync(filePath, 'utf8');
  } catch {
    return { ok: false, code: 'not_found', error: 'not found' };
  }
  const lines = existing.split(/\r?\n/);
  if (target > lines.length) {
    return { ok: false, code: 'invalid_line', error: 'invalid line' };
  }
  const removed = lines[target - 1];
  lines.splice(target - 1, 1);
  let next = lines.join('\n');
  // 保留原文件结尾换行习惯
  if (existing.endsWith('\n') && !next.endsWith('\n')) next += '\n';
  try {
    writeFileSync(filePath, next, 'utf8');
  } catch (err) {
    return { ok: false, code: 'failed', error: err.message };
  }
  return { ok: true, removed };
}

/**
 * 解析 `git worktree list --porcelain` 输出
 * @param {string} output
 */
export function parseWorktreePorcelain(output) {
  const blocks = String(output || '').split(/\n\s*\n/);
  const result = [];
  for (const block of blocks) {
    const lines = block.split('\n').filter(Boolean);
    if (lines.length === 0) continue;
    const item = {
      path: '',
      head: '',
      branch: '',
      detached: false,
      bare: false,
      locked: false,
      lockReason: '',
      prunable: false,
    };
    for (const line of lines) {
      const [key, ...rest] = line.split(' ');
      const value = rest.join(' ');
      if (key === 'worktree') item.path = value;
      else if (key === 'HEAD') item.head = value;
      else if (key === 'branch') item.branch = value.replace(/^refs\/heads\//, '');
      else if (key === 'detached') item.detached = true;
      else if (key === 'bare') item.bare = true;
      else if (key === 'locked') {
        item.locked = true;
        item.lockReason = value || '';
      } else if (key === 'prunable') item.prunable = true;
    }
    if (!item.path) continue;
    item.name = basename(item.path) || item.path;
    result.push(item);
  }
  // 第一个条目是主工作区
  result.forEach((item, index) => { item.main = index === 0; });
  return result;
}

/**
 * 工作区列表
 * @param {string} repoRoot
 */
export async function getWorktrees(repoRoot) {
  const res = await runGit(['worktree', 'list', '--porcelain'], repoRoot, { timeoutMs: 10000 });
  if (!res.ok) return { error: res.stderr || 'git worktree list failed' };
  return { worktrees: parseWorktreePorcelain(res.stdout) };
}

/**
 * 在已注册的工作区中查找目标路径
 * @param {string} repoRoot
 * @param {string} rawPath
 */
async function resolveWorktree(repoRoot, rawPath) {
  const checked = validateWorktreePath(repoRoot, rawPath);
  if (checked.code) return { code: checked.code };
  const list = await getWorktrees(repoRoot);
  if (list.error) return { code: 'failed', error: list.error };
  const target = list.worktrees.find(item => samePath(safeRealpath(item.path), safeRealpath(checked.path)));
  if (!target) return { code: 'not_found' };
  return { target };
}

/**
 * 锁定 / 解锁工作区
 * @param {string} repoRoot
 * @param {string} rawPath
 * @param {boolean} locked
 * @param {string} [reason] 锁定原因（仅锁定时使用）
 */
export async function setWorktreeLocked(repoRoot, rawPath, locked, reason) {
  const resolved = await resolveWorktree(repoRoot, rawPath);
  if (resolved.code) return { ok: false, code: resolved.code, error: resolved.error };
  const target = resolved.target;
  if (target.main) return { ok: false, code: 'main' };
  if (locked && target.locked) return { ok: false, code: 'already_locked' };
  if (!locked && !target.locked) return { ok: false, code: 'not_locked' };
  const args = ['worktree', locked ? 'lock' : 'unlock'];
  if (locked) {
    const text = typeof reason === 'string' ? reason.trim() : '';
    if (text.length > 200 || /[\r\n\0]/.test(text)) {
      return { ok: false, code: 'invalid_reason', error: 'invalid reason' };
    }
    if (text) args.push('--reason', text);
  }
  args.push(target.path);
  const res = await runGit(args, repoRoot, { timeoutMs: 10000 });
  if (!res.ok) {
    return { ok: false, code: 'failed', error: res.stderr || res.stdout || 'git worktree lock failed' };
  }
  return { ok: true, path: target.path, locked: !!locked };
}

/**
 * 校验工作区路径：必须为绝对路径，且不能位于主仓库内部
 * @param {string} repoRoot
 * @param {string} rawPath
 */
function validateWorktreePath(repoRoot, rawPath) {
  const value = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (!value || value.length > 4000 || /[\r\n\0]/.test(value) || !isAbsolute(value)) {
    return { code: 'invalid_path' };
  }
  const resolved = resolve(value);
  if (isInside(repoRoot, resolved)) return { code: 'inside_repo' };
  return { path: resolved };
}

/**
 * 新增工作区
 * @param {string} repoRoot
 * @param {string} targetPath 工作区绝对路径
 * @param {{ ref?: string, branch?: string }} [options] branch 非空时创建并检出该分支
 */
export async function addWorktree(repoRoot, targetPath, options = {}) {
  const checked = validateWorktreePath(repoRoot, targetPath);
  if (checked.code) return { ok: false, code: checked.code };
  const ref = typeof options.ref === 'string' ? options.ref.trim() : '';
  const branch = typeof options.branch === 'string' ? options.branch.trim() : '';
  if (ref && (ref.length > 200 || /[\r\n\0]/.test(ref) || ref.startsWith('-'))) {
    return { ok: false, code: 'invalid_ref' };
  }
  if (branch && !/^[A-Za-z0-9._/-]+$/.test(branch)) {
    return { ok: false, code: 'invalid_name' };
  }
  if (existsSync(checked.path)) {
    let empty = false;
    try {
      empty = statSync(checked.path).isDirectory() && readdirSync(checked.path).length === 0;
    } catch {
      empty = false;
    }
    if (!empty) return { ok: false, code: 'exists' };
  }
  const args = ['worktree', 'add'];
  if (branch) args.push('-b', branch);
  args.push(checked.path);
  if (ref) args.push(ref);
  const res = await runGit(args, repoRoot, { timeoutMs: 60000 });
  if (!res.ok) {
    return { ok: false, code: 'failed', error: res.stderr || res.stdout || 'git worktree add failed' };
  }
  return { ok: true, path: checked.path, branch: branch || '', stdout: res.stdout, stderr: res.stderr };
}

/**
 * 移除工作区（必须已在 worktree list 中，且不是主工作区）
 * @param {string} repoRoot
 * @param {string} targetPath
 * @param {boolean} [force]
 */
export async function removeWorktree(repoRoot, targetPath, force = false) {
  const resolved = await resolveWorktree(repoRoot, targetPath);
  if (resolved.code) return { ok: false, code: resolved.code, error: resolved.error };
  const target = resolved.target;
  if (target.main) return { ok: false, code: 'main' };
  if (target.locked && !force) return { ok: false, code: 'locked', error: 'worktree is locked' };
  const args = ['worktree', 'remove'];
  if (force) args.push('--force');
  // Git 要求移除锁定的工作区时必须给两次 --force
  if (force && target.locked) args.push('--force');
  args.push(target.path);
  const res = await runGit(args, repoRoot, { timeoutMs: 60000 });
  if (!res.ok) {
    return { ok: false, code: 'failed', error: res.stderr || res.stdout || 'git worktree remove failed' };
  }
  return { ok: true, path: target.path };
}

/**
 * 清理已失效的工作区记录
 * @param {string} repoRoot
 */
export async function pruneWorktrees(repoRoot) {
  const res = await runGit(['worktree', 'prune'], repoRoot, { timeoutMs: 30000 });
  if (!res.ok) return { ok: false, error: res.stderr || 'git worktree prune failed' };
  return { ok: true, stdout: res.stdout, stderr: res.stderr };
}

/**
 * 读取单次提交详情（元信息 + 完整 patch）
 * @param {string} repoRoot
 * @param {string} hash
 */
export async function getCommitDetail(repoRoot, hash) {
  if (!/^[0-9a-f]{4,40}$/i.test(String(hash || ''))) {
    return { error: 'invalid_hash' };
  }
  const metaRes = await runGit([
    '--no-optional-locks', '-c', 'core.quotepath=false',
    'show', '--no-patch', '--format=%H%x1f%h%x1f%an%x1f%at%x1f%s%x1f%b', hash,
  ], repoRoot);
  if (!metaRes.ok) return { error: metaRes.stderr || 'commit_not_found' };

  const [fullHash, shortHash, author, timestamp, subject, ...bodyParts] = metaRes.stdout.split('\x1f');
  const body = bodyParts.join('\x1f').trim();

  const diffRes = await runGit([
    '--no-optional-locks', '-c', 'core.quotepath=false',
    'show', '--no-color', '--no-ext-diff', '--format=', '--patch', '--stat', hash,
  ], repoRoot);
  if (!diffRes.ok) return { error: diffRes.stderr || 'git show failed' };

  let diff = diffRes.stdout;
  let truncated = diffRes.truncated;
  if (diff.length > MAX_DIFF_BYTES) {
    diff = diff.slice(0, MAX_DIFF_BYTES);
    truncated = true;
  }

  return {
    hash: fullHash,
    shortHash,
    author: author || '',
    timestamp: Number(timestamp) || 0,
    subject: subject || '',
    body,
    diff,
    truncated,
  };
}

/**
 * 解析 for-each-ref 的分支输出（用 0x1F 分隔字段，避免提交说明里的制表符干扰）
 * @param {string} output
 */
export function parseBranchOutput(output) {
  return String(output || '')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [name, sha, upstream, updatedAt, author, subject] = line.split('\x1f');
      return {
        name: name || '',
        sha: sha || '',
        upstream: upstream || '',
        updatedAt: Number(updatedAt) || 0,
        author: author || '',
        subject: subject || '',
      };
    })
    .filter(branch => branch.name);
}

/**
 * 本地分支列表
 * @param {string} repoRoot
 */
export async function getBranches(repoRoot) {
  const headRes = await runGit(['symbolic-ref', '-q', '--short', 'HEAD'], repoRoot);
  const detached = !headRes.ok;
  const current = detached ? '' : headRes.stdout.trim();

  let headSha = '';
  const shaRes = await runGit(['rev-parse', '--short', 'HEAD'], repoRoot);
  if (shaRes.ok) headSha = shaRes.stdout.trim();

  // 用真实 0x1F 字符分隔；for-each-ref 不支持 %x1f 转义
  const branchFormat = [
    '%(refname:short)',
    '%(objectname:short)',
    '%(upstream:short)',
    '%(committerdate:unix)',
    '%(authorname)',
    '%(subject)',
  ].join('\x1f');
  const refsRes = await runGit([
    'for-each-ref',
    `--format=${branchFormat}`,
    'refs/heads',
  ], repoRoot);
  if (!refsRes.ok) return { error: refsRes.stderr || 'git for-each-ref failed' };

  const branches = parseBranchOutput(refsRes.stdout);

  const remoteInfo = await getRemoteBranches(repoRoot);

  return {
    current,
    detached,
    headSha,
    branches,
    remotes: remoteInfo.remotes || [],
    remotesError: remoteInfo.error || '',
  };
}

/**
 * 解析远程分支输出（字段同本地分支，额外过滤 symbolic refs 如 origin/HEAD）
 * @param {string} output
 */
export function parseRemoteBranchOutput(output) {
  return String(output || '')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [name, sha, updatedAt, author, subject] = line.split('\x1f');
      return {
        name: name || '',
        sha: sha || '',
        updatedAt: Number(updatedAt) || 0,
        author: author || '',
        subject: subject || '',
      };
    })
    .filter(item => item.name && !item.name.endsWith('/HEAD'));
}

/**
 * 远程分支列表（refs/remotes）
 * @param {string} repoRoot
 */
export async function getRemoteBranches(repoRoot) {
  const format = [
    '%(refname:short)',
    '%(objectname:short)',
    '%(committerdate:unix)',
    '%(authorname)',
    '%(subject)',
  ].join('\x1f');
  const res = await runGit([
    'for-each-ref',
    '--sort=-committerdate',
    `--format=${format}`,
    'refs/remotes',
  ], repoRoot);
  if (!res.ok) return { error: res.stderr || 'git for-each-ref failed' };
  const all = parseRemoteBranchOutput(res.stdout);
  return {
    remotes: all.slice(0, REMOTE_BRANCH_LIMIT),
    truncated: all.length > REMOTE_BRANCH_LIMIT,
  };
}

/**
 * 远程操作：fetch / pull / push
 * - fetch：抓取全部远程并清理失效引用
 * - pull：支持 ff-only（默认）/ merge / rebase
 * - push：支持 force-with-lease、指定远程与分支、设置上游；没有上游时自动 Publish
 * @param {string} repoRoot
 * @param {'fetch'|'pull'|'push'} action
 * @param {{ strategy?: 'ff-only'|'merge'|'rebase', forceWithLease?: boolean, remote?: string, branch?: string, setUpstream?: boolean }} [options]
 */
export async function runRemoteGit(repoRoot, action, options = {}) {
  if (!['fetch', 'pull', 'push'].includes(action)) {
    return { ok: false, code: 'unsupported', stderr: `unsupported action: ${action}` };
  }

  let args;
  let published = false;

  if (action === 'fetch') {
    args = ['fetch', '--all', '--prune'];
  } else {
    const upstream = await runGit(
      ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'],
      repoRoot,
    );

    if (action === 'pull') {
      if (!upstream.ok) return { ok: false, code: 'no_upstream', stderr: upstream.stderr.trim() };
      const strategy = options.strategy === 'merge'
        ? 'merge'
        : (options.strategy === 'rebase' ? 'rebase' : 'ff-only');
      args = ['pull', strategy === 'merge' ? '--no-rebase' : `--${strategy}`];
    } else if (options.remote) {
      // 推送到指定远程/分支（可选设置上游）
      const remote = String(options.remote).trim();
      if (!/^[A-Za-z0-9._-]+$/.test(remote)) {
        return { ok: false, code: 'invalid_remote', stderr: '' };
      }
      const branchRes = await runGit(['symbolic-ref', '--short', 'HEAD'], repoRoot);
      const local = branchRes.ok ? branchRes.stdout.trim() : '';
      const remoteBranch = String(options.branch || local).trim();
      if (!local || !remoteBranch) {
        return { ok: false, code: 'detached_head', stderr: '' };
      }
      if (!/^[A-Za-z0-9._/-]+$/.test(remoteBranch)) {
        return { ok: false, code: 'invalid_branch', stderr: '' };
      }
      args = ['push'];
      if (options.setUpstream) args.push('-u');
      if (options.forceWithLease) args.push('--force-with-lease');
      args.push(remote, `${local}:${remoteBranch}`);
    } else if (upstream.ok) {
      args = options.forceWithLease ? ['push', '--force-with-lease'] : ['push'];
    } else {
      // 新分支还没有上游：推送到默认远程并建立追踪关系（等价于 IDE 的 Publish Branch）
      const branchRes = await runGit(['symbolic-ref', '--short', 'HEAD'], repoRoot);
      const branch = branchRes.ok ? branchRes.stdout.trim() : '';
      if (!branch) return { ok: false, code: 'detached_head', stderr: '' };
      const remoteRes = await runGit(['remote'], repoRoot);
      if (!remoteRes.ok) return { ok: false, code: 'no_remote', stderr: '' };
      const remotes = remoteRes.stdout.split('\n').map(item => item.trim()).filter(Boolean);
      const remote = remotes.includes('origin') ? 'origin' : remotes[0];
      if (!remote || !/^[A-Za-z0-9._-]+$/.test(remote)) {
        return { ok: false, code: 'no_remote', stderr: '' };
      }
      args = ['push'];
      if (options.forceWithLease) args.push('--force-with-lease');
      args.push('-u', remote, branch);
      published = true;
    }
  }

  const result = await runGit(args, repoRoot, { timeoutMs: REMOTE_TIMEOUT_MS });
  if (result.timedOut) {
    return { ok: false, code: 'timeout', stderr: result.stderr };
  }
  return {
    ok: result.ok,
    code: result.ok ? 0 : result.code,
    stdout: result.stdout,
    stderr: result.stderr,
    published,
  };
}

/**
 * 切换到本地分支（只允许本地已有分支，绝不强制覆盖工作区）
 * @param {string} repoRoot
 * @param {string} branch
 */
export async function checkoutBranch(repoRoot, branch) {
  if (!branch || typeof branch !== 'string' || branch.startsWith('-')) {
    return { ok: false, code: 'branch_not_found', error: 'branch_not_found' };
  }
  const info = await getBranches(repoRoot);
  if (info.error) return { ok: false, error: info.error };
  const target = info.branches.find(item => item.name === branch);
  if (!target) return { ok: false, code: 'branch_not_found', error: 'branch_not_found' };
  if (!info.detached && info.current === branch) return { ok: true, branch };

  const res = await runGit(['checkout', '--no-guess', target.name], repoRoot, { timeoutMs: 30000 });
  if (!res.ok) {
    return { ok: false, code: 'checkout_failed', error: res.stderr || res.stdout || 'git checkout failed' };
  }
  return { ok: true, branch: target.name };
}

/**
 * 从当前 HEAD 创建并切换到新分支
 * @param {string} repoRoot
 * @param {string} name
 */
export async function createBranch(repoRoot, name) {
  const branch = typeof name === 'string' ? name.trim() : '';
  if (!branch || branch.startsWith('-')) {
    return { ok: false, code: 'invalid_name', error: 'invalid branch name' };
  }
  const check = await runGit(['check-ref-format', '--branch', branch], repoRoot);
  if (!check.ok) {
    return { ok: false, code: 'invalid_name', error: check.stderr.trim() || check.stdout.trim() };
  }
  const exists = await runGit(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], repoRoot);
  if (exists.ok) {
    return { ok: false, code: 'exists', error: 'branch already exists' };
  }
  const res = await runGit(['checkout', '-b', branch], repoRoot, { timeoutMs: 30000 });
  if (!res.ok) {
    return { ok: false, code: 'create_failed', error: res.stderr || res.stdout || 'git checkout -b failed' };
  }
  return { ok: true, branch };
}

/**
 * 签出远程分支：本地已存在同名分支则直接切换，否则创建本地跟踪分支
 * @param {string} repoRoot
 * @param {string} remoteRef 形如 origin/feature-x
 */
export async function checkoutRemoteBranch(repoRoot, remoteRef) {
  const ref = typeof remoteRef === 'string' ? remoteRef.trim() : '';
  if (!ref || ref.startsWith('-') || /\s/.test(ref)) {
    return { ok: false, code: 'not_found', error: 'invalid remote ref' };
  }
  const remoteRes = await runGit(['remote'], repoRoot);
  const remotes = remoteRes.ok
    ? remoteRes.stdout.split('\n').map(item => item.trim()).filter(Boolean)
    : [];
  const remote = remotes.find(item => ref.startsWith(`${item}/`));
  if (!remote) return { ok: false, code: 'not_found', error: 'remote branch not found' };

  const verify = await runGit(['rev-parse', '--verify', '--quiet', `refs/remotes/${ref}`], repoRoot);
  if (!verify.ok) return { ok: false, code: 'not_found', error: 'remote branch not found' };

  const local = ref.slice(remote.length + 1);
  if (!local || local.startsWith('-')) {
    return { ok: false, code: 'invalid_name', error: 'invalid branch name' };
  }
  const check = await runGit(['check-ref-format', '--branch', local], repoRoot);
  if (!check.ok) {
    return { ok: false, code: 'invalid_name', error: check.stderr.trim() || check.stdout.trim() };
  }

  const existing = await runGit(['show-ref', '--verify', '--quiet', `refs/heads/${local}`], repoRoot);
  if (existing.ok) return checkoutBranch(repoRoot, local);

  const res = await runGit(['checkout', '-b', local, '--track', ref], repoRoot, { timeoutMs: 30000 });
  if (!res.ok) {
    return { ok: false, code: 'checkout_failed', error: res.stderr || res.stdout || 'git checkout failed' };
  }
  return { ok: true, branch: local };
}

/**
 * 校验新分支名是否合法
 * @param {string} repoRoot
 * @param {string} name
 */
async function validateBranchName(repoRoot, name) {
  const branch = typeof name === 'string' ? name.trim() : '';
  if (!branch || branch.startsWith('-') || /\s/.test(branch)) {
    return { ok: false, error: 'invalid branch name' };
  }
  const res = await runGit(['check-ref-format', '--branch', branch], repoRoot);
  return { ok: res.ok, error: res.stderr.trim() || res.stdout.trim() };
}

/**
 * 删除本地分支（默认 -d，force 时 -D）
 * @param {string} repoRoot
 * @param {string} name
 * @param {{ force?: boolean }} [options]
 */
export async function deleteBranch(repoRoot, name, options = {}) {
  const branch = typeof name === 'string' ? name.trim() : '';
  if (!branch || branch.startsWith('-')) {
    return { ok: false, code: 'invalid_name', error: 'invalid branch name' };
  }
  const info = await getBranches(repoRoot);
  if (info.error) return { ok: false, code: 'failed', error: info.error };
  if (!info.detached && info.current === branch) {
    return { ok: false, code: 'current_branch', error: 'cannot delete current branch' };
  }
  if (!info.branches.some(item => item.name === branch)) {
    return { ok: false, code: 'not_found', error: 'branch not found' };
  }
  const res = await runGit(['branch', options.force ? '-D' : '-d', branch], repoRoot, { timeoutMs: 30000 });
  if (!res.ok) {
    const text = `${res.stderr}\n${res.stdout}`.trim();
    const notMerged = /not fully merged/i.test(text);
    return { ok: false, code: notMerged ? 'not_merged' : 'failed', error: text || 'git branch -d failed' };
  }
  return { ok: true, branch };
}

/**
 * 重命名本地分支
 * @param {string} repoRoot
 * @param {string} name 旧分支名
 * @param {string} newName 新分支名
 */
export async function renameBranch(repoRoot, name, newName) {
  const branch = typeof name === 'string' ? name.trim() : '';
  if (!branch || branch.startsWith('-')) {
    return { ok: false, code: 'invalid_name', error: 'invalid branch name' };
  }
  const check = await validateBranchName(repoRoot, newName);
  if (!check.ok) return { ok: false, code: 'invalid_name', error: check.error };
  const target = newName.trim();

  const info = await getBranches(repoRoot);
  if (info.error) return { ok: false, code: 'failed', error: info.error };
  if (!info.branches.some(item => item.name === branch)) {
    return { ok: false, code: 'not_found', error: 'branch not found' };
  }
  if (info.branches.some(item => item.name === target)) {
    return { ok: false, code: 'exists', error: 'branch already exists' };
  }
  const res = await runGit(['branch', '-m', branch, target], repoRoot, { timeoutMs: 30000 });
  if (!res.ok) {
    return { ok: false, code: 'failed', error: res.stderr || res.stdout || 'git branch -m failed' };
  }
  return { ok: true, branch: target, oldName: branch };
}

/**
 * 把指定分支合并到当前分支
 * @param {string} repoRoot
 * @param {string} name
 * @param {{ noFf?: boolean, squash?: boolean }} [options]
 */
export async function mergeBranch(repoRoot, name, options = {}) {
  const branch = typeof name === 'string' ? name.trim() : '';
  if (!branch || branch.startsWith('-')) {
    return { ok: false, code: 'invalid_name', error: 'invalid branch name' };
  }
  const info = await getBranches(repoRoot);
  if (info.error) return { ok: false, code: 'failed', error: info.error };
  // 本地分支和远程跟踪分支（如 origin/dev）都可以合并到当前分支
  const isLocal = info.branches.some(item => item.name === branch);
  const isRemote = (info.remotes || []).some(item => item.name === branch);
  if (!isLocal && !isRemote) {
    return { ok: false, code: 'not_found', error: 'branch not found' };
  }
  if (info.detached) return { ok: false, code: 'detached_head', error: 'detached head' };
  if (isLocal && info.current === branch) {
    return { ok: false, code: 'same_branch', error: 'cannot merge current branch' };
  }
  const args = ['merge', '--no-edit'];
  if (options.squash) args.push('--squash');
  else if (options.noFf) args.push('--no-ff');
  args.push(branch);
  const res = await runGit(args, repoRoot, { timeoutMs: 60000 });
  const text = `${res.stdout}\n${res.stderr}`.trim();
  if (!res.ok) {
    const conflict = /CONFLICT|conflict/i.test(text);
    return {
      ok: false,
      code: conflict ? 'conflict' : 'failed',
      error: text || 'git merge failed',
      stdout: res.stdout,
      stderr: res.stderr,
    };
  }
  return { ok: true, stdout: res.stdout, stderr: res.stderr, squashed: !!options.squash };
}

/**
 * 删除远端分支
 * @param {string} repoRoot
 * @param {string} remote
 * @param {string} branch
 */
export async function deleteRemoteBranch(repoRoot, remote, branch) {
  const remoteName = typeof remote === 'string' ? remote.trim() : '';
  const branchName = typeof branch === 'string' ? branch.trim() : '';
  if (!remoteName || !branchName || remoteName.startsWith('-') || branchName.startsWith('-')) {
    return { ok: false, code: 'invalid_name', error: 'invalid remote or branch name' };
  }
  if (!/^[A-Za-z0-9._/-]+$/.test(remoteName) || !/^[A-Za-z0-9._/-]+$/.test(branchName)) {
    return { ok: false, code: 'invalid_name', error: 'invalid remote or branch name' };
  }
  const remotes = await getRemotes(repoRoot);
  if (remotes.error) return { ok: false, code: 'failed', error: remotes.error };
  if (!remotes.remotes.some(item => (typeof item === 'string' ? item : item.name) === remoteName)) {
    return { ok: false, code: 'not_found', error: 'remote not found' };
  }
  const res = await runGit(['push', remoteName, '--delete', branchName], repoRoot, {
    timeoutMs: REMOTE_TIMEOUT_MS,
  });
  if (!res.ok) {
    return {
      ok: false,
      code: 'failed',
      error: (res.stderr || res.stdout || 'git push --delete failed').trim(),
    };
  }
  return { ok: true, stdout: res.stdout, stderr: res.stderr };
}

/**
 * 设置 / 取消本地分支的上游
 * @param {string} repoRoot
 * @param {string} branch
 * @param {string} upstream 形如 origin/main；为空表示取消
 */
export async function setBranchUpstream(repoRoot, branch, upstream) {
  const branchName = typeof branch === 'string' ? branch.trim() : '';
  const upstreamName = typeof upstream === 'string' ? upstream.trim() : '';
  if (!branchName || branchName.startsWith('-')) {
    return { ok: false, code: 'invalid_name', error: 'invalid branch name' };
  }
  if (upstreamName && (!/^[A-Za-z0-9._/-]+$/.test(upstreamName) || upstreamName.startsWith('-'))) {
    return { ok: false, code: 'invalid_name', error: 'invalid upstream name' };
  }
  const info = await getBranches(repoRoot);
  if (info.error) return { ok: false, code: 'failed', error: info.error };
  if (!info.branches.some(item => item.name === branchName)) {
    return { ok: false, code: 'not_found', error: 'branch not found' };
  }
  const args = upstreamName
    ? ['branch', `--set-upstream-to=${upstreamName}`, branchName]
    : ['branch', '--unset-upstream', branchName];
  const res = await runGit(args, repoRoot, { timeoutMs: 30000 });
  if (!res.ok) {
    return {
      ok: false,
      code: 'failed',
      error: (res.stderr || res.stdout || 'git branch upstream failed').trim(),
    };
  }
  return { ok: true, upstream: upstreamName };
}

/**
 * 解析 tag 列表输出（0x1F 分隔）
 * @param {string} output
 */
export function parseTagOutput(output) {
  return String(output || '')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [name, timestamp, subject] = line.split('\x1f');
      return {
        name: name || '',
        timestamp: Number(timestamp) || 0,
        subject: subject || '',
      };
    })
    .filter(tag => tag.name);
}

/**
 * 标签列表
 * @param {string} repoRoot
 */
export async function getTags(repoRoot) {
  const format = ['%(refname:short)', '%(creatordate:unix)', '%(subject)'].join('\x1f');
  const res = await runGit([
    'for-each-ref',
    '--sort=-creatordate',
    `--format=${format}`,
    'refs/tags',
  ], repoRoot);
  if (!res.ok) return { error: res.stderr || 'git for-each-ref failed' };
  const all = parseTagOutput(res.stdout);
  return { tags: all.slice(0, TAG_LIMIT), truncated: all.length > TAG_LIMIT };
}

/**
 * 创建标签（message 非空时创建附注标签）
 * @param {string} repoRoot
 * @param {string} name
 * @param {string} [message]
 */
export async function createTag(repoRoot, name, message) {
  const tag = typeof name === 'string' ? name.trim() : '';
  if (!tag || tag.startsWith('-')) {
    return { ok: false, code: 'invalid_name', error: 'invalid tag name' };
  }
  const check = await runGit(['check-ref-format', `refs/tags/${tag}`], repoRoot);
  if (!check.ok) {
    return { ok: false, code: 'invalid_name', error: check.stderr.trim() || check.stdout.trim() };
  }
  const exists = await runGit(['show-ref', '--verify', '--quiet', `refs/tags/${tag}`], repoRoot);
  if (exists.ok) return { ok: false, code: 'exists', error: 'tag already exists' };

  const msg = String(message || '').trim();
  const args = msg ? ['tag', '-a', tag, '-m', msg] : ['tag', tag];
  const res = await runGit(args, repoRoot, { timeoutMs: 30000 });
  if (!res.ok) {
    return { ok: false, code: 'failed', error: res.stderr || res.stdout || 'git tag failed' };
  }
  return { ok: true, tag };
}

/**
 * 删除本地标签
 * @param {string} repoRoot
 * @param {string} name
 */
export async function deleteTag(repoRoot, name) {
  const tag = typeof name === 'string' ? name.trim() : '';
  if (!tag || tag.startsWith('-')) {
    return { ok: false, code: 'invalid_name', error: 'invalid tag name' };
  }
  const exists = await runGit(['show-ref', '--verify', '--quiet', `refs/tags/${tag}`], repoRoot);
  if (!exists.ok) return { ok: false, code: 'not_found', error: 'tag not found' };
  const res = await runGit(['tag', '-d', tag], repoRoot, { timeoutMs: 30000 });
  if (!res.ok) {
    return { ok: false, code: 'failed', error: res.stderr || res.stdout || 'git tag -d failed' };
  }
  return { ok: true, tag };
}

/**
 * 推送单个标签到远程
 * @param {string} repoRoot
 * @param {string} name
 */
export async function pushTag(repoRoot, name) {
  const tag = typeof name === 'string' ? name.trim() : '';
  if (!tag || tag.startsWith('-')) {
    return { ok: false, code: 'invalid_name', error: 'invalid tag name' };
  }
  const exists = await runGit(['show-ref', '--verify', '--quiet', `refs/tags/${tag}`], repoRoot);
  if (!exists.ok) return { ok: false, code: 'not_found', error: 'tag not found' };

  const remoteRes = await runGit(['remote'], repoRoot);
  const remotes = remoteRes.ok
    ? remoteRes.stdout.split('\n').map(item => item.trim()).filter(Boolean)
    : [];
  const remote = remotes.includes('origin') ? 'origin' : remotes[0];
  if (!remote || !/^[A-Za-z0-9._-]+$/.test(remote)) {
    return { ok: false, code: 'no_remote', error: 'no remote configured' };
  }
  const res = await runGit(['push', remote, `refs/tags/${tag}`], repoRoot, { timeoutMs: REMOTE_TIMEOUT_MS });
  if (res.timedOut) return { ok: false, code: 'timeout', error: res.stderr };
  if (!res.ok) {
    return { ok: false, code: 'failed', error: res.stderr || res.stdout || 'git push tag failed' };
  }
  return { ok: true, tag, remote };
}

function isValidCommitHash(hash) {
  return /^[0-9a-f]{4,40}$/i.test(String(hash || ''));
}

/**
 * 撤销指定提交（生成一个反向提交）
 * @param {string} repoRoot
 * @param {string} hash
 */
export async function revertCommit(repoRoot, hash) {
  if (!isValidCommitHash(hash)) return { ok: false, code: 'invalid_hash', error: 'invalid commit hash' };
  const res = await runGit(['revert', '--no-edit', hash], repoRoot, { timeoutMs: 60000 });
  const text = `${res.stdout}\n${res.stderr}`.trim();
  if (!res.ok) {
    const conflict = /CONFLICT|conflict/i.test(text);
    return { ok: false, code: conflict ? 'conflict' : 'failed', error: text || 'git revert failed' };
  }
  return { ok: true, stdout: res.stdout, stderr: res.stderr };
}

/**
 * 把指定提交 cherry-pick 到当前分支
 * @param {string} repoRoot
 * @param {string} hash
 */
export async function cherryPickCommit(repoRoot, hash) {
  if (!isValidCommitHash(hash)) return { ok: false, code: 'invalid_hash', error: 'invalid commit hash' };
  const res = await runGit(['cherry-pick', hash], repoRoot, { timeoutMs: 60000 });
  const text = `${res.stdout}\n${res.stderr}`.trim();
  if (!res.ok) {
    const conflict = /CONFLICT|conflict/i.test(text);
    return { ok: false, code: conflict ? 'conflict' : 'failed', error: text || 'git cherry-pick failed' };
  }
  return { ok: true, stdout: res.stdout, stderr: res.stderr };
}

const RESET_MODES = new Set(['soft', 'mixed', 'hard']);
const REF_PATTERN = /^[A-Za-z0-9._/-]{1,120}$/;

function isValidRef(value) {
  const ref = String(value || '').trim();
  return !!ref && REF_PATTERN.test(ref) && !ref.startsWith('-');
}

/**
 * 重置当前分支到指定提交
 * @param {string} repoRoot
 * @param {'soft'|'mixed'|'hard'} mode
 * @param {string} [target]
 */
export async function resetTo(repoRoot, mode, target = 'HEAD') {
  if (!RESET_MODES.has(mode)) return { ok: false, code: 'invalid_mode', error: 'invalid reset mode' };
  const ref = String(target || 'HEAD').trim();
  if (!isValidRef(ref)) return { ok: false, code: 'invalid_ref', error: 'invalid ref' };
  const verify = await runGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], repoRoot);
  if (!verify.ok) return { ok: false, code: 'invalid_ref', error: 'ref not found' };
  const res = await runGit(['reset', `--${mode}`, ref], repoRoot, { timeoutMs: 60000 });
  if (!res.ok) {
    return { ok: false, code: 'failed', error: res.stderr || res.stdout || 'git reset failed' };
  }
  const head = await runGit(['rev-parse', '--short', 'HEAD'], repoRoot);
  return { ok: true, mode, target: ref, head: head.ok ? head.stdout.trim() : '' };
}

/**
 * 检出指定提交或标签（分离 HEAD）
 * @param {string} repoRoot
 * @param {string} ref
 */
export async function checkoutDetached(repoRoot, ref) {
  const value = String(ref || '').trim();
  if (!isValidRef(value)) return { ok: false, code: 'invalid_ref', error: 'invalid ref' };
  const verify = await runGit(['rev-parse', '--verify', '--quiet', `${value}^{commit}`], repoRoot);
  if (!verify.ok) return { ok: false, code: 'invalid_ref', error: 'ref not found' };
  const res = await runGit(['checkout', '--detach', value], repoRoot, { timeoutMs: 30000 });
  if (!res.ok) {
    return { ok: false, code: 'failed', error: res.stderr || res.stdout || 'git checkout failed' };
  }
  const head = await runGit(['rev-parse', '--short', 'HEAD'], repoRoot);
  return { ok: true, ref: value, head: head.ok ? head.stdout.trim() : '' };
}

/**
 * 比较两个引用（提交 / 分支 / 标签）的差异
 * @param {string} repoRoot
 * @param {string} baseRef
 * @param {string} headRef
 */
export async function compareRefs(repoRoot, baseRef, headRef) {
  const base = String(baseRef || 'HEAD').trim();
  const head = String(headRef || 'HEAD').trim();
  for (const ref of [base, head]) {
    if (!isValidRef(ref)) return { ok: false, code: 'invalid_ref', error: 'invalid ref' };
    const verify = await runGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], repoRoot);
    if (!verify.ok) return { ok: false, code: 'invalid_ref', error: `ref not found: ${ref}` };
  }
  const res = await runGit(
    ['--no-optional-locks', '-c', 'core.quotepath=false', 'diff', base, head, '--'],
    repoRoot,
    { timeoutMs: 30000 },
  );
  if (!res.ok) {
    return { ok: false, code: 'failed', error: res.stderr || res.stdout || 'git diff failed' };
  }
  return { ok: true, diff: res.stdout, truncated: res.truncated };
}

/**
 * 把最近 N 个提交压缩成一个（squash）
 * @param {string} repoRoot
 * @param {number} count
 * @param {string} message
 */
export async function squashCommits(repoRoot, count, message) {
  const n = Number(count);
  if (!Number.isInteger(n) || n < 2 || n > 100) {
    return { ok: false, code: 'invalid_count', error: 'invalid commit count' };
  }
  const msg = String(message || '').trim();
  if (!msg) return { ok: false, code: 'empty_message', error: 'empty commit message' };

  const status = await runGit(['--no-optional-locks', 'status', '--porcelain=v1', '-uall'], repoRoot);
  if (!status.ok) return { ok: false, code: 'failed', error: status.stderr || 'git status failed' };
  if (status.stdout.trim()) return { ok: false, code: 'dirty', error: 'working tree not clean' };

  const countRes = await runGit(['rev-list', '--count', 'HEAD'], repoRoot);
  const total = Number(countRes.stdout.trim()) || 0;
  if (!countRes.ok || total <= n) {
    return { ok: false, code: 'not_enough', error: 'not enough commits' };
  }

  const reset = await runGit(['reset', '--soft', `HEAD~${n}`], repoRoot, { timeoutMs: 30000 });
  if (!reset.ok) {
    return { ok: false, code: 'failed', error: reset.stderr || reset.stdout || 'git reset failed' };
  }
  const commit = await runGit(['commit', '-m', msg], repoRoot, { timeoutMs: 30000 });
  if (!commit.ok) {
    return {
      ok: false,
      code: 'failed',
      resetDone: true,
      error: commit.stderr || commit.stdout || 'git commit failed',
    };
  }
  return { ok: true, count: n };
}

/**
 * 基于指定提交创建分支（不切换）
 * @param {string} repoRoot
 * @param {string} name
 * @param {string} ref
 */
export async function createBranchAt(repoRoot, name, ref) {
  const branch = typeof name === 'string' ? name.trim() : '';
  const target = String(ref || 'HEAD').trim();
  const check = await validateBranchName(repoRoot, branch);
  if (!check.ok) return { ok: false, code: 'invalid_name', error: check.error };
  if (!isValidRef(target)) return { ok: false, code: 'invalid_ref', error: 'invalid ref' };

  const verify = await runGit(['rev-parse', '--verify', '--quiet', `${target}^{commit}`], repoRoot);
  if (!verify.ok) return { ok: false, code: 'invalid_ref', error: 'ref not found' };
  const info = await getBranches(repoRoot);
  if (!info.error && info.branches.some(item => item.name === branch)) {
    return { ok: false, code: 'exists', error: 'branch already exists' };
  }
  const res = await runGit(['branch', branch, target], repoRoot, { timeoutMs: 30000 });
  if (!res.ok) {
    return { ok: false, code: 'failed', error: res.stderr || res.stdout || 'git branch failed' };
  }
  return { ok: true, branch };
}

/**
 * 新增远程
 * @param {string} repoRoot
 * @param {string} name
 * @param {string} url
 */
export async function addRemote(repoRoot, name, url) {
  const remote = String(name || '').trim();
  const address = String(url || '').trim();
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(remote)) {
    return { ok: false, code: 'invalid_name', error: 'invalid remote name' };
  }
  if (!address || address.length > 500 || /[\r\n]/.test(address)) {
    return { ok: false, code: 'invalid_url', error: 'invalid remote url' };
  }
  const list = await runGit(['remote'], repoRoot);
  if (!list.ok) return { ok: false, code: 'failed', error: list.stderr || 'git remote failed' };
  if (list.stdout.split('\n').map(item => item.trim()).includes(remote)) {
    return { ok: false, code: 'exists', error: 'remote already exists' };
  }
  const res = await runGit(['remote', 'add', remote, address], repoRoot, { timeoutMs: 30000 });
  if (!res.ok) {
    return { ok: false, code: 'failed', error: res.stderr || res.stdout || 'git remote add failed' };
  }
  return { ok: true, name: remote };
}

/**
 * 修改远程地址（原地 set-url，不必删掉重建）
 * @param {string} repoRoot
 * @param {string} name
 * @param {string} url
 */
export async function setRemoteUrl(repoRoot, name, url) {
  const remote = String(name || '').trim();
  const address = String(url || '').trim();
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(remote)) {
    return { ok: false, code: 'invalid_name', error: 'invalid remote name' };
  }
  if (!address || address.length > 500 || /[\r\n]/.test(address)) {
    return { ok: false, code: 'invalid_url', error: 'invalid remote url' };
  }
  const list = await runGit(['remote'], repoRoot);
  if (!list.ok) return { ok: false, code: 'failed', error: list.stderr || 'git remote failed' };
  if (!list.stdout.split('\n').map(item => item.trim()).includes(remote)) {
    return { ok: false, code: 'not_found', error: 'remote not found' };
  }
  const res = await runGit(['remote', 'set-url', remote, address], repoRoot, { timeoutMs: 30000 });
  if (!res.ok) {
    return { ok: false, code: 'failed', error: res.stderr || res.stdout || 'git remote set-url failed' };
  }
  return { ok: true, name: remote };
}

/**
 * 删除远程
 * @param {string} repoRoot
 * @param {string} name
 */
export async function removeRemote(repoRoot, name) {
  const remote = String(name || '').trim();
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(remote)) {
    return { ok: false, code: 'invalid_name', error: 'invalid remote name' };
  }
  const res = await runGit(['remote', 'remove', remote], repoRoot, { timeoutMs: 30000 });
  if (!res.ok) {
    return { ok: false, code: 'failed', error: res.stderr || res.stdout || 'git remote remove failed' };
  }
  return { ok: true, name: remote };
}

/**
 * 重命名远程
 * @param {string} repoRoot
 * @param {string} oldName
 * @param {string} newName
 */
export async function renameRemote(repoRoot, oldName, newName) {
  const from = String(oldName || '').trim();
  const to = String(newName || '').trim();
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(from) || !/^[A-Za-z0-9._-]{1,100}$/.test(to)) {
    return { ok: false, code: 'invalid_name', error: 'invalid remote name' };
  }
  if (from === to) return { ok: true, name: to };
  const list = await runGit(['remote'], repoRoot);
  if (!list.ok) return { ok: false, code: 'failed', error: list.stderr || 'git remote failed' };
  const names = list.stdout.split('\n').map(item => item.trim()).filter(Boolean);
  if (!names.includes(from)) return { ok: false, code: 'not_found', error: 'remote not found' };
  if (names.includes(to)) return { ok: false, code: 'exists', error: 'remote already exists' };
  const res = await runGit(['remote', 'rename', from, to], repoRoot, { timeoutMs: 30000 });
  if (!res.ok) {
    return { ok: false, code: 'failed', error: res.stderr || res.stdout || 'git remote rename failed' };
  }
  return { ok: true, name: to };
}

/**
 * 把远程地址转换为网页地址
 * @param {string} url
 * @returns {{ url: string, kind: 'github'|'gitlab'|'bitbucket'|'other'|'' }}
 */
export function remoteUrlToWeb(url) {
  const raw = String(url || '').trim();
  if (!raw) return { url: '', kind: '' };
  let host = '';
  let repoPath = '';
  const scpLike = /^[^@\s]+@([^:\s]+):(.+)$/.exec(raw);
  if (scpLike) {
    host = scpLike[1];
    repoPath = scpLike[2];
  } else {
    const withScheme = /^(?:ssh|git|https?):\/\/(?:[^@/]+@)?([^/]+)\/(.+)$/.exec(raw);
    if (withScheme) {
      host = withScheme[1];
      repoPath = withScheme[2];
    }
  }
  if (!host || !repoPath) return { url: '', kind: '' };
  repoPath = repoPath.replace(/\.git$/i, '').replace(/\/+$/, '');
  let kind = 'other';
  if (/^github\.com$/i.test(host)) kind = 'github';
  else if (/gitlab/i.test(host)) kind = 'gitlab';
  else if (/bitbucket/i.test(host)) kind = 'bitbucket';
  return { url: `https://${host}/${repoPath}`, kind };
}

/**
 * 读取仓库默认远程对应的网页地址
 * @param {string} repoRoot
 */
export async function getWebUrl(repoRoot) {
  const list = await runGit(['remote'], repoRoot, { timeoutMs: 5000 });
  if (!list.ok) return { url: '', kind: '' };
  const remotes = list.stdout.split('\n').map(item => item.trim()).filter(Boolean);
  const remote = remotes.includes('origin') ? 'origin' : remotes[0];
  if (!remote) return { url: '', kind: '' };
  const res = await runGit(['remote', 'get-url', remote], repoRoot, { timeoutMs: 5000 });
  if (!res.ok) return { url: '', kind: '' };
  return remoteUrlToWeb(res.stdout.trim());
}
