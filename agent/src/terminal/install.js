// agent/src/terminal/install.js - 终端 PTY 可选依赖的一键安装
//
// 与 RAG/ASR 同构（安装到 ~/.ai-helper-agent/deps/terminal，见 optional-deps.js）：
//   - 包名不接受调用方传入，安装清单是包自身 package.json 的 terminalDependencies（单一事实来源）
//   - 非 Windows 严格 shell: false；Windows 优先用当前 Node 直执行 npm-cli.js，
//     探测不到时降级 npm.cmd + shell: true 并给 spec 加引号（参数为纯静态常量，无注入面）
//   - 异步任务 + 安装锁（同一时刻仅一个任务），超时上限 3 分钟
//   - POSIX 以 detached: true 启动 npm（进程组组长），终止走进程树组杀
//   - 安装完成后重新探测依赖（防「装上但加载失败」的假成功）
//
// 与 RAG/ASR 的差异：状态只存在内存里。PTY 依赖小（数十 MB 级）、安装快，
// 中途重启导致的残留由 npm 增量安装自行收敛，不需要持久化状态文件。

import { spawn } from 'child_process';
import { dirname, join } from 'path';
import { existsSync } from 'fs';
import { isTerminalAvailable, resetTerminalDepsProbe, getTerminalUnavailableReason } from '../terminal.js';
import { stopProcessTree } from '../process-tree.js';
import { t as translate, parseAcceptLanguage } from '../i18n.js';
import { getRegistryUrl } from '../install-mode.js';
import { getComponentDepsDir, getComponentSpecs, writeComponentManifest } from '../optional-deps.js';

/**
 * 终端依赖清单（读包内 package.json 的 terminalDependencies）
 * @returns {Array<[string, string]>}
 */
const TERMINAL_DEPENDENCY_ENTRIES = getComponentSpecs('terminal');

// 包名清单（供状态接口/前端展示）
export const TERMINAL_INSTALL_PACKAGES = TERMINAL_DEPENDENCY_ENTRIES.map(([name]) => name);

/**
 * 安装 spec 列表（name@version-range）：一键安装命令的显式参数
 * @returns {string[]}
 */
export function getTerminalInstallSpecs() {
  return TERMINAL_DEPENDENCY_ENTRIES.map(([name, spec]) => `${name}@${spec}`);
}

/**
 * Windows：定位与 node 同目录分布的 npm-cli.js
 * @param {string} execPath
 * @returns {string|null}
 */
function findWinNpmCli(execPath) {
  const candidate = join(dirname(execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  return existsSync(candidate) ? candidate : null;
}

/**
 * 构建终端依赖安装命令（API 一键安装与测试共用；参数可注入）
 * @param {{ isWin?: boolean, execPath?: string, specs?: string[], registry?: string|null, cwd?: string }} [opts]
 * @returns {{ command: string, args: string[], shell: boolean, cwd: string }}
 */
export function buildTerminalInstallCommand(opts = {}) {
  const isWin = opts.isWin ?? process.platform === 'win32';
  const execPath = opts.execPath ?? process.execPath;
  const specs = opts.specs ?? getTerminalInstallSpecs();
  if (specs.length === 0) {
    // 包损坏/被裁剪：拒绝构建（无包名参数的 npm install 会按依赖树重算包目录，不可接受）
    throw new Error('terminalDependencies missing in package.json');
  }
  // 独立安装目录：代理包升级（npm -g）不会触碰，与 RAG/ASR 目录也互不影响
  const cwd = opts.cwd ?? getComponentDepsDir('terminal');
  const registryUrl = opts.registry ?? getRegistryUrl();
  const baseArgs = ['install', '--no-save', '--no-audit', '--no-fund'];
  if (registryUrl) baseArgs.push(`--registry=${registryUrl}`);
  if (isWin) {
    const npmCli = findWinNpmCli(execPath);
    if (npmCli) return { command: execPath, args: [npmCli, ...baseArgs, ...specs], shell: false, cwd };
    return { command: 'npm.cmd', args: [...baseArgs, ...specs.map((s) => `"${s}"`)], shell: true, cwd };
  }
  return { command: 'npm', args: [...baseArgs, ...specs], shell: false, cwd };
}

// 单次安装超时上限（3 分钟；预编译包无需本地编译）
const INSTALL_TIMEOUT_MS = 3 * 60 * 1000;

// 安装日志保留上限（行数）
const LOG_TAIL_LIMIT = 50;

// 自动安装的冷却时间：失败后短时间内不重复触发，避免每次点终端都拉起 npm
const AUTO_RETRY_COOLDOWN_MS = 5 * 60 * 1000;

// 模块级语言：无请求上下文的场景（停服中止）消息用
const moduleT = (key, params) => translate(parseAcceptLanguage(), key, params);

// 安装任务状态（null = 从未安装）
let installTask = null;

// 运行中的 npm 子进程
let npmChild = null;

// 上次尝试开始时间（自动安装冷却用）
let lastAttemptAt = 0;

/**
 * 启动终端依赖安装（异步任务，立即返回）
 * @param {Function} t 请求级翻译函数
 * @param {{ trigger?: 'manual'|'auto' }} [opts]
 * @returns {{ started: boolean, alreadyRunning?: boolean, error?: string }}
 */
export function startTerminalInstall(t, { trigger = 'manual' } = {}) {
  if (installTask && installTask.running) {
    // alreadyRunning 让前端区分「已在安装中」与「安装失败」：前者不该弹错误提示
    return { started: false, alreadyRunning: true, error: t('terminal.installRunning') };
  }

  lastAttemptAt = Date.now();
  const task = {
    running: true,
    done: false,
    success: false,
    phase: 'installing',
    logTail: [],
    startedAt: Date.now(),
    finishedAt: null,
    error: null,
    trigger,
  };
  installTask = task;

  runInstall(task, t).catch((err) => {
    task.running = false;
    task.done = true;
    task.success = false;
    task.phase = 'done';
    task.error = err.message;
    task.finishedAt = Date.now();
  });

  return { started: true, alreadyRunning: false };
}

/**
 * 依赖缺失时的自动安装（一次请求一次判定，带冷却，不阻塞请求）
 * @param {Function} t 请求级翻译函数
 * @returns {{ started: boolean, reason?: string }}
 */
export function maybeAutoInstallTerminalDeps(t) {
  if (isTerminalAvailable()) return { started: false, reason: 'available' };
  if (installTask && installTask.running) return { started: false, reason: 'running' };
  if (Date.now() - lastAttemptAt < AUTO_RETRY_COOLDOWN_MS) return { started: false, reason: 'cooldown' };
  const result = startTerminalInstall(t, { trigger: 'auto' });
  if (result.started) {
    console.log(`[Terminal] ${t('terminal.autoInstallStarted')}`);
  }
  return result;
}

/**
 * 获取安装任务状态（供前端轮询）
 * @returns {object}
 */
export function getTerminalInstallStatus() {
  if (!installTask) {
    return {
      running: false,
      done: false,
      success: false,
      phase: null,
      logTail: [],
      startedAt: null,
      finishedAt: null,
      error: null,
      packages: TERMINAL_INSTALL_PACKAGES,
    };
  }
  return { ...installTask, packages: TERMINAL_INSTALL_PACKAGES };
}

/**
 * 中止运行中的安装并终止 npm 进程树（停服/重启路径调用）
 * 幂等：无运行中的任务时返回 false
 * @returns {Promise<boolean>}
 */
export async function stopTerminalInstall() {
  const task = installTask;
  const wasRunning = Boolean(task && task.running);
  if (wasRunning) {
    task.running = false;
    task.done = true;
    task.success = false;
    task.phase = 'done';
    task.finishedAt = Date.now();
    task.error = moduleT('terminal.installAborted');
    task.aborted = true;
  }
  const child = npmChild;
  npmChild = null;
  if (child) {
    await stopProcessTree(child, { graceMs: 5000 });
  }
  return wasRunning;
}

/**
 * 执行安装 + 安装后验证
 */
async function runInstall(task, t) {
  const result = await runNpmInstall(task, t);

  // 已被 stopTerminalInstall 中止：状态已收敛，勿覆写
  if (task.aborted) return;

  if (!result.success) {
    task.running = false;
    task.done = true;
    task.success = false;
    task.phase = 'done';
    task.error = result.error;
    task.finishedAt = Date.now();
    console.log(`[Terminal] ${result.error}`);
    return;
  }

  // npm 退出码 0 → 重新探测（以真实加载结果为准，避免假成功）
  task.phase = 'verifying';
  resetTerminalDepsProbe();
  const available = isTerminalAvailable();

  task.running = false;
  task.done = true;
  task.success = available;
  task.phase = 'done';
  task.finishedAt = Date.now();
  if (!available) {
    const reason = getTerminalUnavailableReason();
    task.error = reason ? `${t('terminal.installVerifyFailed')} - ${reason}` : t('terminal.installVerifyFailed');
    task.logTail.push(`[verify] ${reason || 'load failed'}`);
    if (task.logTail.length > LOG_TAIL_LIMIT) task.logTail = task.logTail.slice(-LOG_TAIL_LIMIT);
  }
}

/**
 * 执行 npm install（参数为纯静态常量，不含任何用户输入）
 * @returns {Promise<{ success: boolean, error?: string }>}
 */
function runNpmInstall(task, t) {
  return new Promise((resolvePromise) => {
    const isWin = process.platform === 'win32';
    let cmd;
    try {
      // 安装根项目清单必须先落盘（npm 增量安装的依据）
      writeComponentManifest('terminal');
      cmd = buildTerminalInstallCommand();
    } catch (err) {
      resolvePromise({ success: false, error: t('terminal.installFailed', { message: err.message }) });
      return;
    }

    const npm = spawn(cmd.command, cmd.args, {
      shell: cmd.shell,
      detached: !isWin,
      cwd: cmd.cwd,
      env: { ...process.env },
      windowsHide: true,
    });
    npmChild = npm;

    const appendLog = (chunk) => {
      for (const line of chunk.toString().split('\n')) {
        const trimmed = line.trim();
        if (trimmed) task.logTail.push(trimmed);
      }
      if (task.logTail.length > LOG_TAIL_LIMIT) task.logTail = task.logTail.slice(-LOG_TAIL_LIMIT);
    };

    let settled = false;
    let timer = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolvePromise(result);
    };

    npm.stdout.on('data', appendLog);
    npm.stderr.on('data', appendLog);
    npm.on('error', (err) => {
      if (npmChild === npm) npmChild = null;
      finish({ success: false, error: t('terminal.installFailed', { message: err.message }) });
    });

    timer = setTimeout(() => {
      finish({ success: false, error: t('terminal.installTimeout') });
      stopProcessTree(npm, { graceMs: 5000 }).catch(() => {});
    }, INSTALL_TIMEOUT_MS);
    timer.unref();

    npm.on('close', (code) => {
      if (npmChild === npm) npmChild = null;
      finish(code === 0
        ? { success: true }
        : { success: false, error: t('terminal.installFailed', { message: `exit code ${code}` }) });
    });
  });
}
