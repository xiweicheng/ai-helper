#!/usr/bin/env node
// agent/bin/agent.js - CLI entry point
// Usage: ai-helper-agent <start|stop|restart|status|paircode|config> [options]
import { join, dirname, resolve } from 'path';
import { existsSync, readFileSync, writeFileSync, unlinkSync, mkdirSync } from 'fs';
import { spawn, spawnSync } from 'child_process';
import { homedir } from 'os';
import { fileURLToPath } from 'url';
import { detectSystemLang } from '../src/sys-lang.js';
import { getNpmPath, getRegistryUrl } from '../src/install-mode.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const AGENT_DIR = join(homedir(), '.ai-helper-agent');
const CONFIG_FILE = join(AGENT_DIR, 'config.json');
const PID_FILE = join(AGENT_DIR, 'agent.pid');
const SKILLS_DIR = join(AGENT_DIR, 'skills');
const WORKSPACE_DIR = join(AGENT_DIR, 'workspace');

// ==================== CLI i18n ====================
function loadCliTranslations() {
  try {
    const raw = readFileSync(join(__dirname, '..', 'src', 'locales', 'cli.json'), 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function resolveLang(args) {
  // Priority: --lang flag > AI_HELPER_LANG env > system language detection > default 'en'
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--lang' && args[i + 1]) {
      const val = args[i + 1].toLowerCase();
      if (val === 'zh' || val === 'en') return val;
    }
  }
  const envLang = process.env.AI_HELPER_LANG;
  if (envLang && (envLang === 'zh' || envLang === 'en')) return envLang;
  return detectSystemLang();
}

// Remove --lang <val> and background flags from args to avoid passing to server
function filterLangArgs(args) {
  const filtered = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--lang' && args[i + 1]) {
      i++; // skip the value too
    } else if (args[i] === '-b' || args[i] === '--background') {
      // 过滤后台标志，避免子进程递归 fork 孙进程
    } else {
      filtered.push(args[i]);
    }
  }
  return filtered;
}

/**
 * 当前 agent 包版本：与 --version 同源（bin/../package.json），读取失败返回空串
 */
function readAgentVersion() {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8')).version || '';
  } catch {
    // 读不到就当作未知，不阻塞启动
    return '';
  }
}

/** 启动横幅第一行：当前版本 */
function printVersionLine(version) {
  if (version) console.log(`[Agent] ${t('version')}: ${version}`);
}

/** latest 是否比 current 更新（按点分数字段比较，忽略预发布后缀差异） */
function isNewerVersion(latest, current) {
  const a = String(latest).split('.').map((n) => parseInt(n, 10) || 0);
  const b = String(current).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}

/**
 * 启动横幅第二行：npm 上的最新版本，让用户自行决定是否升级。
 * 拿不到最新版本（离线 / npm 不可用）时整行跳过，不误导用户；
 * 本地版本领先于 npm（开发中的版本）时不提示升级，只报 npm 上的版本。
 */
function printLatestHint(currentVersion, latestVersion) {
  if (!currentVersion || !latestVersion) return;
  if (latestVersion === currentVersion) {
    console.log(`[Agent] ${t('updateLatest', { version: currentVersion })}`);
  } else if (isNewerVersion(latestVersion, currentVersion)) {
    console.log(`[Agent] ${t('updateAvailable', { current: currentVersion, latest: latestVersion })}`);
  } else {
    console.log(`[Agent] ${t('latestOnNpm', { version: latestVersion })}`);
  }
}

/**
 * 异步查询 npm 上的最新版本：带超时、失败返回空串，绝不阻塞或拖垮启动。
 * 超时给到 8 秒——npm 首次调用本身就要几秒，太短会让提示经常查不到。
 * @param {number} [timeoutMs]
 * @returns {Promise<string>}
 */
function fetchLatestVersion(timeoutMs = 8000) {
  return new Promise((resolve) => {
    let stdout = '';
    let child;
    try {
      const registry = getRegistryUrl();
      child = spawn(getNpmPath(), [
        'view', 'ai-helper-agent', 'version',
        ...(registry ? ['--registry', registry] : []),
      ], { windowsHide: true, shell: process.platform === 'win32' });
    } catch {
      resolve('');
      return;
    }
    const timer = setTimeout(() => {
      // 超时直接 SIGKILL：npm 进程留着也没意义，避免杀掉失败后残留
      try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
      resolve('');
    }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.on('error', () => {
      clearTimeout(timer);
      resolve('');
    });
    child.on('close', () => {
      clearTimeout(timer);
      resolve(stdout.trim().split('\n').pop() || '');
    });
  });
}

/**
 * 给版本查询加一层等待上限：后台启动时只为多打一行提示，
 * 不允许因为 npm/网络慢把 `start -b` 的命令返回拖住
 */
function withDeadline(promise, ms) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(''), ms)),
  ]);
}

/**
 * 前台启动：版本提示完全异步，查询失败/被超时都只是少一行提示，
 * 不能因为联网问题影响服务启动，也不能让异常冒泡成未处理拒绝
 */
function scheduleLatestHint(currentVersion) {
  fetchLatestVersion()
    .then((latest) => printLatestHint(currentVersion, latest))
    .catch(() => {});
}

// 健康检查：轮询 GET /api/status，直到成功或超时（最多 8 秒）
async function healthCheck(port, host, timeoutMs = 8000, intervalMs = 500) {
  const endpoint = `http://${host}:${port}/api/status`;
  const maxAttempts = Math.ceil(timeoutMs / intervalMs);
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(endpoint);
      if (res.ok) return true;
    } catch {
      // 服务尚未就绪，继续等待
    }
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }
  return false;
}

// 等待后台服务就绪（带超时），成功返回 true
async function waitForAgentReady(port, host) {
  return healthCheck(port, host);
}

const lang = resolveLang(process.argv);
process.env.AI_HELPER_LANG = lang;
const translations = loadCliTranslations();
const msgs = translations ? translations[lang] : null;

function t(key, vars) {
  if (!msgs || !msgs[key]) return key;
  let msg = msgs[key];
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      msg = msg.replace(new RegExp(`\\{${k}\\}`, 'g'), v);
    }
  }
  return msg;
}

function tRestart(key, vars) {
  if (!msgs?.restartHelper || !msgs.restartHelper[key]) return key;
  let msg = msgs.restartHelper[key];
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      msg = msg.replace(new RegExp(`\\{${k}\\}`, 'g'), v);
    }
  }
  return msg;
}

/**
 * Read Agent config file
 */
function readAgentConfig() {
  try {
    if (existsSync(CONFIG_FILE)) {
      const raw = readFileSync(CONFIG_FILE, 'utf-8');
      return JSON.parse(raw);
    }
  } catch (err) {
    console.error(`[Agent] ${t('configReadFailed')}: ${err.message}`);
  }
  return { port: 18910, host: '127.0.0.1' };
}

/**
 * Ensure Agent config directory exists
 */
function ensureAgentDir() {
  try {
    if (!existsSync(AGENT_DIR)) {
      mkdirSync(AGENT_DIR, { recursive: true });
    }
    for (const dir of [SKILLS_DIR, WORKSPACE_DIR]) {
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }
    }
  } catch (err) {
    console.error(`[Agent] ${t('configDirCreateFailed')} ${AGENT_DIR}: ${err.message}`);
  }
}

/**
 * Read PID from PID file (atomic read, no TOCTOU)
 */
function getPidFromFile() {
  try {
    const raw = readFileSync(PID_FILE, 'utf-8').trim();
    const pid = parseInt(raw, 10);
    if (isNaN(pid) || pid <= 0) {
      console.error(`[Agent] ${t('invalidPidContent')}: "${raw}"`);
      return null;
    }
    return pid;
  } catch {
    return null;
  }
}

/**
 * Delete PID file
 */
function removePidFile() {
  try {
    if (existsSync(PID_FILE)) unlinkSync(PID_FILE);
  } catch (err) {
    console.error(`[Agent] ${t('deletePidFailed')}: ${err.message}`);
  }
}

/**
 * Kill process by PID
 * Windows：process.kill 只终止单个进程且跳过优雅信号，改用 taskkill /F /T 连子树一起终止，
 * 避免回退路径残留运行中的命令 / MCP 子进程
 */
function killByPid(pid) {
  if (!pid || typeof pid !== 'number' || pid <= 0) return false;
  if (process.platform === 'win32') {
    try {
      const r = spawnSync('taskkill', ['/F', '/T', '/PID', String(pid)], { windowsHide: true, stdio: 'ignore' });
      return r.status === 0;
    } catch {
      return false;
    }
  }
  try {
    process.kill(pid, 'SIGTERM');
    return true;
  } catch {
    return false;
  }
}

/**
 * Validate port number
 */
function isValidPort(port) {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

/**
 * Check if Agent is running (poll until confirmed)
 */
async function isRunning(config, retries = 2) {
  for (let i = 0; i < retries; i++) {
    try {
      const resp = await fetch(`http://${config.host}:${config.port}/api/status`);
      if (resp.ok) return true;
    } catch {}
    if (i < retries - 1) await new Promise(r => setTimeout(r, 300));
  }
  return false;
}

/**
 * Wait for Agent to exit (poll port release)
 */
async function waitForExit(config, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const alive = await isRunning(config, 1);
    if (!alive) return true;
    await new Promise(r => setTimeout(r, 200));
  }
  return false;
}

/**
 * Print help message
 */
function printHelp() {
  console.log(t('title'));
  console.log('');
  console.log(t('usage'));
  console.log('');
  console.log(t('commands'));
  console.log(t('cmdStart'));
  console.log(t('cmdStop'));
  console.log(t('cmdRestart'));
  console.log(t('cmdStatus'));
  console.log(t('cmdPaircode'));
  console.log(t('cmdConfig'));
  console.log(t('cmdRag'));
  console.log(t('cmdAsr'));
  console.log(t('cmdTask'));
  console.log(t('cmdUpdate'));
  console.log(t('cmdUninstall'));
  console.log(t('cmdAutostart'));
  console.log(t('cmdHelp'));
  console.log('');
  console.log(t('startupOptions'));
  console.log(t('optBackground'));
  console.log(t('optPort'));
  console.log(t('optHost'));
  console.log(t('optWorkdir'));
  console.log(t('optLang'));
  console.log('');
  console.log(t('examples'));
  console.log('  ai-helper-agent start');
  console.log('  ai-helper-agent start --background');
  console.log('  ai-helper-agent start -b --port 18911');
  console.log('  ai-helper-agent stop');
  console.log('  ai-helper-agent restart -b');
  console.log('  ai-helper-agent status');
  console.log('  ai-helper-agent rag install');
  console.log('  ai-helper-agent asr install');
}

/**
 * Apply CLI args to config, with validation
 */
function applyCliArgs(config, args) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--port' && args[i + 1]) {
      const port = parseInt(args[i + 1], 10);
      if (!isValidPort(port)) {
        console.error(`[Agent] ${t('invalidPort', { port: args[i + 1], defaultPort: config.port })}`);
      } else {
        config.port = port;
      }
      i++;
    } else if (arg === '--host' && args[i + 1]) {
      config.host = args[i + 1];
      i++;
    } else if (arg === '--workdir' && args[i + 1]) {
      config.workdir = args[i + 1];
      i++;
    }
  }
  return config;
}

const rawArgs = process.argv.slice(2);
const command = rawArgs[0] || 'help';
const passArgs = filterLangArgs(rawArgs.slice(1));

// ==================== task：Open API 命令行客户端 ====================
// 定位：现有 /open/v1 的薄封装（同机脚本/CI 用），鉴权仍是 API Key，
// 不新增本地特权通道；Key 来源优先级：--key > AIH_API_KEY > ~/.ai-helper-agent/cli-key
const CLI_KEY_FILE = join(AGENT_DIR, 'cli-key');

function parseTaskArgs(args) {
  const out = { _: [], json: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) { out._.push(arg); continue; }
    const eq = arg.indexOf('=');
    if (eq > 2) { out[arg.slice(2, eq)] = arg.slice(eq + 1); continue; }
    const name = arg.slice(2);
    const next = args[i + 1];
    if (next === undefined || next.startsWith('--')) { out[name] = true; continue; }
    out[name] = next;
    i++;
  }
  return out;
}

function readCliKey(opts) {
  if (typeof opts?.key === 'string' && opts.key) return opts.key.trim();
  const envKey = process.env.AIH_API_KEY;
  if (envKey) return envKey.trim();
  try {
    if (existsSync(CLI_KEY_FILE)) return readFileSync(CLI_KEY_FILE, 'utf-8').trim();
  } catch { /* 读不到就当作未配置 */ }
  return '';
}

function readStdinText() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve('');
    let buf = '';
    process.stdin.setEncoding('utf-8');
    process.stdin.on('data', (chunk) => { buf += chunk; });
    process.stdin.on('end', () => resolve(buf));
    process.stdin.on('error', () => resolve(buf));
  });
}

function openApiBase(config) {
  const fromEnv = process.env.AIH_BASE_URL;
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  return `http://${config.host}:${config.port}`;
}

/** 调用开放 API；返回 { ok, status, data } */
async function openApiRequest(config, key, path, { method = 'GET', body } = {}) {
  const headers = { Authorization: `Bearer ${key}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let resp;
  try {
    resp = await fetch(`${openApiBase(config)}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    return { ok: false, status: 0, data: { error: err.message } };
  }
  let data = {};
  try { data = await resp.json(); } catch { data = {}; }
  return { ok: resp.ok, status: resp.status, data };
}

function fmtCliTime(ms) {
  if (!ms) return '—';
  return new Date(ms).toLocaleString();
}

function printTaskRow(task) {
  const id = task.task_id || task.id || '';
  const state = (task.state || '').padEnd(9);
  console.log(`  ${id}  ${state}  ${fmtCliTime(task.submitted_at)}  ${task.title || ''}`);
}

function requireKey(opts) {
  const key = readCliKey(opts);
  if (key) return key;
  console.error(`[Agent] ${t('taskMissingKey')}`);
  return '';
}

async function runTaskCommand(args) {
  const opts = parseTaskArgs(args);
  const sub = opts._[0] || 'help';
  const config = readAgentConfig();

  if (sub === 'help' || opts.help) {
    console.log(t('taskHelp'));
    console.log(t('taskHelpSubmit'));
    console.log(t('taskHelpList'));
    console.log(t('taskHelpGet'));
    console.log(t('taskHelpWait'));
    console.log(t('taskHelpCancel'));
    console.log(t('taskHelpOptions'));
    return;
  }

  const key = requireKey(opts);
  if (!key) { process.exitCode = 1; return; }

  if (sub === 'submit') {
    let text = typeof opts.text === 'string' ? opts.text : '';
    if (!text) text = (await readStdinText()).trim();
    if (!text) {
      console.error(`[Agent] ${t('taskTextRequired')}`);
      process.exitCode = 1;
      return;
    }
    const payload = { text };
    if (typeof opts.title === 'string' && opts.title) payload.title = opts.title;
    if (typeof opts['callback-url'] === 'string' && opts['callback-url']) payload.callback_url = opts['callback-url'];
    if (opts['expires-days']) payload.expires_in_days = Number(opts['expires-days']);
    if (typeof opts['idempotency-key'] === 'string' && opts['idempotency-key']) payload.idempotency_key = opts['idempotency-key'];
    const res = await openApiRequest(config, key, '/open/v1/tasks', { method: 'POST', body: payload });
    if (!res.ok) {
      console.error(`[Agent] ${t('taskRequestFailed', { status: res.status, error: res.data?.error || res.data?.code || '' })}`);
      process.exitCode = 1;
      return;
    }
    if (opts.json) { console.log(JSON.stringify(res.data, null, 2)); return; }
    console.log(`[Agent] ${t('taskSubmitted', { id: res.data.task_id })}`);
    if (res.data.deduped) console.log(`[Agent] ${t('taskDeduped')}`);
    console.log(`[Agent] ${t('taskExpiresAt', { time: fmtCliTime(res.data.expires_at) })}`);
    // submit --wait：提交后直接等结果，脚本里最常见的一步式用法
    if (opts.wait) await waitForTask(config, key, res.data.task_id, opts);
    return;
  }

  if (sub === 'list') {
    const params = new URLSearchParams();
    if (typeof opts.state === 'string' && opts.state) params.set('state', opts.state);
    if (opts.limit) params.set('limit', String(Number(opts.limit) || 20));
    const res = await openApiRequest(config, key, `/open/v1/tasks?${params.toString()}`);
    if (!res.ok) {
      console.error(`[Agent] ${t('taskRequestFailed', { status: res.status, error: res.data?.error || res.data?.code || '' })}`);
      process.exitCode = 1;
      return;
    }
    if (opts.json) { console.log(JSON.stringify(res.data, null, 2)); return; }
    const tasks = res.data.tasks || [];
    if (!tasks.length) { console.log(`[Agent] ${t('taskNone')}`); return; }
    for (const task of tasks) printTaskRow(task);
    return;
  }

  if (sub === 'get' || sub === 'wait' || sub === 'cancel') {
    const taskId = opts._[1];
    if (!taskId) {
      console.error(`[Agent] ${t('taskIdRequired')}`);
      process.exitCode = 1;
      return;
    }
    if (sub === 'cancel') {
      const res = await openApiRequest(config, key, `/open/v1/tasks/${taskId}/cancel`, { method: 'POST', body: {} });
      if (!res.ok) {
        console.error(`[Agent] ${t('taskRequestFailed', { status: res.status, error: res.data?.error || res.data?.code || '' })}`);
        process.exitCode = 1;
        return;
      }
      if (opts.json) { console.log(JSON.stringify(res.data, null, 2)); return; }
      console.log(`[Agent] ${t('taskCanceled', { id: taskId })}`);
      return;
    }
    if (sub === 'wait') { await waitForTask(config, key, taskId, opts); return; }
    const res = await openApiRequest(config, key, `/open/v1/tasks/${taskId}`);
    if (!res.ok) {
      console.error(`[Agent] ${t('taskRequestFailed', { status: res.status, error: res.data?.error || res.data?.code || '' })}`);
      process.exitCode = 1;
      return;
    }
    if (opts.json) { console.log(JSON.stringify(res.data, null, 2)); return; }
    printTaskDetail(res.data);
    return;
  }

  console.error(`[Agent] ${t('taskUnknownSub', { sub })}`);
  process.exitCode = 1;
}

function printTaskDetail(task) {
  console.log(`[Agent] ${t('taskIdLabel')}: ${task.task_id}`);
  console.log(`[Agent] ${t('taskStateLabel')}: ${task.state}`);
  if (task.title) console.log(`[Agent] ${t('taskTitleLabel')}: ${task.title}`);
  console.log(`[Agent] ${t('taskSubmittedLabel')}: ${fmtCliTime(task.submitted_at)}`);
  if (task.started_at) console.log(`[Agent] ${t('taskStartedLabel')}: ${fmtCliTime(task.started_at)}`);
  if (task.finished_at) console.log(`[Agent] ${t('taskFinishedLabel')}: ${fmtCliTime(task.finished_at)}`);
  const content = task.result?.content;
  const error = task.result?.error || task.rejected_reason;
  if (content) console.log(`\n${content}`);
  else if (error) console.log(`\n${t('taskFailedLabel')}: ${error}`);
}

/** 轮询到终态；退出码 0=成功 1=失败/取消/过期 2=超时 */
async function waitForTask(config, key, taskId, opts) {
  const timeoutMs = (Number(opts.timeout) || 600) * 1000;
  const intervalMs = (Number(opts.interval) || 3) * 1000;
  const startedAt = Date.now();
  const terminal = new Set(['succeeded', 'failed', 'canceled', 'expired']);
  console.log(`[Agent] ${t('taskWaiting', { id: taskId })}`);
  for (;;) {
    const res = await openApiRequest(config, key, `/open/v1/tasks/${taskId}`);
    if (!res.ok) {
      console.error(`[Agent] ${t('taskRequestFailed', { status: res.status, error: res.data?.error || '' })}`);
      process.exitCode = 1;
      return;
    }
    const task = res.data;
    if (terminal.has(task.state)) {
      if (opts.json) { console.log(JSON.stringify(task, null, 2)); }
      else printTaskDetail(task);
      process.exitCode = task.state === 'succeeded' ? 0 : 1;
      return;
    }
    if (Date.now() - startedAt > timeoutMs) {
      console.error(`[Agent] ${t('taskWaitTimeout', { id: taskId, seconds: Math.round(timeoutMs / 1000) })}`);
      process.exitCode = 2;
      return;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}


// --version / -v
if (command === '--version' || command === '-v') {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8'));
    console.log(`ai-helper-agent v${pkg.version}`);
  } catch (err) {
    console.error(`[Agent] ${t('readVersionFailed')}: ${err.message}`);
  }
  process.exit(0);
}

// ==================== start ====================
if (command === 'start') {
  const isBg = process.argv.includes('--background') || process.argv.includes('-b');

  // 用户主动启动时清除 .stopped 标记（否则 autostart guard 会阻止启动）
  try { const stopped = join(AGENT_DIR, '.stopped'); if (existsSync(stopped)) unlinkSync(stopped); } catch {}

  if (isBg) {
    ensureAgentDir();

    const existingConfig = readAgentConfig();
    if (await isRunning(existingConfig)) {
      console.log(`[Agent] ${t('agentAlreadyRunning')}`);
      process.exit(0);
    }

    const agentScript = resolve(process.argv[1]);

    const child = spawn(process.execPath, [
      ...process.execArgv,
      agentScript,
      'start',
      ...passArgs
    ], {
      detached: true,
      stdio: 'ignore',
      cwd: process.cwd(),
      env: { ...process.env },
      windowsHide: true
    });

    let spawnFailed = false;
    child.on('error', (err) => {
      spawnFailed = true;
      console.error(`[Agent] ${t('backgroundStartFailed')}: ${err.message}`);
      try { unlinkSync(PID_FILE); } catch {}
      process.exit(1);
    });

    // 健康检查：轮询 /api/status，最多等待 8 秒，确保服务真正就绪；
    // 最新版本查询与之并行，不额外拖慢启动
    const readyConfig = applyCliArgs(readAgentConfig(), passArgs);
    const [healthy, latestVersion] = await Promise.all([
      !spawnFailed && child.pid ? waitForAgentReady(readyConfig.port, readyConfig.host) : Promise.resolve(false),
      withDeadline(fetchLatestVersion(), 2500),
    ]);

    if (!spawnFailed && child.pid && healthy) {
      try {
        writeFileSync(PID_FILE, String(child.pid));
      } catch (err) {
        console.error(`[Agent] ${t('pidWriteFailed')}: ${err.message}`);
        process.exit(1);
      }
      child.unref();
      const currentVersion = readAgentVersion();
      printVersionLine(currentVersion);
      printLatestHint(currentVersion, latestVersion);
      console.log(`[Agent] ${t('agentStartedBg', { pid: child.pid })}`);
      console.log(`[Agent] ${t('stopHint')}`);
      console.log(`[Agent] ${t('statusHint')}`);
    } else if (!spawnFailed && child.pid && !healthy) {
      // 服务未在超时内就绪，清理 PID 文件并报错
      try { unlinkSync(PID_FILE); } catch {}
      console.error(`[Agent] ${t('backgroundStartFailed')}: health check timed out`);
      process.exit(1);
    }

    process.exit(spawnFailed ? 1 : 0);
  }

  // Foreground mode
  ensureAgentDir();
  try {
    writeFileSync(PID_FILE, String(process.pid));
  } catch (err) {
    console.error(`[Agent] ${t('pidWriteFailed')}: ${err.message}`);
  }

  const { startServer } = await import('../src/server.js');
  const { loadConfig } = await import('../src/config.js');

  console.log(`[Agent] ${t('agentStarting')}`);
  const currentVersion = readAgentVersion();
  printVersionLine(currentVersion);
  // 最新版本异步查询：服务先跑起来，查到结果再补一行提示，不阻塞启动
  scheduleLatestHint(currentVersion);

  const config = applyCliArgs(loadConfig(), passArgs);

  console.log(`[Agent] ${t('workingDir', { dir: config.workdir })}`);
  console.log(`[Agent] ${t('listeningAddr', { host: config.host, port: config.port })}`);

  startServer();

// ==================== stop ====================
} else if (command === 'stop') {
  const config = readAgentConfig();
  console.log(`[Agent] ${t('stoppingAgent')}`);

  const running = await isRunning(config);
  if (running) {
    let apiShutdownOk = false;
    try {
      const resp = await fetch(`http://${config.host}:${config.port}/api/shutdown`, {
        method: 'POST'
      });
      if (resp.ok) {
        try {
          const data = await resp.json();
          console.log(`[Agent] ${data.message || t('agentStopped')}`);
        } catch {
          // 服务端在发送响应后关闭连接，json() 可能读不到完整数据
          // 但 shutdown 请求已成功送达，服务正在关闭
          console.log(`[Agent] ${t('agentStopped')}`);
        }
        apiShutdownOk = true;
        removePidFile();
        process.exit(0);
      }
    } catch {
      // isRunning() 刚确认服务在线，fetch 出错说明服务端已关闭连接（shutdown 正在执行）
      // 视为关闭成功，不打印错误
      apiShutdownOk = true;
    }
    if (!apiShutdownOk) {
      console.log(`[Agent] ${t('apiShutdownFallback')}`);
    }
  }

  const pid = getPidFromFile();
  if (pid) {
    if (killByPid(pid)) {
      console.log(`[Agent] ${t('sigtermSent', { pid })}`);
    } else {
      console.log(`[Agent] ${t('processGone', { pid })}`);
    }
    removePidFile();
  } else if (!running) {
    console.log(`[Agent] ${t('agentNotRunning')}`);
  }

  process.exit(0);

// ==================== restart ====================
} else if (command === 'restart') {
  const isBg = process.argv.includes('--background') || process.argv.includes('-b');

  const config = readAgentConfig();
  const running = await isRunning(config);

  if (running) {
    console.log(`[Agent] ${t('stoppingAgent')}`);
    try {
      await fetch(`http://${config.host}:${config.port}/api/shutdown`, { method: 'POST' });
    } catch (err) {
      console.error(`[Agent] ${t('apiShutdownFailed')}: ${err.message}`);
    }
    const exited = await waitForExit(config, 8000);
    if (!exited) {
      console.log(`[Agent] ${t('waitTimeoutForceKill')}`);
    }
  }

  const pid = getPidFromFile();
  if (pid) {
    killByPid(pid);
    removePidFile();
    await new Promise(resolve => setTimeout(resolve, 500));
  }

  if (isBg) {
    ensureAgentDir();

    const agentScript = resolve(process.argv[1]);

    const child = spawn(process.execPath, [
      ...process.execArgv,
      agentScript,
      'start',
      ...passArgs
    ], {
      detached: true,
      stdio: 'ignore',
      cwd: process.cwd(),
      env: { ...process.env },
      windowsHide: true
    });

    let spawnFailed = false;
    child.on('error', (err) => {
      spawnFailed = true;
      console.error(`[Agent] ${t('backgroundRestartFailed')}: ${err.message}`);
      try { unlinkSync(PID_FILE); } catch {}
      process.exit(1);
    });

    // 健康检查与最新版本查询并行，不额外拖慢重启
    const readyConfig = applyCliArgs(readAgentConfig(), passArgs);
    const [healthy, latestVersion] = await Promise.all([
      !spawnFailed && child.pid ? waitForAgentReady(readyConfig.port, readyConfig.host) : Promise.resolve(false),
      withDeadline(fetchLatestVersion(), 2500),
    ]);

    if (!spawnFailed && child.pid && healthy) {
      try {
        writeFileSync(PID_FILE, String(child.pid));
      } catch (err) {
        console.error(`[Agent] ${t('pidWriteFailed')}: ${err.message}`);
        process.exit(1);
      }
      child.unref();
      const currentVersion = readAgentVersion();
      printVersionLine(currentVersion);
      printLatestHint(currentVersion, latestVersion);
      console.log(`[Agent] ${t('agentRestartedBg', { pid: child.pid })}`);
      console.log(`[Agent] ${t('stopHint')}`);
    } else if (!spawnFailed && child.pid && !healthy) {
      try { unlinkSync(PID_FILE); } catch {}
      console.error(`[Agent] ${t('backgroundRestartFailed')}: health check timed out`);
      process.exit(1);
    }

    process.exit(spawnFailed ? 1 : 0);
  }

  // Foreground mode
  console.log(`[Agent] ${t('agentRestarting')}`);
  const currentVersion = readAgentVersion();
  printVersionLine(currentVersion);
  scheduleLatestHint(currentVersion);
  ensureAgentDir();
  try {
    writeFileSync(PID_FILE, String(process.pid));
  } catch (err) {
    console.error(`[Agent] ${t('pidWriteFailed')}: ${err.message}`);
  }

  const { startServer: restartServer } = await import('../src/server.js');
  const { loadConfig: restartConfig } = await import('../src/config.js');
  const cfg = applyCliArgs(restartConfig(), passArgs);

  console.log(`[Agent] ${t('workingDir', { dir: cfg.workdir })}`);
  restartServer();

// ==================== _restart-helper (internal, two-phase restart wrapper) ====================
} else if (command === '_restart-helper') {
  const helperConfig = applyCliArgs({ port: 18910, host: '127.0.0.1' }, passArgs);
  const oldPidIdx = process.argv.indexOf('--old-pid');
  const oldPid = oldPidIdx > -1 ? parseInt(process.argv[oldPidIdx + 1], 10) : 0;
  const scriptIdx = process.argv.indexOf('--script');
  const agentScript = scriptIdx > -1 ? process.argv[scriptIdx + 1] : process.argv[1];

  const port = helperConfig.port;
  const host = helperConfig.host;
  const workdir = helperConfig.workdir || process.cwd();

  const log = (msg) => console.log(`[Agent Restart Helper] ${msg}`);
  log(tRestart('waitingOldExit', { pid: oldPid }));

  const waitForOldExit = (pid, timeoutMs = 15000) => new Promise((resolve) => {
    if (!pid) return resolve(true);
    const start = Date.now();
    const timer = setInterval(() => {
      try {
        process.kill(pid, 0);
      } catch {
        clearInterval(timer);
        resolve(true);
        return;
      }
      if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        log(tRestart('waitOldTimeout'));
        try { process.kill(pid, 'SIGKILL'); } catch {}
        resolve(false);
      }
    }, 200);
  });

  const waitForPortRelease = async (host, port, timeoutMs = 10000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const resp = await fetch(`http://${host}:${port}/api/status`);
        if (resp.ok) {
          await new Promise(r => setTimeout(r, 300));
          continue;
        }
      } catch {
        return true;
      }
    }
    return false;
  };

  (async () => {
    await waitForOldExit(oldPid);
    await waitForPortRelease(host, port);
    await new Promise(r => setTimeout(r, 500));

    log(tRestart('oldExited'));

    removePidFile();
    ensureAgentDir();

    const child = spawn(process.execPath, [
      ...process.execArgv,
      agentScript,
      'start',
      '--port', String(port),
      '--host', host,
      '--workdir', workdir
    ], {
      detached: true,
      stdio: 'ignore',
      cwd: process.cwd(),
      env: { ...process.env },
      windowsHide: true
    });

    let spawnFailed = false;
    child.on('error', (err) => {
      spawnFailed = true;
      log(`${tRestart('startupFailed')}: ${err.message}`);
      process.exit(1);
    });

    await new Promise(resolve => setTimeout(resolve, 1000));

    let healthy = false;
    if (!spawnFailed && child.pid) {
      try {
        const resp = await fetch(`http://${host}:${port}/api/status`);
        healthy = resp.ok;
      } catch {}
    }

    if (healthy && child.pid) {
      try {
        writeFileSync(PID_FILE, String(child.pid));
      } catch (err) {
        log(`${tRestart('pidWriteFailed')}: ${err.message}`);
      }
      child.unref();
      log(tRestart('newProcessStarted', { pid: child.pid }));
    } else if (!spawnFailed && child.pid) {
      log(tRestart('healthCheckFailed'));
    }

    process.exit(spawnFailed ? 1 : 0);
  })();

// ==================== status ====================
} else if (command === 'status') {
  const config = readAgentConfig();
  const running = await isRunning(config);

  console.log(`[Agent] ${t('agentStatus')}`);
  console.log(`[Agent] ${t('listeningAddr', { host: config.host, port: config.port })}`);
  console.log(`[Agent] ${t('runningStatus')}: ${running ? t('runningYes') : t('runningNo')}`);
  console.log(`[Agent] ${t('configFile')}: ${CONFIG_FILE}`);

  if (running) {
    try {
      const resp = await fetch(`http://${config.host}:${config.port}/api/status`);
      const data = await resp.json();
      console.log(`[Agent] ${t('version')}:     ${data.version}`);
    } catch (err) {
      console.error(`[Agent] ${t('getStatusFailed')}: ${err.message}`);
    }
  }

// ==================== paircode ====================
} else if (command === 'paircode') {
  const config = readAgentConfig();
  const running = await isRunning(config);

  if (!running) {
    console.log(`[Agent] ${t('agentNotRunningStartFirst')}`);
    process.exit(1);
  }

  const opts = parseTaskArgs(passArgs);
  const windowUrl = `http://${config.host}:${config.port}/api/pair/window`;
  // 本机来源免认证：CLI 与代理端同机，和 `stop` 的本地通道同级别
  const requestWindow = async (method, body) => {
    const resp = await fetch(windowUrl, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.success === false) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    return data;
  };
  const formatRemaining = (ms) => {
    const total = Math.max(0, Math.ceil(ms / 1000));
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  };

  try {
    if (opts.open) {
      const minutes = opts.open === true ? 5 : Number(opts.open);
      const data = await requestWindow('POST', { minutes: Number.isFinite(minutes) ? minutes : 5 });
      if (opts.json) {
        console.log(JSON.stringify(data, null, 2));
      } else {
        console.log(`[Agent] ${t('pairWindowOpened', { minutes: data.minutes, time: new Date(data.expiresAt).toLocaleTimeString() })}`);
        console.log('');
        console.log(`    ${data.code}`);
        console.log('');
        console.log(`[Agent] ${t('checkPaircodeInTerminal')}`);
      }
      process.exit(0);
    }

    if (opts.close) {
      const data = await requestWindow('DELETE');
      if (opts.json) {
        console.log(JSON.stringify(data, null, 2));
      } else {
        console.log(`[Agent] ${t(data.wasOpen ? 'pairWindowClosed' : 'pairWindowAlreadyClosed')}`);
      }
      process.exit(0);
    }

    const state = await requestWindow('GET');
    if (opts.json) {
      console.log(JSON.stringify(state, null, 2));
      process.exit(0);
    }
    if (state.open) {
      console.log(`[Agent] ${t('pairWindowState', { remaining: formatRemaining(state.remainingMs) })}`);
      console.log('');
      console.log(`    ${state.code}`);
    } else {
      console.log(`[Agent] ${t('pairWindowNone')}`);
      console.log('');
      console.log(`[Agent] ${t('checkPaircodeInTerminal')}`);
    }
  } catch (err) {
    console.error(`[Agent] ${t('pairWindowRequestFailed', { message: err.message })}`);
    process.exit(1);
  }

// ==================== task（外部任务命令行） ====================
} else if (command === 'task') {
  await runTaskCommand(passArgs);

// ==================== config ====================
} else if (command === 'config') {
  const config = readAgentConfig();
  console.log(`[Agent] ${t('currentConfig')}`);
  console.log(JSON.stringify(config, null, 2));
  console.log(`[Agent] ${t('configFileLocation', { path: CONFIG_FILE })}`);

// ==================== update ====================
} else if (command === 'update') {
  const checkOnly = rawArgs.includes('--check');
  const { getRegistryUrl, getNpmPath, isEmbedded, getAgentPackageRoot } = await import('../src/install-mode.js');
  const { spawnSync } = await import('child_process');

  const npmPath = getNpmPath();
  const registry = getRegistryUrl();
  const registryArg = registry ? [`--registry=${registry}`] : [];
  const pkgRoot = getAgentPackageRoot();

  // 当前版本
  const pkgJson = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf-8'));
  const currentVersion = pkgJson.version;

  // 查询最新版
  const viewArgs = ['view', 'ai-helper-agent', 'version', ...registryArg];
  const viewResult = spawnSync(npmPath, viewArgs, { encoding: 'utf-8', shell: process.platform === 'win32' });
  const latestVersion = (viewResult.stdout || '').trim().split('\n').pop();

  if (!latestVersion || latestVersion === currentVersion) {
    console.log(`[Agent] ${t('updateLatest', { version: currentVersion })}`);
    process.exit(0);
  }

  if (checkOnly) {
    console.log(`[Agent] ${t('updateAvailable', { current: currentVersion, latest: latestVersion })}`);
    process.exit(0);
  }

  console.log(`[Agent] ${t('updateInstalling', { current: currentVersion, latest: latestVersion })}`);

  // 停止服务
  const config = readAgentConfig();
  if (await isRunning(config)) {
    try { await fetch(`http://${config.host}:${config.port}/api/shutdown`, { method: 'POST' }); } catch {}
    await waitForExit(config, 5000);
  }

  // 执行更新
  let installArgs;
  if (isEmbedded()) {
    // 内嵌模式：更新到 app/ 目录
    const appDir = join(AGENT_DIR, 'app');
    installArgs = ['install', 'ai-helper-agent@latest', ...registryArg, '--no-audit', '--no-fund', '--prefix', appDir];
  } else {
    // npm -g 模式：全局更新
    installArgs = ['install', '-g', 'ai-helper-agent@latest', ...registryArg, '--no-audit', '--no-fund'];
  }

  const installResult = spawnSync(npmPath, installArgs, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (installResult.status !== 0) {
    console.error(`[Agent] ${t('updateFailed')}`);
    process.exit(1);
  }

  // 重启
  console.log(`[Agent] ${t('updateSuccess', { version: latestVersion })}`);
  const agentScript = resolve(process.argv[1]);
  spawn(process.execPath, [agentScript, 'start', '-b'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();

// ==================== uninstall ====================
} else if (command === 'uninstall') {
  // 停止服务
  const config = readAgentConfig();
  if (await isRunning(config)) {
    try { await fetch(`http://${config.host}:${config.port}/api/shutdown`, { method: 'POST' }); } catch {}
    await waitForExit(config, 5000);
  }
  const pid = getPidFromFile();
  if (pid) { killByPid(pid); removePidFile(); }

  // 移除自启（跨平台统一走 autostart 模块）
  const { disableAutostart } = await import('../src/autostart.js');
  disableAutostart();

  console.log(`[Agent] ${t('uninstallAutostartRemoved')}`);

  // 移除 runtime/ app/ bin/ (保留数据)
  const { rmSync } = await import('fs');
  const dirsToRemove = [join(AGENT_DIR, 'runtime'), join(AGENT_DIR, 'app'), join(AGENT_DIR, 'bin')];
  for (const dir of dirsToRemove) {
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
  try { unlinkSync(join(AGENT_DIR, 'INSTALL_MANIFEST.json')); } catch {}
  try { unlinkSync(join(AGENT_DIR, 'mirrors.json')); } catch {}
  try { unlinkSync(join(AGENT_DIR, '.stopped')); } catch {}

  console.log(`[Agent] ${t('uninstallComplete', { dataDir: AGENT_DIR })}`);
  process.exit(0);

// ==================== autostart ====================
} else if (command === 'autostart') {
  const sub = rawArgs[1]; // 'on' | 'off'
  const { enableAutostart, disableAutostart } = await import('../src/autostart.js');

  if (sub === 'off') {
    const result = disableAutostart();
    if (!result.ok) {
      const detail = result.detail ? `: ${result.detail}` : '';
      console.error(`[Agent] ${t('autostartDisableFailed')}${detail}`);
      process.exit(1);
    }
    console.log(`[Agent] ${t('autostartDisabled')}`);
  } else if (sub === 'on') {
    // 显式开启自启时清除主动停止标记，否则下次登录会被 _autostart-guard 跳过
    try { const stopped = join(AGENT_DIR, '.stopped'); if (existsSync(stopped)) unlinkSync(stopped); } catch {}
    const result = enableAutostart();
    if (!result.ok) {
      const detail = result.detail ? `: ${result.detail}` : '';
      console.error(`[Agent] ${t('autostartEnableFailed')}${detail}`);
      process.exit(1);
    }
    console.log(`[Agent] ${t('autostartEnabled')}`);
  } else {
    console.log(`[Agent] ${t('autostartUsage')}`);
  }
  process.exit(0);

// ==================== _autostart-guard (internal, autostart wrapper) ====================
} else if (command === '_autostart-guard') {
  // 检查 .stopped 标记：用户主动停止后不自启
  const stoppedFile = join(AGENT_DIR, '.stopped');
  if (existsSync(stoppedFile)) {
    process.exit(0);
  }
  // 正常启动
  const agentScript = resolve(process.argv[1]);
  spawn(process.execPath, [agentScript, 'start', '-b'], {
    detached: true, stdio: 'ignore', windowsHide: true
  }).unref();
  process.exit(0);

// ==================== rag ====================
} else if (command === 'rag') {
  // 子命令：status（检测能力）/ install（一键安装 RAG 依赖）
  const sub = rawArgs[1];

  // 同步 CLI 语言，保证 RAG 检测日志与命令行界面语言一致
  const { setRagLang } = await import('../src/rag/detect.js');
  setRagLang(lang);

  if (sub === 'status') {
    const { detectRagAvailable, isNodeVersionSupported } = await import('../src/rag/detect.js');
    console.log(`[Agent] ${t('ragStatusTitle')}`);
    console.log(`[Agent] ${t('ragNodeVersion', { version: process.version })}`);
    if (!isNodeVersionSupported()) {
      console.log(`[Agent] ${t('ragNodeLow', { version: process.version })}`);
      process.exit(1);
    }
    const available = await detectRagAvailable();
    console.log(`[Agent] ${available ? t('ragAvailable') : t('ragNotAvailable')}`);
    process.exit(available ? 0 : 1);
  }

  if (sub === 'install') {
    console.log(`[Agent] ${t('ragInstalling')}`);
    // 与 API 一键安装共用同一命令构建：显式包名清单（ragDependencies）、
    // 在独立依赖目录安装（overrides 生效，且不随代理包 npm -g 升级被清理）
    const { buildRagInstallCommand } = await import('../src/rag/install.js');
    const { writeComponentManifest } = await import('../src/optional-deps.js');
    let cmd;
    try {
      // 安装根项目清单必须先落盘（overrides 生效 + npm 增量安装的依据）
      writeComponentManifest('rag');
      cmd = buildRagInstallCommand();
    } catch (err) {
      console.error(`[Agent] ${err.message}`);
      process.exit(1);
    }
    const npm = spawn(cmd.command, cmd.args, {
      cwd: cmd.cwd,
      shell: cmd.shell,
      stdio: 'inherit',
      env: { ...process.env },
      windowsHide: true
    });
    const code = await new Promise((resolvePromise) => {
      npm.on('error', (err) => {
        console.error(`[Agent] ${err.message}`);
        resolvePromise(1);
      });
      npm.on('close', resolvePromise);
    });
    if (code !== 0) {
      console.error(`[Agent] ${t('ragInstallFailed', { code })}`);
      console.error(`[Agent] ${t('ragRestartAdvice')}`);
      process.exit(1);
    }
    // 安装后验证（以实际加载结果为准；探测在全新子进程执行，见 detect.js R8 说明）
    const { detectRagAvailable, getLastRagProbeError } = await import('../src/rag/detect.js');
    const available = await detectRagAvailable();
    if (available) {
      console.log(`[Agent] ${t('ragInstallSuccess')}`);
    } else {
      // 附上子进程探测到的真实原因（便于定位）；失败时提示可尝试重启代理
      const reason = getLastRagProbeError();
      console.log(`[Agent] ${t('ragVerifyFailed')}${reason ? ` - ${reason}` : ''}`);
      console.log(`[Agent] ${t('ragRestartAdvice')}`);
    }
    process.exit(available ? 0 : 1);
  }

  // 未知/缺失子命令：显示用法
  if (sub) {
    console.error(`[Agent] ${t('ragUnknownSub', { sub })}`);
  }
  console.log(t('ragHelpUsage'));
  process.exit(1);

// ==================== asr ====================
} else if (command === 'asr') {
  // 子命令：status（检测能力）/ install（一键安装语音识别依赖）
  const sub = rawArgs[1];

  // 同步 CLI 语言，保证探测日志与命令行界面语言一致
  const { setAsrLang } = await import('../src/asr/detect.js');
  setAsrLang(lang);

  if (sub === 'status') {
    const { detectAsrAvailable, getLastAsrProbeError } = await import('../src/asr/detect.js');
    console.log(`[Agent] ${t('asrStatusTitle')}`);
    console.log(`[Agent] ${t('ragNodeVersion', { version: process.version })}`);
    const available = await detectAsrAvailable();
    console.log(`[Agent] ${available ? t('asrAvailable') : t('asrNotAvailable')}`);
    if (!available) {
      const reason = getLastAsrProbeError();
      if (reason) console.log(`[Agent] ${t('asrProbeError', { reason })}`);
    }
    // 依赖只是第一环，模型包是否就位由配置页展示（CLI 不读取模型目录以免耗时）
    console.log(`[Agent] ${t('asrModelHint')}`);
    process.exit(available ? 0 : 1);
  }

  if (sub === 'install') {
    console.log(`[Agent] ${t('asrInstalling')}`);
    // 与 API 一键安装共用同一命令构建：显式包名清单（asrDependencies）、
    // 在独立依赖目录安装（不随代理包 npm -g 升级被清理，与 RAG 互不影响）
    const { buildAsrInstallCommand } = await import('../src/asr/install.js');
    const { writeComponentManifest } = await import('../src/optional-deps.js');
    let cmd;
    try {
      // 安装根项目清单必须先落盘（npm 增量安装的依据）
      writeComponentManifest('asr');
      cmd = buildAsrInstallCommand();
    } catch (err) {
      console.error(`[Agent] ${err.message}`);
      process.exit(1);
    }
    const npm = spawn(cmd.command, cmd.args, {
      cwd: cmd.cwd,
      shell: cmd.shell,
      stdio: 'inherit',
      env: { ...process.env },
      windowsHide: true
    });
    const code = await new Promise((resolvePromise) => {
      npm.on('error', (err) => {
        console.error(`[Agent] ${err.message}`);
        resolvePromise(1);
      });
      npm.on('close', resolvePromise);
    });
    if (code !== 0) {
      console.error(`[Agent] ${t('asrInstallFailed', { code })}`);
      console.error(`[Agent] ${t('asrRestartAdvice')}`);
      process.exit(1);
    }
    // 安装后验证（以全新子进程的实际加载结果为准，见 detect.js R8 说明）
    const { detectAsrAvailable, getLastAsrProbeError } = await import('../src/asr/detect.js');
    const available = await detectAsrAvailable({ force: true });
    if (available) {
      console.log(`[Agent] ${t('asrInstallSuccess')}`);
    } else {
      const reason = getLastAsrProbeError();
      console.log(`[Agent] ${t('asrVerifyFailed')}${reason ? ` - ${reason}` : ''}`);
      console.log(`[Agent] ${t('asrRestartAdvice')}`);
    }
    console.log(`[Agent] ${t('asrModelHint')}`);
    process.exit(available ? 0 : 1);
  }

  // 未知/缺失子命令：显示用法
  if (sub) {
    console.error(`[Agent] ${t('asrUnknownSub', { sub })}`);
  }
  console.log(t('asrHelpUsage'));
  process.exit(1);

// ==================== help ====================
} else {
  printHelp();
}
