// agent/src/terminal.js - 交互式终端会话（PTY）
//
// 与 executor.js 的一次性命令执行不同，这里为每个终端会话常驻一个真实 PTY：
//   - 支持 stdin / 交互式程序（vim、top、ssh、sudo 密码输入）
//   - 支持 ANSI 颜色、窗口尺寸变化（SIGWINCH）
//   - 会话在 WebSocket 断开后继续存活，重连可回放输出（环形缓冲）
//
// PTY 依赖走可选依赖隔离目录（~/.ai-helper-agent/deps/terminal，见 optional-deps.js），
// 与 RAG/ASR 一致：`npm -g` 升级代理不会清空它，也不会被写进包的 optionalDependencies。
// 加载失败时 isTerminalAvailable() 返回 false，由路由回 503 让插件端降级提示，
// 不影响代理其他功能。

import { createRequire } from 'module';
import crypto from 'crypto';
import os from 'os';
import { existsSync } from 'fs';
import { loadConfig } from './config.js';
import { pickShell, buildSafeEnv } from './executor.js';
import { loadOptionalSync } from './optional-deps.js';

const require = createRequire(import.meta.url);

// PTY 包名（清单仍以 package.json 的 terminalDependencies 为单一事实来源）
const PTY_PACKAGE = '@homebridge/node-pty-prebuilt-multiarch';

// 会话上限与回收策略
const MAX_SESSIONS = 8;
const IDLE_TTL_MS = 30 * 60 * 1000;
const RING_LIMIT = 256 * 1024;
const MAX_INPUT_BYTES = 100 * 1024;

const MIN_COLS = 20;
const MAX_COLS = 400;
const MIN_ROWS = 5;
const MAX_ROWS = 200;

// termId -> entry
const sessions = new Map();

let ptyLib = null;
let ptyLoadError = null;

/**
 * 加载 PTY 原生模块（首次调用时加载，失败缓存原因）
 * @returns {any}
 */
function loadPty() {
  if (ptyLib) return ptyLib;
  if (ptyLoadError) throw ptyLoadError;
  try {
    // 独立目录已安装时以它为权威来源；未安装时回落到包自身 node_modules（开发环境）
    ptyLib = loadOptionalSync('terminal', PTY_PACKAGE);
    return ptyLib;
  } catch (err) {
    ptyLoadError = err;
    throw err;
  }
}

/**
 * 清空加载缓存（依赖刚装完/被清理后重新探测用）
 */
export function resetTerminalDepsProbe() {
  ptyLib = null;
  ptyLoadError = null;
}

/**
 * PTY 能力是否可用（缺依赖时插件端展示「终端不可用」，并提示更新代理）
 * @returns {boolean}
 */
export function isTerminalAvailable() {
  try {
    loadPty();
    return true;
  } catch {
    return false;
  }
}

/**
 * 依赖不可用时的原因（诊断用，不回传给插件端）
 * @returns {string}
 */
export function getTerminalUnavailableReason() {
  return ptyLoadError ? (ptyLoadError.message || String(ptyLoadError)) : '';
}

/**
 * 终端尺寸归一（防止异常 cols/rows 把 shell 弄崩）
 * @param {unknown} cols
 * @param {unknown} rows
 * @returns {{ cols: number, rows: number }}
 */
export function normalizeTerminalSize(cols, rows) {
  const c = Number(cols);
  const r = Number(rows);
  return {
    cols: Number.isFinite(c) ? Math.min(MAX_COLS, Math.max(MIN_COLS, Math.round(c))) : 80,
    rows: Number.isFinite(r) ? Math.min(MAX_ROWS, Math.max(MIN_ROWS, Math.round(r))) : 24,
  };
}

/**
 * 追加环形缓冲（超出上限时从头部裁掉，避免长时间运行内存无限增长）
 * @param {string} buffer
 * @param {string} chunk
 * @returns {string}
 */
export function appendTerminalBuffer(buffer, chunk) {
  const next = buffer + chunk;
  if (next.length <= RING_LIMIT) return next;
  let start = next.length - RING_LIMIT;
  // 不把代理对切成半个字符
  const code = next.charCodeAt(start);
  if (code >= 0xDC00 && code <= 0xDFFF) start += 1;
  return next.slice(start);
}

/**
 * 交互式 shell 启动参数：PTY 下不要用 -c，否则 shell 执行完即退出
 * Windows 原生控制台程序与 Git Bash 的参数差异单独处理
 * @returns {{ shell: string, args: string[] }}
 */
function resolveInteractiveShell() {
  const platform = os.platform();
  const { shell } = pickShell(
    platform,
    { SHELL: process.env.SHELL, COMSPEC: process.env.COMSPEC, USERPROFILE: process.env.USERPROFILE },
    (p) => {
      try { return existsSync(p); } catch { return false; }
    }
  );

  if (platform !== 'win32') return { shell, args: ['-l'] };
  if (/bash/i.test(shell)) return { shell, args: ['-li'] };
  if (/powershell|pwsh/i.test(shell)) return { shell, args: ['-NoLogo'] };
  return { shell, args: [] };
}

/**
 * 终端进程环境：在安全环境变量白名单基础上打开颜色/交互相关变量
 * @returns {Object<string, string>}
 */
function buildTerminalEnv() {
  const env = buildSafeEnv();
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  env.FORCE_COLOR = '1';
  env.AIH_TERMINAL = '1';
  // 宿主若设置了 NO_COLOR（例如从 IDE 继承），终端里应优先保证颜色可用
  delete env.NO_COLOR;
  return env;
}

function broadcast(entry, payload) {
  if (entry.clients.size === 0) return;
  const message = JSON.stringify(payload);
  for (const client of entry.clients) {
    if (client.readyState === 1) {
      try { client.send(message); } catch { /* 单个客户端发送失败不影响会话 */ }
    }
  }
}

function clearIdleTimer(entry) {
  if (entry.idleTimer) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
  }
}

function armIdleTimer(entry) {
  clearIdleTimer(entry);
  entry.idleTimer = setTimeout(() => {
    entry.idleTimer = null;
    if (entry.clients.size === 0) closeTerminalSession(entry.termId, { silent: true });
  }, IDLE_TTL_MS);
  entry.idleTimer.unref?.();
}

/**
 * 会话数超限时回收最早创建的空闲会话
 */
function evictIfNeeded() {
  if (sessions.size < MAX_SESSIONS) return;
  let victim = null;
  for (const entry of sessions.values()) {
    if (entry.clients.size > 0) continue;
    if (!victim || entry.createdAt < victim.createdAt) victim = entry;
  }
  if (!victim) {
    const err = new Error('too many terminal sessions');
    err.code = 'too_many_sessions';
    throw err;
  }
  closeTerminalSession(victim.termId, { silent: true });
}

/**
 * 创建 PTY 终端会话
 * @param {{ cwd?: string, cols?: number, rows?: number, sessionId?: string|null }} options
 * @returns {{ termId: string, cols: number, rows: number, cwd: string, sessionId: string|null }}
 */
export function createTerminalSession({ cwd, cols, rows, sessionId = null } = {}) {
  const pty = loadPty();
  evictIfNeeded();

  const size = normalizeTerminalSize(cols, rows);
  const { shell, args } = resolveInteractiveShell();
  const workdir = cwd || loadConfig().workdir;
  const termId = `t_${crypto.randomBytes(8).toString('hex')}`;

  const proc = pty.spawn(shell, args, {
    name: 'xterm-256color',
    cols: size.cols,
    rows: size.rows,
    cwd: workdir,
    env: buildTerminalEnv(),
  });

  const entry = {
    termId,
    proc,
    shell,
    cwd: workdir,
    sessionId: sessionId || null,
    cols: size.cols,
    rows: size.rows,
    clients: new Set(),
    buffer: '',
    createdAt: Date.now(),
    lastActiveAt: Date.now(),
    alive: true,
    exitCode: null,
    idleTimer: null,
  };
  sessions.set(termId, entry);

  proc.onData((data) => {
    entry.lastActiveAt = Date.now();
    entry.buffer = appendTerminalBuffer(entry.buffer, data);
    broadcast(entry, { type: 'output', data, termId });
  });

  proc.onExit(({ exitCode, signal } = {}) => {
    entry.alive = false;
    entry.exitCode = typeof exitCode === 'number' ? exitCode : -1;
    clearIdleTimer(entry);
    broadcast(entry, {
      type: 'exit',
      termId,
      exitCode: entry.exitCode,
      signal: signal ?? null,
    });
    sessions.delete(termId);
  });

  // 创建后到 WS 接入之间也按空闲计时（面板崩溃时不留下永不退出的 shell）
  armIdleTimer(entry);

  return { termId, cols: entry.cols, rows: entry.rows, cwd: entry.cwd, sessionId: entry.sessionId };
}

/**
 * 会话列表（重连 / 面板刷新后按会话找回终端）
 * @returns {Array<Object>}
 */
export function listTerminalSessions() {
  return [...sessions.values()].map(entry => ({
    termId: entry.termId,
    cwd: entry.cwd,
    sessionId: entry.sessionId,
    shell: entry.shell,
    cols: entry.cols,
    rows: entry.rows,
    alive: entry.alive,
    clients: entry.clients.size,
    createdAt: entry.createdAt,
    lastActiveAt: entry.lastActiveAt,
  }));
}

/**
 * 关闭会话（kill PTY 进程）
 * @param {string} termId
 * @param {{ silent?: boolean }} [options]
 * @returns {boolean}
 */
export function closeTerminalSession(termId, { silent = false } = {}) {
  const entry = sessions.get(termId);
  if (!entry) return false;
  clearIdleTimer(entry);
  entry.alive = false;
  sessions.delete(termId);
  if (!silent) broadcast(entry, { type: 'exit', termId, exitCode: -1, signal: null });
  try { entry.proc.kill(); } catch { /* 进程已退出 */ }
  return true;
}

/** 关闭全部会话（代理退出时调用，避免留下孤儿 shell） */
export function closeAllTerminalSessions() {
  for (const termId of [...sessions.keys()]) {
    closeTerminalSession(termId, { silent: true });
  }
}

/**
 * WebSocket 客户端接入会话：先回 ready，再回放环形缓冲
 * @param {string} termId
 * @param {import('ws').WebSocket} ws
 * @param {{ cols?: number, rows?: number }} [size]
 * @returns {boolean} 会话不存在或已退出时返回 false
 */
export function attachTerminalClient(termId, ws, { cols, rows } = {}) {
  const entry = sessions.get(termId);
  if (!entry || !entry.alive) return false;

  entry.clients.add(ws);
  clearIdleTimer(entry);
  entry.lastActiveAt = Date.now();

  const message = JSON.stringify({ type: 'ready', termId, cols: entry.cols, rows: entry.rows });
  try { ws.send(message); } catch { /* 客户端已断开 */ }
  if (entry.buffer) {
    try { ws.send(JSON.stringify({ type: 'output', data: entry.buffer, termId })); } catch { /* 同上 */ }
  }

  // 客户端尺寸与当前 PTY 不一致时同步一次（面板重开 / 全屏切换）
  if (cols || rows) {
    const size = normalizeTerminalSize(cols || entry.cols, rows || entry.rows);
    if (size.cols !== entry.cols || size.rows !== entry.rows) {
      resizeTerminalSession(termId, size.cols, size.rows);
    }
  }
  return true;
}

/**
 * 客户端断开：会话保留，等重连或空闲回收
 * @param {string} termId
 * @param {import('ws').WebSocket} ws
 */
export function detachTerminalClient(termId, ws) {
  const entry = sessions.get(termId);
  if (!entry) return;
  entry.clients.delete(ws);
  if (entry.clients.size === 0) armIdleTimer(entry);
}

/**
 * 调整 PTY 尺寸（触发 shell 的 SIGWINCH）
 * @param {string} termId
 * @param {number} cols
 * @param {number} rows
 * @returns {boolean}
 */
export function resizeTerminalSession(termId, cols, rows) {
  const entry = sessions.get(termId);
  if (!entry || !entry.alive) return false;
  const size = normalizeTerminalSize(cols, rows);
  if (size.cols === entry.cols && size.rows === entry.rows) return true;
  entry.cols = size.cols;
  entry.rows = size.rows;
  try { entry.proc.resize(size.cols, size.rows); } catch { return false; }
  return true;
}

/**
 * resize 报文的尺寸是否合法（必须是非空的正整数；越界值仍交给 normalizeTerminalSize 夹紧）
 * @param {unknown} cols
 * @param {unknown} rows
 * @returns {boolean}
 */
function isValidTerminalSize(cols, rows) {
  const ok = (value) => typeof value === 'number' && Number.isFinite(value)
    && value > 0 && Math.round(value) === value;
  return ok(cols) && ok(rows);
}

/**
 * 处理客户端消息：input / resize / ping
 * @param {string} termId
 * @param {import('ws').WebSocket} ws
 * @param {Buffer|string} raw
 */
export function handleTerminalClientMessage(termId, ws, raw) {
  const entry = sessions.get(termId);
  if (!entry || !entry.alive) return;

  let msg;
  try {
    msg = JSON.parse(raw.toString());
  } catch {
    return;
  }

  if (msg.type === 'input') {
    if (typeof msg.data !== 'string' || msg.data.length > MAX_INPUT_BYTES) return;
    entry.lastActiveAt = Date.now();
    try { entry.proc.write(msg.data); } catch { /* 进程刚退出 */ }
    return;
  }

  if (msg.type === 'resize') {
    // 尺寸缺失/非法时直接忽略：normalizeTerminalSize 的 80x24 兜底只适用于创建会话，
    // 用在 resize 上会把正在运行的程序尺寸改坏
    if (!isValidTerminalSize(msg.cols, msg.rows)) return;
    resizeTerminalSession(termId, msg.cols, msg.rows);
    return;
  }

  if (msg.type === 'ping') {
    try { ws.send(JSON.stringify({ type: 'pong', termId })); } catch { /* 已断开 */ }
  }
}
