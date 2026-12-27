// agent/src/server.js - HTTP Router + WebSocket 服务器
import http from 'http';
import { WebSocketServer } from 'ws';
import { readFileSync, writeFileSync, createWriteStream, createReadStream, statSync, existsSync, realpathSync, watch } from 'fs';
import { readFile, writeFile, readdir, stat, unlink, rmdir, chmod, mkdir, rename } from 'fs/promises';
import { join, dirname, basename, resolve, isAbsolute, relative, sep } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { ZipArchive } from 'archiver';
import { homedir, tmpdir } from 'os';
import { spawn } from 'child_process';
import { randomBytes } from 'crypto';
import os from 'os';
import { loadConfig, saveConfig, setConfigLang } from './config.js';
import { getSessionWorkdir, bindSessionWorkdir, unbindSessionWorkdir, isValidSessionId, getBaseSessionId } from './session-workdirs.js';
import { verifyToken, startPairCodeRotation, stopPairCodeRotation, handlePairRequest, openPairWindow, closePairWindow, getPairWindow, setAuthLang } from './auth.js';
import { checkPath, checkCommand, normalizePathFormat, setSecurityLang, isHardBlocked } from './security.js';
import { moveToTrash, restoreFromTrash, listTrash, startPeriodicCleanup, stopPeriodicCleanup, setTrashLang } from './trash.js';
import { executeCommand, executeCommandSync, addWsClient, disconnectWsClient, killProcess, detachProcess, getRunningProcesses, setExecutorLang } from './executor.js';
import { setConsoleOutput, setLoggerLocale, logAuth, logFs, logExec, logSecurity, logSystem, logError, queryLogs, getLogDates } from './logger.js';
import { initSearchTools, getSearchToolsAvailable, searchFiles, searchContent, setSearchLang } from './search.js';
import { detectRagAvailable, isRagAvailable, resetRagDetection, setRagLang, getLastRagProbeError } from './rag/detect.js';
import { startRagInstall, getRagInstallStatus, stopRagInstall, maybeAutoRestoreRagDeps } from './rag/install.js';
import { closeEmbedWorker } from './rag/embedding/worker-client.js';
import { detectAsrAvailable, isAsrAvailable, resetAsrDetection, setAsrLang, getLastAsrProbeError } from './asr/detect.js';
import { startAsrInstall, getAsrInstallStatus, stopAsrInstall } from './asr/install.js';
import { asrRouter, isDepsIndependentPath as isAsrDepsIndependentPath, resolveAsrModels } from './asr/routes.js';
import { createAsrSessionManager } from './asr/session.js';
import { getAsrConfig } from './asr/config.js';
import { warmupAsrEngines, closeOfflinePool } from './asr/offline-pool.js';
import { memoryRouter } from './memory/routes.js';
import { stopProcessTree } from './process-tree.js';
import {
  isTerminalAvailable,
  createTerminalSession,
  listTerminalSessions,
  closeTerminalSession,
  closeAllTerminalSessions,
  attachTerminalClient,
  detachTerminalClient,
  handleTerminalClientMessage,
} from './terminal.js';
import {
  startTerminalInstall,
  getTerminalInstallStatus,
  stopTerminalInstall,
  maybeAutoInstallTerminalDeps,
} from './terminal/install.js';
import {
  parseTargetRange,
  buildFallbackTarget,
  compareVersions,
  isMajorMinorAhead,
  isUpdateAvailable,
  parseNpmViewVersions
} from './version-compat.js';
import {
  initializeMcpRegistry,
  shutdownMcpRegistry,
  getMcpServersStatus,
  getMcpTools,
  callMcpTool,
  connectMcpServer,
  disconnectMcpServer,
  loadMcpConfig,
  addMcpServer,
  removeMcpServer,
  toggleMcpServer,
  setMcpRegistryLang
} from './mcp/registry.js';
import {
  initializeSkillRegistry,
  getSkillList,
  getSkill,
  toggleSkill,
  runSkill,
  importSkill,
  removeSkill,
  reloadSkills,
  getAgentSkillPrompts,
  getAgentSkillPrompt,
  getSkillsDir,
  setSkillRegistryLang
} from './skill/registry.js';
import { saveMarkdownSkill, importMarkdownSkillFromZip, importMarkdownSkillFromUrl, setSkillLoaderLang } from './skill/loader.js';
import { setSkillExecutorLang } from './skill/executor.js';
import { exportMarkdownSkillToZip, setMarkdownLoaderLang } from './skill/markdown-loader.js';
import { handleProjectRequest, isProjectApiPath } from './project/routes.js';
import { openApiRouter, extApiRouter } from './openapi/routes.js';
import { startTaskSweeper } from './openapi/tasks.js';
import { setProjectLang, getProjectSkillPrompt } from './project/context.js';
import { setMcpClientLang } from './mcp/client.js';
import { getRequestI18n, t, parseAcceptLanguage } from './i18n.js';
import { pickDirectoryNative, cancelPickDirectory } from './directory-picker.js';
import { buildBrowsePayload, BrowseError, createBrowseRateLimiter } from './dir-browse.js';
import { extractImagesHandler } from './documents/routes.js';
import {
  discoverRepos,
  pickRepo,
  clearRepoDiscoveryCache,
  resetGitAvailability,
  getScopePrefix,
  normalizeScopedPath,
  getStatus as getGitStatus,
  getDiff as getGitDiff,
  getCommitDiff as getGitCommitDiff,
  stagePaths,
  unstagePaths,
  discardPaths,
  commitChanges,
  getLog as getGitLog,
  getLogAuthors,
  getFileHistory,
  getBlame,
  addToGitignore,
  getGitignore,
  removeGitignoreRule,
  saveGitignore,
  getInfoExclude,
  saveInfoExclude,
  getReflog,
  getRemotes,
  getWorktrees,
  addWorktree,
  removeWorktree,
  pruneWorktrees,
  setWorktreeLocked,
  getCommitDetail,
  getBranches as getGitBranches,
  checkoutBranch,
  createBranch as createGitBranch,
  checkoutRemoteBranch,
  deleteBranch,
  renameBranch,
  mergeBranch,
  deleteRemoteBranch,
  setBranchUpstream,
  getTags,
  createTag,
  deleteTag,
  pushTag,
  revertCommit,
  cherryPickCommit,
  runRemoteGit,
  stashSave,
  getStashes,
  getStashDiff,
  runStashAction,
  undoLastCommit,
  discardAllChanges,
  cleanUntrackedFiles,
  resolveConflict,
  continueOperation,
  abortOperation,
  resetTo,
  checkoutDetached,
  compareRefs,
  squashCommits,
  createBranchAt,
  addRemote as addGitRemote,
  removeRemote as removeGitRemote,
  renameRemote as renameGitRemote,
  setRemoteUrl as setGitRemoteUrl,
  getWebUrl,
  initRepo as initGitRepo,
} from './git.js';

// 目录浏览频控：按配对扩展（extId）限速，防止被刷成目录枚举器
const browseRateLimiter = createBrowseRateLimiter();

// Server-level i18n helper (uses env/CLI language)
const serverLang = parseAcceptLanguage();
const ln = (key, params) => t(serverLang, `server.${key}`, params);
import XLSX from 'xlsx';

const __dirname = dirname(fileURLToPath(import.meta.url));
const AGENT_VERSION = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf-8')).version;
const AGENT_START_TIME = Date.now();

/**
 * 计算多个路径的共同父目录（跨平台，正确处理 Windows 盘符）
 * 用 path.dirname + path.relative 替代手工 split('/')，避免破坏盘符（如 /C:/Users）
 * @param {string[]} paths - 绝对路径数组
 * @returns {string} 共同父目录（始终为目录路径）
 */
function computeCommonParent(paths) {
  if (!paths || paths.length === 0) return '';
  let common = dirname(resolve(paths[0]));
  for (let i = 1; i < paths.length; i++) {
    const p = resolve(paths[i]);
    // 逐层上移 common，直到 p 落在 common 之下或 common 已到根
    while (true) {
      const parent = dirname(common);
      if (parent === common) break; // 已到根目录（如 / 或 C:\）
      const rel = relative(common, p);
      // rel 为空表示同路径；不以 '..' 开头且非绝对路径表示 p 在 common 之下
      if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) break;
      common = parent;
    }
  }
  return common;
}

/**
 * 跨平台 ZIP 打包（使用 archiver，替换 spawn zip）
 * @param {string[]} sourceNames - 源文件/目录名（basename）
 * @param {string} cwd - 工作目录（压缩时以此为当前目录）
 * @param {string} outputPath - 输出 ZIP 文件路径
 * @returns {Promise<Buffer>} ZIP 文件 Buffer
 */
async function createZipBuffer(sourceNames, cwd, outputPath) {
  return new Promise((resolve, reject) => {
    const output = createWriteStream(outputPath);
    const archive = new ZipArchive({ zlib: { level: 9 } });
    const chunks = [];

    output.on('close', () => {
      resolve(Buffer.concat(chunks));
    });
    output.on('error', reject);

    archive.on('error', reject);
    archive.on('data', (chunk) => chunks.push(chunk));

    archive.pipe(output);

    for (const name of sourceNames) {
      const fullPath = join(cwd, name);
      try {
        const s = statSync(fullPath);
        if (s.isDirectory()) {
          archive.directory(fullPath, name);
        } else {
          archive.file(fullPath, { name });
        }
      } catch {
        // 跳过不存在的文件
      }
    }

    archive.finalize();
  });
}

const MAX_BODY_SIZE = 200 * 1024 * 1024; // 200MB（JSON body 解析上限，旧 base64 上传受此限制）
const MAX_SEARCH_RESULTS = 5000;         // 单次搜索最大结果数
const PID_FILE = join(homedir(), '.ai-helper-agent', 'agent.pid');
const DEFAULT_MAX_SIZE = 50 * 1024 * 1024; // 文件默认大小限制（read/list 等读取操作）
const MAX_UPLOAD_SIZE = 200 * 1024 * 1024; // 流式上传最大 200MB（与 MAX_BODY_SIZE 一致，流式无 base64 膨胀，实际可传 200MB 原文件）

/**
 * 规范化调用方传入的排除 glob：仅接受字符串数组，限制数量与单条长度
 * @param {*} raw
 * @returns {string[]}
 */
function sanitizeExcludeGlobs(raw) {
  // 兼容调用方误传单个字符串的情况
  const list = Array.isArray(raw) ? raw : (typeof raw === 'string' ? [raw] : []);
  return list
    .filter(g => typeof g === 'string' && g.trim())
    .map(g => g.trim().slice(0, 200))
    .slice(0, 20);
}

/**
 * 规范化 maxResults：非数字/非正数回退默认值，并限制上限
 * @param {*} raw
 * @param {number} fallback
 * @returns {number}
 */
function normalizeMaxResults(raw, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(Math.floor(n), MAX_SEARCH_RESULTS);
}

function detectShell() {
  const platform = os.platform();
  const envShell = process.env.SHELL || process.env.COMSPEC || '';

  if (platform === 'win32') {
    if (envShell.toLowerCase().includes('bash')) {
      return envShell;
    } else if (envShell.toLowerCase().includes('powershell')) {
      return envShell;
    } else if (envShell.toLowerCase().includes('cmd')) {
      return envShell;
    } else {
      const gitBashPaths = [
        'C:\\Program Files\\Git\\bin\\bash.exe',
        'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
        `${process.env.USERPROFILE}\\AppData\\Local\\Programs\\Git\\bin\\bash.exe`,
      ];
      for (const path of gitBashPaths) {
        try {
          if (existsSync(path)) {
            return path;
          }
        } catch {}
      }
      return 'cmd.exe';
    }
  }

  if (platform === 'darwin') {
    if (envShell.toLowerCase().includes('zsh')) {
      return envShell;
    } else if (envShell.toLowerCase().includes('bash')) {
      return envShell;
    }
    return '/bin/zsh';
  }

  if (envShell.toLowerCase().includes('bash')) {
    return envShell;
  } else if (envShell.toLowerCase().includes('zsh')) {
    return envShell;
  } else if (envShell.toLowerCase().includes('fish')) {
    return envShell;
  }
  return '/bin/bash';
}

/**
 * 异步检查文件/目录是否存在
 */
async function exists(path) {
  try { await stat(path); return true; }
  catch { return false; }
}

/**
 * 根据文件扩展名返回 MIME 类型
 */
function getMimeType(filePath) {
  const ext = (filePath.split('.').pop() || '').toLowerCase();
  const mimeMap = {
    txt: 'text/plain', md: 'text/markdown', json: 'application/json',
    js: 'application/javascript', mjs: 'application/javascript', ts: 'application/typescript',
    jsx: 'text/jsx', tsx: 'text/tsx',
    html: 'text/html', htm: 'text/html', css: 'text/css', scss: 'text/x-scss', less: 'text/x-less',
    xml: 'application/xml', yaml: 'text/yaml', yml: 'text/yaml',
    py: 'text/x-python', java: 'text/x-java', c: 'text/x-c', cpp: 'text/x-c++', h: 'text/x-c',
    go: 'text/x-go', rs: 'text/x-rust', rb: 'text/x-ruby', php: 'text/x-php',
    sql: 'text/x-sql', sh: 'text/x-sh', bash: 'text/x-sh', zsh: 'text/x-sh',
    cfg: 'text/plain', ini: 'text/plain', toml: 'text/plain', conf: 'text/plain',
    log: 'text/plain', csv: 'text/csv', tsv: 'text/tab-separated-values',
    env: 'text/plain', vue: 'text/x-vue', svelte: 'text/x-svelte', astro: 'text/x-astro', rtf: 'application/rtf',
    svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon',
    pdf: 'application/pdf',
    doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    zip: 'application/zip', gz: 'application/gzip', tar: 'application/x-tar',
    mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm',
  };
  return mimeMap[ext] || 'application/octet-stream';
}

const PLATFORM_INFO = {
  platform: os.platform(),
  platformName: (() => {
    const map = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' };
    return map[os.platform()] || os.platform();
  })(),
  arch: os.arch(),
  hostname: os.hostname(),
  shell: detectShell(),
  homeDir: os.homedir(),
  nodeVersion: process.version
};

/**
 * 判断请求来源是否允许跨域读取响应
 * 安全策略：仅放行 Chrome 扩展来源（chrome-extension://<id>）。
 *   - 恶意网页（http/https origin）不返回 ACAO，浏览器阻止其跨域读取（保护无认证端点 /api/status、/api/pair 等）
 *   - 无 Origin 的请求（curl / 本地脚本）：不设 ACAO，非浏览器客户端不受 CORS 限制仍可访问
 *   - 扩展请求：返回其 Origin，扩展 fetch 可正常跨域读取
 */
function getAllowedOrigin(req) {
  const origin = req?.headers?.origin;
  if (typeof origin === 'string' && origin.startsWith('chrome-extension://')) {
    return origin;
  }
  return null;
}

/**
 * JSON 响应辅助
 */
function jsonResponse(res, status, data) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Memory-Caller',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS'
  };
  const allowedOrigin = getAllowedOrigin(res.req);
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
    headers['Vary'] = 'Origin';
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(data));
}

/**
 * 终端依赖不可用时的降级响应：顺带触发一次后台自动安装（带冷却，不阻塞本次请求）
 * @param {import('http').ServerResponse} res
 * @param {Function} t 请求级翻译函数
 * @returns {void}
 */
function terminalUnavailableResponse(res, t) {
  let started = false;
  try {
    started = maybeAutoInstallTerminalDeps(t).started === true;
  } catch (err) {
    console.warn('[Terminal] auto install failed to start:', err?.message || err);
  }
  // 已在安装中同样回 pty_installing：插件端据此轮询进度并自动重连
  const installing = started || getTerminalInstallStatus().running === true;
  return jsonResponse(res, 503, {
    success: false,
    code: installing ? 'pty_installing' : 'pty_unavailable',
    error: installing ? t('error.terminalInstalling') : t('error.terminalUnavailable'),
  });
}

/**
 * 解析请求 body（带大小限制）
 */
function parseBody(req) {
  const { t } = getRequestI18n(req);
  return new Promise((resolve, reject) => {
    const contentLength = parseInt(req.headers['content-length'] || '0', 10);
    if (contentLength > MAX_BODY_SIZE) {
      reject(new Error(t('error.bodyTooLarge')));
      return;
    }

    const chunks = [];
    let totalSize = 0;

    req.on('data', (chunk) => {
      totalSize += chunk.length;
      if (totalSize > MAX_BODY_SIZE) {
        reject(new Error(t('error.bodyTooLarge')));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const body = Buffer.concat(chunks).toString();
      // 空 body 视为 {}（兼容无 body 的 POST 请求，如 /api/skill/reload）
      if (body.trim() === '') { resolve({}); return; }
      try { resolve(JSON.parse(body)); }
      catch { reject(new Error(t('error.invalidJson'))); }
    });

    req.on('error', () => reject(new Error(t('error.readRequestFailed'))));
  });
}

/**
 * 执行 npm 命令并收集输出
 * 非 Windows 下以独立进程组运行，超时整树终止，避免 SIGTERM 只杀 shell 留下孤儿 npm
 * @param {string[]} args - npm 参数（纯静态或经严格校验，不含用户原始输入）
 * @param {number} timeoutMs - 超时毫秒数
 * @returns {Promise<{success: boolean, code?: number, error?: string, stdout: string, stderr: string}>}
 */
function runNpmCommand(args, timeoutMs) {
  return new Promise((resolvePromise) => {
    const isWin = process.platform === 'win32';
    const npm = spawn(isWin ? 'npm.cmd' : 'npm', args, {
      shell: isWin,
      detached: !isWin,
      env: { ...process.env },
      windowsHide: true
    });
    const stdout = [];
    const stderr = [];
    npm.stdout.on('data', d => stdout.push(d.toString()));
    npm.stderr.on('data', d => stderr.push(d.toString()));

    let settled = false;
    let timer = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolvePromise(result);
    };
    npm.on('error', (err) => finish({ success: false, error: err.message, stdout: '', stderr: '' }));
    timer = setTimeout(() => {
      finish({ success: false, error: 'timeout', stdout: stdout.join(''), stderr: stderr.join('') });
      stopProcessTree(npm, { graceMs: 5000 }).catch(() => {});
    }, timeoutMs);
    timer.unref();
    npm.on('close', (code) => finish({ success: code === 0, code, stdout: stdout.join(''), stderr: stderr.join('') }));
  });
}

/**
 * 解析 multipart/form-data，提取文件数据
 * @param {http.IncomingMessage} req
 * @returns {Promise<{fileBuffer: Buffer, fileName: string, mimeType: string}>}
 */
function parseMultipartBody(req) {
  const { t } = getRequestI18n(req);
  return new Promise((resolve, reject) => {
    const contentType = req.headers['content-type'] || '';
    const boundaryMatch = contentType.match(/boundary=(.+)/);
    if (!boundaryMatch) {
      reject(new Error(t('error.invalidMultipart')));
      return;
    }
    const boundary = boundaryMatch[1].trim();
    const boundaryBuffer = Buffer.from('--' + boundary);

    const contentLength = parseInt(req.headers['content-length'] || '0', 10);
    if (contentLength > MAX_BODY_SIZE) {
      reject(new Error(t('error.fileTooLarge')));
      return;
    }

    const chunks = [];
    let totalSize = 0;

    req.on('data', (chunk) => {
      totalSize += chunk.length;
      if (totalSize > MAX_BODY_SIZE) {
        reject(new Error(t('error.fileTooLarge')));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const buffer = Buffer.concat(chunks);

      // 找到文件部分的起始位置
      const startIdx = buffer.indexOf(boundaryBuffer) + boundaryBuffer.length + 2; // +2 for \r\n
      if (startIdx < boundaryBuffer.length + 2) {
        reject(new Error(t('error.malformedMultipart')));
        return;
      }

      // 找 headers 结束位置（\r\n\r\n）
      const headersEnd = buffer.indexOf('\r\n\r\n', startIdx);
      if (headersEnd === -1) {
        reject(new Error(t('error.malformedMultipartHeaders')));
        return;
      }

      // 解析 headers
      const headersStr = buffer.slice(startIdx, headersEnd).toString();
      const dispMatch = headersStr.match(/filename="([^"]*)"/);
      const fileName = dispMatch ? dispMatch[1] : 'file';

      // 找数据结束位置（下一个 boundary）
      const dataStart = headersEnd + 4; // after \r\n\r\n
      const dataEnd = buffer.indexOf(boundaryBuffer, dataStart) - 2; // -2 for \r\n before boundary

      if (dataEnd <= dataStart) {
        reject(new Error(t('error.noFileData')));
        return;
      }

      const fileBuffer = buffer.slice(dataStart, dataEnd);

      resolve({
        fileBuffer,
        fileName,
        mimeType: headersStr.match(/Content-Type:\s*(.+?)\r?\n/i)?.[1]?.trim() || 'application/octet-stream'
      });
    });

    req.on('error', () => reject(new Error(t('error.readFileFailed'))));
  });
}

// ==================== 会话级工作目录：请求级上下文 ====================

/** 跨平台路径比较归一（Windows 大小写不敏感） */
function normForCompare(p) {
  const s = String(p || '').replace(/\\/g, '/');
  return process.platform === 'win32' ? s.toLowerCase() : s;
}

/**
 * 解析本次请求的会话上下文（会话级工作目录的唯一入口）。
 *
 * 优先组：
 *   1. X-AIH-Workdir（扩展端冻结的执行期目录）：仅在等于该会话的注册值、
 *      或会话未注册但等于全局默认时采纳；否则忽略并记审计日志（继续走下一级）。
 *   2. 该 sessionId 的注册表值。
 *   3. 全局 config.workdir。
 *
 * 为什么带第 1 级：并行会话可能同时执行，扩展端会在任务派发时冻结目录；
 * 这一级把“冻结值”显式带到代端并留下审计痕迹，同时不构成提权——
 * 接受的条件仍是「该会话本就注册了这个目录」。
 *
 * @param {import('http').IncomingMessage} req
 * @returns {{ sessionId: string|null, workdir: string, globalWorkdir: string, registered: string|null, scope: 'session'|'default' }}
 */
export function resolveRequestScope(req) {
  const config = loadConfig();
  const globalWorkdir = resolve(normalizePathFormat(config.workdir));

  const rawId = req.headers['x-aih-session-id'];
  const sessionId = typeof rawId === 'string' && isValidSessionId(rawId) ? rawId : null;
  // 派生会话（子任务/子代理）没有自己的绑定：回落到主会话的注册值
  const baseSessionId = getBaseSessionId(sessionId);
  const registeredRaw = sessionId
    ? (getSessionWorkdir(sessionId) || (baseSessionId !== sessionId ? getSessionWorkdir(baseSessionId) : null))
    : null;
  const registered = registeredRaw ? resolve(normalizePathFormat(registeredRaw)) : null;

  let workdir = registered || globalWorkdir;
  const scope = registered ? 'session' : 'default';

  const rawDeclared = req.headers['x-aih-workdir'];
  if (typeof rawDeclared === 'string' && rawDeclared) {
    let declared = null;
    try {
      declared = resolve(normalizePathFormat(decodeURIComponent(rawDeclared)));
    } catch { declared = null; }

    if (declared) {
      const expected = registered || globalWorkdir;
      if (normForCompare(declared) === normForCompare(expected)) {
        workdir = declared;
      } else {
        // 冻结值已失效（例如会话绑定被改过）：宁可回落，也不按旧目录执行
        logSecurity('session_workdir_header_ignored', {
          sessionId,
          declared,
          effective: expected,
        });
      }
    }
  }

  return { sessionId, workdir, globalWorkdir, registered, scope };
}

/**
 * /api/exec 的 cwd 归一（导出供单测覆盖「缺省 / 相对 / 越界」三种语义）
 * - 缺省：用本会话有效目录
 * - 相对：按会话有效目录解析（checkPath 内部同规则）
 * - 绝对：越界即拒绝，hint 给出本会话目录，便于模型自我纠正而不是反复猜旧路径
 *
 * @param {string|undefined} cwd 模型给出的 cwd（可能缺省/相对/绝对）
 * @param {{ sessionId: string|null, workdir: string }} scope 请求作用域
 * @param {Function} tFn 翻译函数
 * @returns {Promise<{ requested: string, cwd: string, allowed: boolean, reason?: string, hint: string }>}
 */
export async function resolveExecCwd(cwd, scope, tFn) {
  const requested = typeof cwd === 'string' ? cwd.trim() : '';
  const candidate = requested || scope.workdir;
  const checked = await checkPath(candidate, tFn, scope);
  return {
    requested,
    cwd: checked.resolved,
    allowed: !!checked.allowed,
    reason: checked.reason,
    hint: scope.workdir,
  };
}

/**
 * 工作目录目标是否允许（全局切换与会话级绑定共用同一判据）
 *
 * 只禁止 **Agent 根目录本身**（`~/.ai-helper-agent`）与 **HARD_BLOCKED_PATHS 声明的敏感面**
 * （`config.json` / `pairings.json` / `logs` / `.trash` …）。
 * 其下其余子目录是合法工作区：默认 workdir 就是 `~/.ai-helper-agent/workspace`，
 * 若在此处把整棵子树一起封掉，用户连默认目录都切不回去。
 *
 * 判据与 checkPath 同源（复用 isHardBlocked）："能设为工作目录" ⊆ "设完后能读写"。
 * 否则绑定到 logs/ 这类目录会成功，但之后每次读写都被 403，用户只能看到一片报错。
 *
 * 大小写与符号链接变体（macOS 上 `.AI-HELPER-AGENT` 指向同一目录）也算根目录。
 *
 * @param {string} workdir 已 resolve 过的绝对路径
 * @returns {boolean}
 */
export function isWorkdirTargetAllowed(workdir) {
  const raw = String(workdir || '').trim();
  if (!raw) return false;

  const agentDir = resolve(join(homedir(), '.ai-helper-agent'));
  const target = resolve(normalizePathFormat(raw));

  // 目标可能尚不存在（待创建的目录），realpath 失败就按原路径判；
  // 两侧都归一，才能处理 macOS 的 /var → /private/var 与指向根目录的短链
  let targetReal = target;
  let agentReal = agentDir;
  try { agentReal = realpathSync(agentDir); } catch { /* 保留原值 */ }
  try { targetReal = realpathSync(target); } catch { /* 保留原值 */ }

  // 相对 Agent 目录的位置：'' = 根目录本身，'logs/x' = 其下子路径，null = 不在其内
  const insideAgent = (p, base) => {
    if (p === base) return '';
    return p.startsWith(base + sep) ? p.slice(base.length + 1) : null;
  };
  const rel = insideAgent(targetReal, agentReal) ?? insideAgent(target, agentDir);

  if (rel === '') return false; // Agent 根目录本身（含符号链接 / 大小写变体）
  if (rel) {
    // 与 checkPath 同源：HARD_BLOCKED_PATHS 里的敏感面设为 workdir 后每次读写都会被拦，
    // 不如在设置时就拒；其余子目录（workspace / skills / 自建目录）照旧放行
    return !isHardBlocked(join(agentDir, rel));
  }
  // 不在 Agent 目录内：仍用同一份清单兜底（如符号链接指向某个敏感文件）
  return !isHardBlocked(target) && !isHardBlocked(targetReal);
}

/**
 * 创建并启动服务器
 */
export function startServer() {
  const config = loadConfig();
  const { port, host } = config;

  // 开启终端日志输出
  setConsoleOutput(true);

  logSystem('server_start', { port, host, workdir: config.workdir, ...PLATFORM_INFO });

  // 异步初始化搜索工具检测
  let searchTools = { fd: false, rg: false };
  initSearchTools().then(result => { searchTools = result; });

  // 异步初始化 RAG 能力检测（Node 22+ 前置检查 + 子进程探测可选依赖；结果缓存，不阻塞启动）
  // 先同步启动日志语言，确保检测完成早于 listen 回调时日志语言也正确
  setRagLang(serverLang);
  // 检测失败且曾成功安装过依赖时自动恢复（npm -g 更新会清空包目录内依赖，用户零操作）
  detectRagAvailable().then((available) => {
    if (!available) maybeAutoRestoreRagDeps();
  });

  // 外部任务（Open API）保留策略：启动即跑一次，之后每 30 分钟清理过期/超保留期任务
  startTaskSweeper();

  // 防止 shutdown 并发执行
  let shuttingDown = false;
  // restart/update/shutdown 防重入 + 频率限制
  let agentOperationInProgress = false;
  let lastOperationTime = 0;
  const OPERATION_COOLDOWN_MS = 10000; // 10s 冷却，防 DoS

  // ==================== HTTP Server ====================
  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      console.error(`[Agent] ${ln('requestException')}:`, err);
      try {
        const { t } = getRequestI18n(req);
        jsonResponse(res, 500, { success: false, error: t('error.internal') });
      } catch {}
    });
  });

  async function handleRequest(req, res) {
    // 初始化国际化（根据 Accept-Language 头选择语言）
    const { t, lang } = getRequestI18n(req);

    // 将当前请求的语言同步到各子模块（用于模块内部硬编码中文的国际化）
    setConfigLang(lang);
    setAuthLang(lang);
    setSecurityLang(lang);
    setTrashLang(lang);
    setExecutorLang(lang);
    setSearchLang(lang);
    setRagLang(lang);
    setSkillExecutorLang(lang);
    setSkillLoaderLang(lang);
    setMarkdownLoaderLang(lang);
    setProjectLang(lang);
    setMcpClientLang(lang);

    // CORS 预检（仅放行 Chrome 扩展来源）
    if (req.method === 'OPTIONS') {
      const optHeaders = {
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Memory-Caller, X-AIH-Session-Id, X-AIH-Workdir, X-AIH-Identity',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS'
      };
      const allowedOrigin = getAllowedOrigin(req);
      if (allowedOrigin) {
        optHeaders['Access-Control-Allow-Origin'] = allowedOrigin;
        optHeaders['Vary'] = 'Origin';
      }
      res.writeHead(204, optHeaders);
      return res.end();
    }

    let url;
    try {
      url = new URL(req.url, `http://${host}:${port}`);
    } catch {
      return jsonResponse(res, 400, { success: false, error: t('error.invalidUrl') });
    }
    const pathname = url.pathname;

    // 每次请求重新加载配置（切换 workdir 后立即生效，避免启动快照过期）
    // 遮蔽 startServer 外层的启动快照 config；loadConfig 有 mtime 缓存，无变化时仅一次 statSync
    const config = loadConfig();

    // ---------- 无需认证的接口 ----------

    // 配对
    if (req.method === 'POST' && pathname === '/api/pair') {
      let body;
      try { body = await parseBody(req); }
      catch (err) { return jsonResponse(res, 400, { success: false, error: err.message }); }
      const result = await handlePairRequest(body.code, body.extensionId, t);
      if (result.success) {
        logAuth('pair_success', { extensionId: body.extensionId });
      } else {
        logAuth('pair_failed', { extensionId: body.extensionId, reason: result.error });
      }
      return jsonResponse(res, result.success ? 200 : 400, result);
    }

    // 配对窗口：显式开启一段限时窗口，让「已配对且在线」的用户也能拿到配对码添加新设备
    // 本机来源（CLI / 本机扩展）免认证；非本机来源需已配对 token，避免 0.0.0.0 监听时被白拿配对码
    if (pathname === '/api/pair/window' && (req.method === 'GET' || req.method === 'POST' || req.method === 'DELETE')) {
      const remoteIp = req.socket.remoteAddress || '';
      const isLocal = remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1' || remoteIp === 'localhost';
      if (!isLocal) {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
          logSecurity('pair_window_auth_missing', { remote: remoteIp });
          return jsonResponse(res, 401, { success: false, error: t('error.noToken') });
        }
        if (!verifyToken(authHeader.slice(7))) {
          logSecurity('pair_window_auth_invalid', { remote: remoteIp });
          return jsonResponse(res, 403, { success: false, error: t('error.invalidToken') });
        }
      }
      if (req.method === 'POST') {
        let body = {};
        try { body = await parseBody(req); } catch { body = {}; }
        const opened = openPairWindow(body.minutes);
        logAuth('pair_window_opened', { minutes: opened.minutes, local: isLocal });
        return jsonResponse(res, 200, { success: true, ...opened });
      }
      if (req.method === 'DELETE') {
        const closed = closePairWindow();
        logAuth('pair_window_closed', { local: isLocal });
        return jsonResponse(res, 200, { success: true, ...closed });
      }
      return jsonResponse(res, 200, { success: true, ...getPairWindow() });
    }

    // 健康检查 + 平台信息（无认证：仅返回必要的平台标识，不泄露 hostname/homeDir/shell 等宿主敏感信息）
    if (req.method === 'GET' && pathname === '/api/status') {
      return jsonResponse(res, 200, {
        success: true,
        version: AGENT_VERSION,
        running: true,
        platform: PLATFORM_INFO.platform,
        platformName: PLATFORM_INFO.platformName,
        arch: PLATFORM_INFO.arch,
        nodeVersion: PLATFORM_INFO.nodeVersion,
        searchTools: getSearchToolsAvailable(),
        ragAvailable: isRagAvailable(),
        // 语音输入：只暴露「依赖是否就绪」与「用户是否启用」，模型清单走 /api/asr/status
        asrDepsAvailable: isAsrAvailable(),
        asrEnabled: getAsrConfig().enabled,
      });
    }

    // Agent 关闭：本机来源（CLI stop）免认证，远程来源仍需认证（防止 0.0.0.0 监听时遭网络攻击）
    if (req.method === 'POST' && pathname === '/api/shutdown') {
      const remoteIp = req.socket.remoteAddress || '';
      const isLocal = remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1' || remoteIp === 'localhost';
      if (!isLocal) {
        // 远程来源：走正常认证流程
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
          logSecurity('shutdown_auth_missing', { path: pathname, remote: remoteIp });
          return jsonResponse(res, 401, { success: false, error: t('error.noToken') });
        }
        const extId = verifyToken(authHeader.slice(7));
        if (!extId) {
          logSecurity('shutdown_auth_invalid', { path: pathname, remote: remoteIp });
          return jsonResponse(res, 403, { success: false, error: t('error.invalidToken') });
        }
      }
      if (agentOperationInProgress) {
        return jsonResponse(res, 409, { success: false, error: t('error.operationInProgress') });
      }
      if (Date.now() - lastOperationTime < OPERATION_COOLDOWN_MS) {
        const wait = Math.ceil((OPERATION_COOLDOWN_MS - (Date.now() - lastOperationTime)) / 1000);
        return jsonResponse(res, 429, { success: false, error: t('error.tooFrequent', { wait }) });
      }
      agentOperationInProgress = true;
      lastOperationTime = Date.now();
      logSystem('shutdown', { reason: 'api_request', local: isLocal, remote: remoteIp });
      // 写入主动停止标记，阻止 autostart 自动拉起
      try { writeFileSync(join(homedir(), '.ai-helper-agent', '.stopped'), new Date().toISOString()); } catch {}
      jsonResponse(res, 200, { success: true, message: t('message.shuttingDown') });
      // 延迟 200ms 再关闭，确保响应数据已送达客户端（res.end() 仅写入缓冲区，不保证客户端已接收）
      setTimeout(() => shutdown(), 200);
      return;
    }

    // ---------- 外部任务开放 API（第三方用 API 密钥提交，无需配对 token） ----------
    // 必须位于配对鉴权之前：第三方调用方没有也不需要插件端的配对 token。
    if (pathname.startsWith('/open/v1')) {
      return openApiRouter(req, res, pathname, url, t);
    }

    // ---------- 需要认证的接口 ----------
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      logSecurity('auth_missing', { path: pathname });
      return jsonResponse(res, 401, { success: false, error: t('error.noToken') });
    }
    const token = authHeader.slice(7);
    const extId = verifyToken(token);
    if (!extId) {
      logSecurity('auth_invalid', { path: pathname });
      return jsonResponse(res, 403, { success: false, error: t('error.invalidToken') });
    }

    // 会话级工作目录：本次请求的有效目录（会话绑定 > 全局默认）。
    // 认证后才解析：配对 token 是唯一信任边界，未配对请求不应触及会话状态。
    const scope = resolveRequestScope(req);

    // ---------- 项目级资产（.ai-helper，仅 GET） ----------
    // 写接口在下方统一 body 解析后分发；这里先处理只读接口，避免 GET 落进 body 分支
    if (req.method === 'GET' && isProjectApiPath(pathname)) {
      const projectResult = await handleProjectRequest({
        method: 'GET', pathname, url, body: null, scope, t, lang,
      });
      if (projectResult) {
        return jsonResponse(res, projectResult.status, projectResult.data);
      }
    }

    // 心跳接口（需认证）：仅刷新 lastAuthTime 维持"插件在线"状态，不返回敏感信息
    if (req.method === 'GET' && pathname === '/api/heartbeat') {
      return jsonResponse(res, 200, { success: true, time: Date.now() });
    }

    // 重启 Agent（需认证）
    if (req.method === 'POST' && pathname === '/api/agent/restart') {
      if (agentOperationInProgress) {
        return jsonResponse(res, 409, { success: false, error: t('error.operationInProgress') });
      }
      if (Date.now() - lastOperationTime < OPERATION_COOLDOWN_MS) {
        const wait = Math.ceil((OPERATION_COOLDOWN_MS - (Date.now() - lastOperationTime)) / 1000);
        return jsonResponse(res, 429, { success: false, error: t('error.tooFrequent', { wait }) });
      }
      agentOperationInProgress = true;
      lastOperationTime = Date.now();
      logSystem('restart', { reason: 'api_request', extId });
      jsonResponse(res, 200, { success: true, message: t('message.restarting') });

      // 转成绝对路径，避免相对路径在 detached 子进程中失效
      const agentScript = resolve(process.argv[1]);
      const restartPort = config.port || 18910;
      const restartHost = config.host || '127.0.0.1';
      const restartWorkdir = resolve(config.workdir || process.cwd());
      const currentPid = process.pid;

      // spawn 两阶段重启包装器（detached，独立于老进程存活）
      // 包装器会先等老进程退出 + 端口释放，再启动新进程
      const child = spawn(process.execPath, [
        ...process.execArgv,
        agentScript,
        '_restart-helper',
        '--old-pid', String(currentPid),
        '--port', String(restartPort),
        '--host', restartHost,
        '--workdir', restartWorkdir,
        '--script', agentScript
      ], {
        detached: true,
        stdio: 'ignore',
        cwd: process.cwd(),
        env: { ...process.env },
        windowsHide: true
      });

      child.on('error', (err) => {
        logError('system', 'restart_spawn_failed', { error: err.message });
      });
      child.unref();

      // 延迟后关闭当前进程，让 _restart-helper 接管
      setTimeout(() => shutdown(), 500);
      return;
    }

    // 检测当前插件兼容区间内是否有可升级的 Agent 版本（只读，不安装/不重启）
    // 老版本 Agent 没有该路由会返回 404，插件端静默降级为不展示更新角标
    if (req.method === 'GET' && pathname === '/api/agent/update/check') {
      const rawTarget = (url.searchParams.get('target') || '').trim();
      const range = parseTargetRange(rawTarget);
      if (!range) {
        return jsonResponse(res, 400, { success: false, error: t('error.updateTargetInvalid') });
      }
      const viewResult = await runNpmCommand(['view', `ai-helper-agent@${range.raw}`, 'version', '--json'], 15000);
      const latest = viewResult.success ? parseNpmViewVersions(viewResult.stdout) : '';
      if (!latest) {
        logError('system', 'update_check_failed', { error: (viewResult.stderr || viewResult.error || 'no matching version').slice(-300) });
      }
      return jsonResponse(res, 200, {
        success: true,
        current: AGENT_VERSION,
        target: range.version,
        latest,
        available: isUpdateAvailable(AGENT_VERSION, latest)
      });
    }

    // 更新并重启 Agent（需认证）
    // 只允许在插件下发的兼容区间内更新（target 形如 "~2.7.10"）：
    // 由 npm 解析到同一 major.minor 下的最高 patch，避免应用市场插件端滞后时
    // 被更新到插件无法识别的新 minor/major 版本。
    // 老插件不传 target 时回落为 "~当前代理版本"，只做同小版本 patch 升级。
    if (req.method === 'POST' && pathname === '/api/agent/update') {
      if (agentOperationInProgress) {
        return jsonResponse(res, 409, { success: false, error: t('error.operationInProgress') });
      }
      // 与 RAG 依赖安装互斥（R2）：并发执行 npm 安装会互相影响
      if (getRagInstallStatus().running) {
        return jsonResponse(res, 409, { success: false, error: t('error.ragInstallInProgress') });
      }
      if (Date.now() - lastOperationTime < OPERATION_COOLDOWN_MS) {
        const wait = Math.ceil((OPERATION_COOLDOWN_MS - (Date.now() - lastOperationTime)) / 1000);
        return jsonResponse(res, 429, { success: false, error: t('error.tooFrequent', { wait }) });
      }

      let body;
      try { body = await parseBody(req); }
      catch (err) { return jsonResponse(res, 400, { success: false, error: err.message }); }

      // target 由插件按自身版本下发，仅接受 "~x.y.z"：~ 区间把升级锁在同一 major.minor 内
      const rawTarget = typeof body.target === 'string' ? body.target.trim() : '';
      let target = rawTarget;
      let range = parseTargetRange(rawTarget);
      let legacyFallback = false;
      if (!target) {
        // 兼容未传 target 的老插件：锚定代理自身 major.minor，只做同小版本 patch 升级。
        // 老插件无法表达兼容范围，用自身小版本最保守——不跨 minor、不降级，
        // 也避免直接升 latest 把老插件带到它无法识别的 major 版本。
        target = buildFallbackTarget(AGENT_VERSION);
        range = parseTargetRange(target);
        legacyFallback = true;
      }
      if (!range) {
        return jsonResponse(res, 400, { success: false, error: t('error.updateTargetInvalid') });
      }

      // 降级保护：已安装 Agent 的 major.minor 高于插件版本时，不允许用旧区间覆盖
      if (isMajorMinorAhead(AGENT_VERSION, range.version)) {
        return jsonResponse(res, 409, {
          success: false,
          error: t('error.agentNewerThanPlugin', { agent: AGENT_VERSION, target: range.version })
        });
      }

      agentOperationInProgress = true;
      lastOperationTime = Date.now();
      logSystem('update', { reason: 'api_request', extId, target, legacyFallback });

      const agentScript = resolve(process.argv[1]);
      const restartPort = config.port || 18910;
      const restartHost = config.host || '127.0.0.1';
      const restartWorkdir = resolve(config.workdir || process.cwd());
      const currentPid = process.pid;

      // 同步执行 npm 全局安装，完成后才返回结果（前端能收到真实成功/失败）
      (async () => {
        // 1) 先解析区间内的最高版本；区间无匹配时 view 失败，提示先升级插件
        const viewResult = await runNpmCommand(['view', `ai-helper-agent@${target}`, 'version', '--json'], 20000);
        const resolved = viewResult.success ? parseNpmViewVersions(viewResult.stdout) : '';
        if (!resolved) {
          agentOperationInProgress = false;
          lastOperationTime = 0; // 解析失败属空操作，不占用冷却
          logError('system', 'update_resolve_failed', { error: (viewResult.stderr || viewResult.error || 'no matching version').slice(-500) });
          jsonResponse(res, 200, {
            success: false,
            error: t('error.noCompatibleVersion', { target: target.slice(1) })
          });
          return;
        }

        // 已是区间内最新（或已装版本更高）：不重复安装与重启，避免同 minor 内降级
        // 老插件不传 target 时保持原语义（安装并重启），否则它会把 upToDate 误当成“正在重启”
        if (!legacyFallback && compareVersions(resolved, AGENT_VERSION) <= 0) {
          agentOperationInProgress = false;
          lastOperationTime = 0;
          logSystem('update_skipped', { version: resolved, current: AGENT_VERSION });
          jsonResponse(res, 200, {
            success: true,
            upToDate: true,
            version: resolved,
            message: t('message.updateAlreadyLatest', { version: resolved })
          });
          return;
        }

        // 2) 安装解析出的精确版本，避免安装时再次解析到更新的版本
        // 不指定 --registry，继承用户环境配置（公司内网/外网自适应）
        const result = await runNpmCommand(['install', '-g', `ai-helper-agent@${resolved}`, '--no-audit', '--no-fund'], 90000);
        if (!result.success) {
          // 更新失败：不重启，保持老进程运行，提示用户手动执行
          agentOperationInProgress = false; // 重置防重入标志，允许后续重试
          logError('system', 'update_npm_failed', { error: (result.error || result.stderr || '').slice(-500) });
          jsonResponse(res, 200, {
            success: false,
            error: t('error.updateFailed')
          });
          return;
        }

        // 更新成功：返回响应并触发两阶段重启
        logSystem('update_success', { from: AGENT_VERSION, to: resolved });
        jsonResponse(res, 200, { success: true, version: resolved, legacyFallback, message: t('message.updateSuccess') });

        // spawn 两阶段重启包装器
        const child = spawn(process.execPath, [
          ...process.execArgv,
          agentScript,
          '_restart-helper',
          '--old-pid', String(currentPid),
          '--port', String(restartPort),
          '--host', restartHost,
          '--workdir', restartWorkdir,
          '--script', agentScript
        ], {
          detached: true,
          stdio: 'ignore',
          cwd: process.cwd(),
          env: { ...process.env },
          windowsHide: true
        });

        child.on('error', (err) => {
          logError('system', 'update_restart_spawn_failed', { error: err.message });
        });
        child.unref();

        setTimeout(() => shutdown(), 500);
      })();
      return;
    }

    const maxSize = config.fileMaxSize || DEFAULT_MAX_SIZE;

    // 认证后的状态信息（不再下发 pairCode：配对码仅用于一次性配对，避免已配对端横向获取）
    if (req.method === 'GET' && pathname === '/api/status/detail') {
      const mem = process.memoryUsage();
      return jsonResponse(res, 200, {
        success: true,
        version: AGENT_VERSION,
        pairCodeTTL: config.pairCodeTTL,
        // workdir：本次请求的有效目录（带会话头且已绑定时为会话目录，否则为全局默认）
        workdir: scope.workdir,
        // defaultWorkdir：代理全局默认目录（未绑定会话的兜底），扩展端用它渲染「默认」态
        defaultWorkdir: config.workdir,
        scope: scope.scope,
        sessionId: scope.sessionId,
        sessionWorkdir: scope.registered,
        sessionWorkdirSupported: true,
        // 项目级资产（.ai-helper）能力位：旧版扩展据此隐藏入口
        projectAssetsSupported: true,
        allowedPaths: config.allowedPaths,
        commandTimeout: config.commandTimeout,
        fileMaxSize: config.fileMaxSize,       // 读取大小限制（/api/fs/read、/api/fs/download）
        uploadMaxSize: MAX_UPLOAD_SIZE,        // 上传大小限制（/api/fs/upload-stream，流式不占内存可更大）
        runningProcesses: getRunningProcesses(),
        resourceUsage: {
          memoryUsedMB: Math.round(mem.heapUsed / 1024 / 1024 * 100) / 100,
          memoryTotalMB: Math.round(mem.heapTotal / 1024 / 1024 * 100) / 100,
          memoryRssMB: Math.round(mem.rss / 1024 / 1024 * 100) / 100,
          uptimeSeconds: Math.round((Date.now() - AGENT_START_TIME) / 1000),
          cpuUser: process.cpuUsage().user,
          cpuSystem: process.cpuUsage().system
        },
        ...PLATFORM_INFO,
        searchTools: getSearchToolsAvailable(),
        ragAvailable: isRagAvailable(),
        asrDepsAvailable: isAsrAvailable(),
        asrEnabled: getAsrConfig().enabled,
      });
    }

    // === 文件上传（multipart/form-data，必须在通用 JSON body 解析之前） ===
    if (req.method === 'POST' && pathname === '/api/files/upload') {
      try {
        const { fileBuffer, fileName, mimeType } = await parseMultipartBody(req);

        // 安全校验：过滤危险字符 + basename 防路径穿越（.. 等）
        const safeName = basename(fileName.replace(/[/\\:*?"<>|]/g, '_')) || 'unnamed_file';
        // 落盘目录 = 本会话有效目录（会话绑定优先，未绑定跟全局）
        const destPath = join(scope.workdir, safeName);

        // 去重：如果文件已存在，添加后缀
        let finalPath = destPath;
        if (await exists(finalPath)) {
          const ext = safeName.lastIndexOf('.') > 0 ? safeName.substring(safeName.lastIndexOf('.')) : '';
          const base = safeName.substring(0, safeName.length - ext.length) || safeName;
          let counter = 1;
          while (await exists(finalPath)) {
            finalPath = join(scope.workdir, `${base}_${counter}${ext}`);
            counter++;
          }
        }

        // 确保工作目录存在
        await mkdir(scope.workdir, { recursive: true });

        // 写入文件
        await writeFile(finalPath, fileBuffer);

        logFs('upload', { path: finalPath, size: fileBuffer.length, mimeType });

        return jsonResponse(res, 200, {
          success: true,
          path: finalPath,
          name: safeName,
          size: fileBuffer.length
        });
      } catch (err) {
        logError('fs', 'upload_error', { error: err.message });
        return jsonResponse(res, 400, { success: false, error: t('exec.uploadFailed', { message: err.message }) });
      }
    }

    // === 流式文件上传（raw binary body，目标路径通过 query 传递，避免 base64 膨胀） ===
    // 必须在通用 JSON body 解析之前拦截，因为 body 是二进制而非 JSON
    if (req.method === 'POST' && pathname === '/api/fs/upload-stream') {
      const targetPath = url.searchParams.get('path');
      if (!targetPath || typeof targetPath !== 'string') {
        return jsonResponse(res, 400, { success: false, error: t('error.missingPath') });
      }
      const check = await checkPath(targetPath, t, scope);
      if (!check.allowed) {
        logSecurity('fs_upload_stream_blocked', { path: targetPath, reason: check.reason });
        return jsonResponse(res, 403, { success: false, error: check.reason });
      }

      const maxSize = MAX_UPLOAD_SIZE;
      const declaredSize = parseInt(req.headers['content-length'] || '0', 10);
      if (declaredSize > maxSize) {
        return jsonResponse(res, 400, { success: false, error: t('error.fileTooLargeDeclared', { declared: declaredSize, limit: maxSize }) });
      }

      await mkdir(dirname(check.resolved), { recursive: true });

      try {
        const written = await new Promise((resolve, reject) => {
          const ws = createWriteStream(check.resolved);
          let totalWritten = 0;
          let aborted = false;

          // 计数 + 超限保护（防止 Content-Length 造假或缺失）
          const onReqData = (chunk) => {
            totalWritten += chunk.length;
            if (totalWritten > maxSize) {
              aborted = true;
              try { ws.destroy(); } catch {}
              try { req.destroy(); } catch {}
              reject(new Error(t('error.fileSizeExceeded', { received: totalWritten, limit: maxSize })));
            }
          };
          req.on('data', onReqData);
          req.on('error', (err) => {
            if (aborted) return;
            aborted = true;
            try { ws.destroy(); } catch {}
            reject(err);
          });
          ws.on('error', (err) => {
            if (aborted) return;
            aborted = true;
            reject(err);
          });
          ws.on('finish', () => {
            if (aborted) return;
            resolve(totalWritten);
          });

          req.pipe(ws);
        });

        // 脚本文件剥离执行权限
        const SCRIPT_EXT_RE = /\.(sh|bash|zsh|py|js|mjs|rb|pl|php|lua)$/i;
        if (SCRIPT_EXT_RE.test(check.resolved)) {
          try { await chmod(check.resolved, 0o644); } catch {}
        }

        logFs('upload_stream', { path: check.resolved, size: written });
        return jsonResponse(res, 200, { success: true, size: written, path: check.resolved });
      } catch (err) {
        logError('fs', 'upload_stream_error', { path: check.resolved, error: err.message });
        try { await unlink(check.resolved); } catch {}  // 清理半成品文件
        return jsonResponse(res, 400, { success: false, error: t('exec.uploadFailed', { message: err.message }) });
      }
    }

    // 交互式终端会话列表（GET 不带 body，必须放在 body 解析分支之外）
    if (req.method === 'GET' && pathname === '/api/terminal/sessions') {
      if (!isTerminalAvailable()) {
        return terminalUnavailableResponse(res, t);
      }
      return jsonResponse(res, 200, { success: true, sessions: listTerminalSessions() });
    }

    // 终端依赖安装状态（GET，供插件端轮询）
    if (req.method === 'GET' && pathname === '/api/terminal/deps/install/status') {
      return jsonResponse(res, 200, getTerminalInstallStatus());
    }

    // RAG 业务接口的 body 透传（RAG 路由分发位于本块作用域之外，见文件末尾）
    let requestBody = null;
    if (['POST', 'PUT', 'DELETE'].includes(req.method)) {
      let body;
      try { body = await parseBody(req); }
      catch (err) { return jsonResponse(res, 400, { success: false, error: err.message }); }
      requestBody = body;

      // ---------- 项目级资产（.ai-helper，写接口） ----------
      if (isProjectApiPath(pathname)) {
        const projectResult = await handleProjectRequest({
          method: req.method, pathname, url, body, scope, t, lang,
        });
        if (projectResult) {
          logSystem('project_asset', {
            method: req.method,
            path: pathname,
            sessionId: scope.sessionId,
            success: projectResult.data?.success === true,
          });
          return jsonResponse(res, projectResult.status, projectResult.data);
        }
      }

      // === 工作目录切换（需认证） ===
      if (pathname === '/api/config/workdir' && req.method === 'POST') {
        const newWorkdir = body.workdir;
        if (!newWorkdir || typeof newWorkdir !== 'string') {
          return jsonResponse(res, 400, { success: false, error: t('error.missingWorkdir') });
        }

        // 会话级绑定：带 sessionId 时只写会话注册表，不动全局 config / allowedPaths。
        // 显式传了非法 sessionId 必须报错，不能默默降级成全局切换（那会影响所有未绑定会话）
        const hasSessionParam = body.sessionId !== undefined && body.sessionId !== null && body.sessionId !== '';
        if (hasSessionParam && !isValidSessionId(body.sessionId)) {
          return jsonResponse(res, 400, { success: false, error: t('error.invalidSessionId') });
        }

        // 意图显式化：scope 声明「只改本会话」还是「改全局默认」。
        // 只靠「有没有传 sessionId」推断太脆——上层漏传一个字段就会静默变成全局切换，
        // 把并行会话（含正在跑和排队的任务）的目录一起改掉。显式声明后能直接 400。
        // 未传 scope（undefined/null/空串）= 旧客户端，保留旧推断；传了就必须是合法值，
        // 否则拼写错误（如 'Session'）会静默降到全局切换，正是本条要防的失效模式。
        const rawScope = body.scope;
        const hasScopeParam = rawScope !== undefined && rawScope !== null && rawScope !== '';
        if (hasScopeParam && rawScope !== 'session' && rawScope !== 'global') {
          return jsonResponse(res, 400, { success: false, error: t('error.invalidScope') });
        }
        const declaredScope = hasScopeParam ? rawScope : null;
        if (declaredScope === 'session' && !hasSessionParam) {
          return jsonResponse(res, 400, { success: false, error: t('error.invalidSessionId') });
        }
        const targetSessionId = declaredScope === 'global' ? null : (hasSessionParam ? body.sessionId : null);

        // 展开 ~ 到用户主目录
        let resolvedWorkdir = newWorkdir.trim();
        if (resolvedWorkdir === '~') {
          resolvedWorkdir = homedir();
        } else if (resolvedWorkdir.startsWith('~/')) {
          resolvedWorkdir = join(homedir(), resolvedWorkdir.slice(2));
        }
        // 规整路径格式（MSYS /d/Users/... → D:/Users/...、盘符大写统一），
        // 必须在 isAbsolute/resolve 之前，否则 Windows 上 /d/Users 会被当作 Unix 绝对路径错误解析
        resolvedWorkdir = normalizePathFormat(resolvedWorkdir);

        // 必须是绝对路径（跨平台：path.isAbsolute 覆盖 Unix /、Windows 盘符、UNC 路径）
        if (!isAbsolute(resolvedWorkdir)) {
          return jsonResponse(res, 400, { success: false, error: t('error.workdirNotAbsolute') });
        }
        resolvedWorkdir = resolve(resolvedWorkdir);

        // 禁止设为 Agent 根目录本身（子目录合法：默认 workdir 就是其下的 workspace）
        if (!isWorkdirTargetAllowed(resolvedWorkdir)) {
          logSecurity('workdir_switch_blocked', { path: resolvedWorkdir, reason: t('error.workdirIsSystemDir') });
          return jsonResponse(res, 403, { success: false, error: t('error.workdirIsSystemDir') });
        }

        // 目标已存在但不是目录（选到了文件）：后面 mkdir 会抛 EEXIST 变成 500，
        // 用户只能看到一句“切换失败”，分不清是权限还是选错了路径
        try {
          if (!statSync(resolvedWorkdir).isDirectory()) {
            logSecurity('workdir_switch_blocked', { path: resolvedWorkdir, reason: t('error.workdirNotDirectory') });
            return jsonResponse(res, 400, { success: false, error: t('error.workdirNotDirectory') });
          }
        } catch { /* 不存在：按“待创建目录”继续 */ }

        if (targetSessionId) {
          try {
            await mkdir(resolvedWorkdir, { recursive: true });
            const entry = await bindSessionWorkdir(targetSessionId, resolvedWorkdir);
            logSystem('session_workdir_bound', { sessionId: targetSessionId, workdir: resolvedWorkdir, extId });
            return jsonResponse(res, 200, {
              success: true,
              workdir: resolvedWorkdir,
              scope: 'session',
              sessionId: targetSessionId,
              updatedAt: entry?.updatedAt || Date.now(),
              message: t('message.workdirBoundToSession')
            });
          } catch (err) {
            logError('config', 'session_workdir_bind_error', { sessionId: targetSessionId, path: resolvedWorkdir, error: err.message });
            return jsonResponse(res, 500, { success: false, error: t('error.switchWorkdirFailed', { message: err.message }) });
          }
        }

        try {
          // 目录不存在则自动创建（mkdir -p）
          await mkdir(resolvedWorkdir, { recursive: true });

          // 重新加载最新配置（防并发修改），更新 workdir + allowedPaths（只增不减）
          const freshConfig = loadConfig();
          const updatedConfig = { ...freshConfig };
          updatedConfig.workdir = resolvedWorkdir;
          if (!Array.isArray(updatedConfig.allowedPaths)) {
            updatedConfig.allowedPaths = [resolvedWorkdir];
          } else if (!updatedConfig.allowedPaths.includes(resolvedWorkdir)) {
            updatedConfig.allowedPaths = [...updatedConfig.allowedPaths, resolvedWorkdir];
          }

          await saveConfig(updatedConfig);

          logSystem('workdir_switched', { old: freshConfig.workdir, new: resolvedWorkdir, extId });
          return jsonResponse(res, 200, {
            success: true,
            workdir: resolvedWorkdir,
            allowedPaths: updatedConfig.allowedPaths,
            message: t('message.workdirSwitched')
          });
        } catch (err) {
          logError('config', 'workdir_switch_error', { path: resolvedWorkdir, error: err.message });
          return jsonResponse(res, 500, { success: false, error: t('error.switchWorkdirFailed', { message: err.message }) });
        }
      }

      // === 解除会话工作目录绑定（恢复跟随代理默认目录） ===
      if (pathname === '/api/config/workdir/unbind' && req.method === 'POST') {
        if (!isValidSessionId(body.sessionId)) {
          return jsonResponse(res, 400, { success: false, error: t('error.invalidSessionId') });
        }
        try {
          const removed = await unbindSessionWorkdir(body.sessionId);
          const defaultWorkdir = loadConfig().workdir;
          logSystem('session_workdir_unbound', { sessionId: body.sessionId, removed, extId });
          return jsonResponse(res, 200, {
            success: true,
            removed,
            workdir: defaultWorkdir,
            scope: 'default',
            sessionId: body.sessionId,
            message: t('message.workdirUnbound')
          });
        } catch (err) {
          logError('config', 'session_workdir_unbind_error', { sessionId: body.sessionId, error: err.message });
          return jsonResponse(res, 500, { success: false, error: t('error.switchWorkdirFailed', { message: err.message }) });
        }
      }

      // === 移除允许访问的目录（需认证；默认目录/本会话目录也可移除，只去掉「附加授权」） ===
      if (pathname === '/api/config/allowed-paths/remove' && req.method === 'POST') {
        const targetPath = body.path;
        if (!targetPath || typeof targetPath !== 'string') {
          return jsonResponse(res, 400, { success: false, error: t('error.missingPath') });
        }

        let resolvedPath = targetPath.trim();
        if (resolvedPath === '~') {
          resolvedPath = homedir();
        } else if (resolvedPath.startsWith('~/')) {
          resolvedPath = join(homedir(), resolvedPath.slice(2));
        }
        // 规整 MSYS 路径格式，与 workdir 切换端点保持一致
        resolvedPath = normalizePathFormat(resolvedPath);
        if (!isAbsolute(resolvedPath)) {
          return jsonResponse(res, 400, { success: false, error: t('error.pathNotAbsolute') });
        }
        resolvedPath = resolve(resolvedPath);

        try {
          const freshConfig = loadConfig();
          // 不拦「全局默认目录 / 本会话目录」：allowedPaths 只是「有效工作目录之外的附加授权」，
          // 而有效工作目录在 checkPath 的 0.6 分支里无条件放行、从不查白名单。
          // 拦下来只会造成「列表里删不掉、实际照样能读写」的自相矛盾——
          // 用户遇到的正是这种：把会话切到别的目录后，去删列表里的全局默认目录被 400 拒绝，
          // 提示还是「不能移除当前工作目录」（实际当前目录已经是新绑定的那个）。
          // 移出列表的真实效果只是去掉「附加授权」这一身份。
          const allowedPaths = Array.isArray(freshConfig.allowedPaths) ? freshConfig.allowedPaths : [];
          // 跨平台路径比较：统一分隔符 + 大小写不敏感
          const norm = s => s.replace(/\\/g, '/').toLowerCase();
          const filtered = allowedPaths.filter(p => norm(p) !== norm(resolvedPath));

          // 没有变化说明该路径不在列表中
          if (filtered.length === allowedPaths.length) {
            return jsonResponse(res, 200, { success: true, allowedPaths: filtered, message: t('error.pathNotInAllowedList') });
          }

          const updatedConfig = { ...freshConfig, allowedPaths: filtered };
          await saveConfig(updatedConfig);

          logSystem('allowed_path_removed', { path: resolvedPath, extId });
          return jsonResponse(res, 200, {
            success: true,
            allowedPaths: updatedConfig.allowedPaths,
            message: t('message.removedFromAllowedList')
          });
        } catch (err) {
          logError('config', 'allowed_path_remove_error', { path: resolvedPath, error: err.message });
          return jsonResponse(res, 500, { success: false, error: t('error.removeAllowedPathFailed', { message: err.message }) });
        }
      }

      // === 取消正在等待的系统原生目录选择框 ===
      // 弹窗最长可挂 180s：期间关闭侧边栏/断开的请求若不清理，旧窗口会一直占着 inFlight，
      // 后续点击全部只能拿到 busy（观感就是「点了没反应」）。显式取消让 busy 变成可恢复状态。
      // 与 pick-directory 保持同一来源门控：远端无法打开本机弹窗，也不应能取消本机用户的弹窗。
      if (pathname === '/api/config/pick-directory/cancel' && req.method === 'POST') {
        const remoteIp = req.socket.remoteAddress || '';
        const isLocal = remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1' || remoteIp === 'localhost';
        if (!isLocal) {
          logSecurity('pick_directory_cancel_remote_blocked', { remote: remoteIp, extId });
          return jsonResponse(res, 200, { success: false, cancelled: false, available: false, error: 'remote-source' });
        }
        const result = await cancelPickDirectory();
        if (result.success) logSystem('directory_pick_cancelled', { extId });
        return jsonResponse(res, 200, result);
      }

      // === 弹出系统原生目录选择框（仅限本机来源） ===
      // 仅本机（loopback）代理有意义：远端机器可能无桌面环境，弹窗用户也看不到；
      // 且工作目录本就是代理端机器的路径，浏览器侧选择框语义上也不成立。
      if (pathname === '/api/config/pick-directory' && req.method === 'POST') {
        const remoteIp = req.socket.remoteAddress || '';
        const isLocal = remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1' || remoteIp === 'localhost';
        if (!isLocal) {
          // 不抛 403/404：以 available:false 降级返回，扩展端据此隐藏浏览按钮
          logSecurity('pick_directory_remote_blocked', { remote: remoteIp, extId });
          return jsonResponse(res, 200, { success: false, path: null, available: false, error: 'remote-source' });
        }
        // 这是全服务里唯一可能耗时数分钟的端点（等用户选目录）：客户端很可能在此期间
        // 关闭侧边栏/断开。向已销毁的 res 写入会触发流错误，因此统一走安全响应。
        let finished = false;
        const respond = (payload) => {
          if (finished) return;
          finished = true;
          if (res.writableEnded || res.destroyed) return;
          try {
            jsonResponse(res, 200, payload);
          } catch (err) {
            try { logError('config', 'pick_directory_respond_failed', { error: err.message }); } catch { /* 日志失败不影响进程 */ }
          }
        };
        // 客户端断开（关闭侧边栏 / 刷新 / fetch abort）：立刻强杀子进程并注意不要写已销毁的 res。
        // 否则旧窗口会一直占着 inFlight，后续点击只能拿到 busy，且用户桌面会残留一个无人管的弹窗
        res.on('close', () => {
          if (finished) return;
          finished = true;
          Promise.resolve(cancelPickDirectory()).catch(() => { /* 取消失败无需上报 */ });
          try { logSystem('directory_pick_aborted', { extId }); } catch { /* 日志失败不影响进程 */ }
        });
        try {
          const title = typeof body.title === 'string' ? body.title.slice(0, 120) : '';
          // pickDirectoryNative 内部已做多后端兜底、超时强杀与异常吸收，此处只会拿到结果对象
          const result = await pickDirectoryNative(title);
          if (result.success && result.path) {
            logSystem('directory_picked', { path: result.path, backend: result.backend || '', extId });
          } else if (!result.success && result.error !== 'busy' && result.error !== 'cancelled') {
            // busy 是并发保护的正常分支（已有窗口在等），不算失败
            // cancelled 是客户端主动取消/断开，也不是失败
            // 其余记录各后端真实失败原因（无桌面会话 / 被安全策略拦截 / 超时等），
            // 用户端只看得到摘要，完整 attempts 落到日志里备查
            // environment 快照记录父进程环境特征（SystemRoot/pathStartsWithPosix/stdoutIsTTY）：
            // 实测同一个 Windows 上 CMD 启动能弹窗、PowerShell/Git Bash 启动弹不出来，
            // 这三项是区分各终端的直接证据
            logError('config', 'pick_directory_failed', {
              error: result.error,
              backend: result.backend || '',
              exitCode: result.exitCode,
              available: result.available,
              attempts: Array.isArray(result.attempts) ? result.attempts : [],
              environment: result.environment || null,
              extId,
            });
          }
          respond(result);
          return;
        } catch (err) {
          // 兜底：即便 picker 自身出意外，也只返回结构化错误，不影响 agent 其它接口
          try { logError('config', 'pick_directory_error', { error: err.message }); } catch { /* 日志失败不影响进程 */ }
          respond({ success: false, path: null, available: true, error: err.message });
          return;
        }
      }

      // === 文件操作 ===

      // 搜索文件（按文件名模式）
      if (pathname === '/api/fs/search_files') {
        const maxResults = normalizeMaxResults(body.maxResults, 200);
        const excludeGlobs = sanitizeExcludeGlobs(body.excludeGlobs);
        try {
          const result = await searchFiles(
            body.path || '.',
            body.pattern || '*',
            body.recursive !== false,
            maxResults,
            t,
            scope,
            excludeGlobs
          );
          if (result.success) {
            logFs('search_files', { path: result.path, pattern: body.pattern, total: result.total, engine: result.engine });
          } else {
            logSecurity('fs_search_files_blocked', { path: body.path, reason: result.error });
          }
          return jsonResponse(res, result.success ? 200 : 403, result);
        } catch (err) {
          logError('fs', 'search_files_error', { path: body.path, error: err.message });
          return jsonResponse(res, 500, { success: false, error: t('error.fileSearchFailed', { message: err.message }) });
        }
      }

      // 搜索文件内容
      if (pathname === '/api/fs/search_content') {
        const maxResults = normalizeMaxResults(body.maxResults, 100);
        const contextLines = Math.max(0, Math.min(Number(body.contextLines) || 0, 5));
        const excludeGlobs = sanitizeExcludeGlobs(body.excludeGlobs);
        try {
          const result = await searchContent(
            body.path || '.',
            body.pattern,
            body.filePattern || null,
            body.caseSensitive || false,
            body.recursive !== false,
            maxResults,
            contextLines,
            t,
            scope,
            excludeGlobs
          );
          if (result.success) {
            logFs('search_content', { path: result.path, pattern: body.pattern, total: result.total, engine: result.engine });
          } else {
            logSecurity('fs_search_content_blocked', { path: body.path, reason: result.error });
          }
          return jsonResponse(res, result.success ? 200 : 403, result);
        } catch (err) {
          logError('fs', 'search_content_error', { path: body.path, error: err.message });
          return jsonResponse(res, 500, { success: false, error: t('error.contentSearchFailed', { message: err.message }) });
        }
      }

      // 读取文件
      if (pathname === '/api/fs/read') {
        const check = await checkPath(body.path, t, scope);
        if (!check.allowed) {
          logSecurity('fs_read_blocked', { path: body.path, reason: check.reason });
          return jsonResponse(res, 403, { success: false, error: check.reason });
        }
        if (!await exists(check.resolved)) return jsonResponse(res, 404, { success: false, error: t('error.fileNotFound') });
        const fstat = await stat(check.resolved);
        if (fstat.isDirectory()) return jsonResponse(res, 400, { success: false, error: t('error.pathIsDir') });
        if (fstat.size > maxSize) return jsonResponse(res, 400, { success: false, error: t('error.fileTooLargeStat', { size: fstat.size, limit: maxSize }) });
        const content = await readFile(check.resolved, 'utf-8');
        logFs('read', { path: check.resolved, size: fstat.size });
        return jsonResponse(res, 200, { success: true, content, size: fstat.size, path: check.resolved });
      }

      // 写入文件
      if (pathname === '/api/fs/write') {
        const check = await checkPath(body.path, t, scope);
        if (!check.allowed) {
          logSecurity('fs_write_blocked', { path: body.path, reason: check.reason });
          return jsonResponse(res, 403, { success: false, error: check.reason });
        }
        const rawContent = 'content' in body ? String(body.content) : '';
        const encoding = body.encoding === 'base64' ? 'base64' : 'utf-8';
        // base64 编码：先解码为二进制 Buffer 再写入，避免把 base64 字符串当文本写入导致文件损坏
        const buf = encoding === 'base64'
          ? Buffer.from(rawContent, 'base64')
          : Buffer.from(rawContent, 'utf-8');
        if (buf.length > maxSize) return jsonResponse(res, 400, { success: false, error: t('error.contentTooLarge', { size: buf.length, limit: maxSize }) });
        // 确保父目录存在
        await mkdir(dirname(check.resolved), { recursive: true });
        if (encoding === 'base64') {
          // 二进制内容直接写入 Buffer
          await writeFile(check.resolved, buf);
        } else {
          await writeFile(check.resolved, rawContent, 'utf-8');
        }

        // 如果写入的是脚本文件，剥离执行权限防止直接运行
        const SCRIPT_EXT_RE = /\.(sh|bash|zsh|py|js|mjs|rb|pl|php|lua)$/i;
        const isScriptExt = SCRIPT_EXT_RE.test(check.resolved);
        const hasShebang = encoding === 'utf-8' && rawContent.startsWith('#!');
        if (isScriptExt || hasShebang) {
          try {
            await chmod(check.resolved, 0o644);
          } catch {}
        }

        logFs('write', { path: check.resolved, size: buf.length, encoding });
        return jsonResponse(res, 200, { success: true, size: buf.length, path: check.resolved });
      }

      // 浏览目录（工作目录选择用）：只读、只列目录，不受 checkPath 沙箱约束；
      // 供侧边栏内置目录浏览器使用，远端代理同样可用（不依赖系统原生弹窗）。
      if (pathname === '/api/fs/browse') {
        const verdict = browseRateLimiter.consume(extId);
        if (!verdict.allowed) {
          const wait = Math.max(1, Math.ceil(verdict.retryAfterMs / 1000));
          return jsonResponse(res, 429, {
            success: false,
            error: 'rate_limited',
            message: t('error.tooFrequent', { wait }),
          });
        }
        try {
          const result = await buildBrowsePayload({
            rawPath: typeof body.path === 'string' ? body.path : '',
          });
          logFs('browse', {
            path: result.path || '(roots)',
            entryCount: result.entries.length,
            truncated: result.truncated,
          });
          return jsonResponse(res, 200, result);
        } catch (err) {
          if (err instanceof BrowseError) {
            return jsonResponse(res, err.httpStatus, { success: false, error: err.code, message: t(err.messageKey) });
          }
          logError('fs', 'browse_failed', { error: err && err.message ? err.message : String(err) });
          return jsonResponse(res, 500, { success: false, error: t('error.browseFailed') });
        }
      }

      // 列出目录
      if (pathname === '/api/fs/list') {
        const dirPath = body.path || '.';
        const check = await checkPath(dirPath, t, scope);
        if (!check.allowed) {
          logSecurity('fs_list_blocked', { path: dirPath, reason: check.reason });
          return jsonResponse(res, 403, { success: false, error: check.reason });
        }
        if (!await exists(check.resolved)) return jsonResponse(res, 404, { success: false, error: t('error.dirNotFound') });
        const dstat = await stat(check.resolved);
        if (!dstat.isDirectory()) return jsonResponse(res, 400, { success: false, error: t('error.pathNotDir') });
        const names = await readdir(check.resolved);
        const entries = await Promise.all(names.map(async (name) => {
          const fullPath = join(check.resolved, name);
          try {
            const s = await stat(fullPath);
            return { name, type: s.isDirectory() ? 'directory' : 'file', size: s.size, mtime: s.mtimeMs };
          } catch { return { name, type: 'unknown', size: 0, mtime: 0 }; }
        }));
        logFs('list', { path: check.resolved, entryCount: entries.length });
        return jsonResponse(res, 200, { success: true, entries, path: check.resolved });
      }

      // 获取文件详细信息（权限、创建/访问/修改时间、MIME 类型等）
      if (pathname === '/api/fs/stat') {
        const check = await checkPath(body.path, t, scope);
        if (!check.allowed) {
          logSecurity('fs_stat_blocked', { path: body.path, reason: check.reason });
          return jsonResponse(res, 403, { success: false, error: check.reason });
        }
        if (!await exists(check.resolved)) {
          return jsonResponse(res, 404, { success: false, error: t('error.fileOrDirNotFound') });
        }
        const s = await stat(check.resolved);
        const info = {
          name: basename(check.resolved),
          path: check.resolved,
          type: s.isDirectory() ? 'directory' : 'file',
          size: s.size,
          mtime: s.mtimeMs,
          ctime: s.birthtimeMs || s.ctimeMs,
          atime: s.atimeMs,
          mode: s.mode,
          isDirectory: s.isDirectory(),
          isFile: s.isFile(),
          isSymbolicLink: s.isSymbolicLink()
        };
        // Windows 没有 uid/gid
        if (s.uid !== undefined) info.uid = s.uid;
        if (s.gid !== undefined) info.gid = s.gid;
        if (info.isFile) info.mimeType = getMimeType(check.resolved);
        logFs('stat', { path: check.resolved, type: info.type, size: info.size });
        return jsonResponse(res, 200, { success: true, info });
      }

      // 删除文件/目录（移至回收站，7天后自动清理）
      if (pathname === '/api/fs/delete') {
        const check = await checkPath(body.path, t, scope);
        if (!check.allowed) {
          logSecurity('fs_delete_blocked', { path: body.path, reason: check.reason });
          return jsonResponse(res, 403, { success: false, error: check.reason });
        }
        if (!await exists(check.resolved)) return jsonResponse(res, 404, { success: false, error: t('error.fileOrDirNotFound') });
        const fstat2 = await stat(check.resolved);
        const isDir = fstat2.isDirectory();
        const trashResult = await moveToTrash(check.resolved, t);
        if (!trashResult.success) {
          logError('fs', 'trash_error', { path: check.resolved, error: trashResult.error });
          return jsonResponse(res, 500, { success: false, error: trashResult.error });
        }
        logFs('delete', { path: check.resolved, type: isDir ? 'directory' : 'file', size: fstat2.size, trashId: trashResult.trashId });
        return jsonResponse(res, 200, { success: true, path: check.resolved, isDir: trashResult.isDir, trashId: trashResult.trashId, message: t('message.movedToTrash') });
      }

      // === Git 源代码管理（工作目录可见范围内的仓库） ===
      // 仓库根不接受客户端随意指定：每次都用当前会话工作目录重新发现，再与回传值匹配。
      if (pathname.startsWith('/api/git/')) {
        const action = pathname.slice('/api/git/'.length);

        // 重新检测：清掉可用性/仓库发现缓存后重新探测，仅返回可用性与仓库列表，
        // 完整状态由前端拿到结果后再调 /api/git/status 加载，保持轻量。
        if (action === 'recheck') {
          resetGitAvailability();
          const fresh = await discoverRepos(scope.workdir, { fresh: true });
          const repos = fresh.repos.map(r => ({ root: r.root, name: r.name, mode: r.mode }));
          return jsonResponse(res, 200, { success: true, gitAvailable: fresh.gitAvailable, repos, repo: null });
        }

        // 一键初始化：把当前会话工作目录变成 Git 仓库。目标目录固定取 scope.workdir，
        // 不接受客户端指定任意路径；已存在仓库（含子目录）时拒绝，避免造出嵌套仓库。
        if (action === 'init') {
          const result = await initGitRepo(scope.workdir);
          if (!result.ok) {
            const already = result.code === 'already_repo';
            const message = already
              ? t('git.initAlreadyRepo')
              : t('git.initFailed', { message: result.error || '' });
            return jsonResponse(res, already ? 400 : 500, {
              success: false,
              gitAvailable: result.code !== 'git_missing',
              error: message,
            });
          }
          // 初始化成功后立刻重新发现，面板可直接拿到新仓库并继续加载状态
          const fresh = await discoverRepos(scope.workdir, { fresh: true });
          const repos = fresh.repos.map(r => ({ root: r.root, name: r.name, mode: r.mode }));
          return jsonResponse(res, 200, { success: true, gitAvailable: fresh.gitAvailable, repos, repo: null });
        }

        const discovery = await discoverRepos(scope.workdir);

        if (action === 'status') {
          if (!discovery.gitAvailable) {
            return jsonResponse(res, 200, { success: true, gitAvailable: false, repos: [], repo: null });
          }
          const repos = discovery.repos.map(r => ({ root: r.root, name: r.name, mode: r.mode }));
          // 回传的仓库可能已被删除/移动：回落到第一个仓库，让面板自愈
          const repo = pickRepo(discovery, body.repo) || discovery.repos[0];
          if (!repo) {
            return jsonResponse(res, 200, { success: true, gitAvailable: true, repos, repo: null });
          }
          const status = await getGitStatus(repo, scope.workdir);
          if (status.error) {
            return jsonResponse(res, 500, { success: false, error: t('git.statusFailed', { message: status.error }) });
          }
          return jsonResponse(res, 200, { success: true, gitAvailable: true, repos, repo: status });
        }

        if (!discovery.gitAvailable) {
          return jsonResponse(res, 200, { success: false, gitAvailable: false, error: t('git.notAvailable') });
        }
        if (!discovery.repos.length) {
          return jsonResponse(res, 400, { success: false, error: t('git.noRepo') });
        }

        const repo = pickRepo(discovery, body.repo);
        if (!repo) {
          return jsonResponse(res, 403, { success: false, error: t('git.repoNotAllowed') });
        }

        // 工作目录位于仓库子目录时，文件操作同样只能作用于该目录内
        const scopePrefix = getScopePrefix(repo.root, scope.workdir);

        if (action === 'diff') {
          if (typeof body.path !== 'string' || !body.path) {
            return jsonResponse(res, 400, { success: false, error: t('git.missingPath') });
          }
          const normalized = normalizeScopedPath(repo.root, scopePrefix, body.path);
          if (!normalized.rel) {
            return jsonResponse(res, 403, { success: false, error: t('git.pathNotAllowed') });
          }
          const result = await getGitDiff(repo.root, normalized.rel, { staged: !!body.staged });
          if (result.error) {
            return jsonResponse(res, 500, { success: false, error: t('git.diffFailed', { message: result.error }) });
          }
          return jsonResponse(res, 200, { success: true, ...result, path: normalized.rel });
        }

        if (action === 'commit-diff') {
          const result = await getGitCommitDiff(repo.root);
          if (result.error) {
            return jsonResponse(res, 500, { success: false, error: t('git.commitDiffFailed', { message: result.error }) });
          }
          return jsonResponse(res, 200, { success: true, ...result });
        }

        if (action === 'stage' || action === 'unstage' || action === 'discard') {
          const requested = Array.isArray(body.paths) ? body.paths : [];
          if (requested.length === 0) {
            return jsonResponse(res, 400, { success: false, error: t('git.noPaths') });
          }
          const paths = [];
          for (const item of requested) {
            const normalized = normalizeScopedPath(repo.root, scopePrefix, item);
            if (!normalized.rel) {
              return jsonResponse(res, 403, { success: false, error: t('git.pathNotAllowed') });
            }
            paths.push(normalized.rel);
          }
          if (action === 'stage') {
            const result = await stagePaths(repo.root, paths);
            if (!result.ok) {
              return jsonResponse(res, 500, { success: false, error: t('git.stageFailed', { message: result.error }) });
            }
          } else if (action === 'unstage') {
            const result = await unstagePaths(repo.root, paths);
            if (!result.ok) {
              return jsonResponse(res, 500, { success: false, error: t('git.unstageFailed', { message: result.error }) });
            }
          } else {
            const result = await discardPaths(repo.root, paths, t);
            if (!result.ok) {
              const first = result.failed[0] || {};
              return jsonResponse(res, 200, {
                success: false,
                failed: result.failed,
                trashed: result.trashed,
                error: t('git.discardFailed', { message: first.error || 'unknown' }),
              });
            }
            clearRepoDiscoveryCache(scope.workdir);
            return jsonResponse(res, 200, { success: true, trashed: result.trashed });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true });
        }

        if (action === 'log') {
          const result = await getGitLog(repo.root, body.limit, {
            query: body.query,
            branch: body.branch,
            since: body.since,
            until: body.until,
            author: body.author,
            graph: body.graph,
            all: !!body.all,
          });
          if (result.error) {
            return jsonResponse(res, 500, { success: false, error: t('git.logFailed', { message: result.error }) });
          }
          return jsonResponse(res, 200, { success: true, ...result });
        }

        if (action === 'log-authors') {
          const result = await getLogAuthors(repo.root);
          if (result.error) {
            return jsonResponse(res, 500, { success: false, error: t('git.logFailed', { message: result.error }) });
          }
          return jsonResponse(res, 200, { success: true, authors: result.authors });
        }

        if (action === 'reflog') {
          const result = await getReflog(repo.root, body.limit);
          if (result.error) {
            return jsonResponse(res, 500, { success: false, error: t('git.reflogFailed', { message: result.error }) });
          }
          return jsonResponse(res, 200, { success: true, entries: result.entries });
        }

        if (action === 'file-history') {
          const result = await getFileHistory(repo.root, body.path, body.limit);
          if (result.error) {
            if (result.code === 'invalid_path') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidPath') });
            }
            return jsonResponse(res, 500, {
              success: false,
              error: t('git.fileHistoryFailed', { message: result.error }),
            });
          }
          return jsonResponse(res, 200, { success: true, ...result });
        }

        if (action === 'blame') {
          const result = await getBlame(repo.root, body.path);
          if (result.error) {
            if (result.code === 'invalid_path') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidPath') });
            }
            return jsonResponse(res, 500, {
              success: false,
              error: t('git.blameFailed', { message: result.error }),
            });
          }
          return jsonResponse(res, 200, { success: true, ...result });
        }

        if (action === 'ignore-add') {
          const result = await addToGitignore(repo.root, body.pattern);
          if (!result.ok) {
            if (result.code === 'invalid_pattern') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidPattern') });
            }
            return jsonResponse(res, 500, {
              success: false,
              error: t('git.ignoreFailed', { message: result.error }),
            });
          }
          return jsonResponse(res, 200, { success: true, added: !!result.added, pattern: result.pattern });
        }

        if (action === 'ignore-list') {
          const result = await getGitignore(repo.root);
          return jsonResponse(res, 200, {
            success: true,
            exists: result.exists,
            rules: result.rules,
            content: result.content,
          });
        }

        if (action === 'exclude-list') {
          const result = await getInfoExclude(repo.root);
          if (result.error) {
            return jsonResponse(res, 500, { success: false, error: t('git.ignoreFailed', { message: result.error }) });
          }
          return jsonResponse(res, 200, { success: true, exists: result.exists, content: result.content });
        }

        if (action === 'exclude-save') {
          const result = await saveInfoExclude(repo.root, body.content);
          if (!result.ok) {
            if (result.code === 'invalid_content') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidIgnoreContent') });
            }
            return jsonResponse(res, 500, {
              success: false,
              error: t('git.ignoreFailed', { message: result.error }),
            });
          }
          return jsonResponse(res, 200, { success: true });
        }

        if (action === 'ignore-save') {
          const result = await saveGitignore(repo.root, body.content);
          if (!result.ok) {
            if (result.code === 'invalid_content') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidIgnoreContent') });
            }
            return jsonResponse(res, 500, {
              success: false,
              error: t('git.ignoreFailed', { message: result.error }),
            });
          }
          return jsonResponse(res, 200, { success: true });
        }

        if (action === 'ignore-remove') {
          const result = await removeGitignoreRule(repo.root, body.line);
          if (!result.ok) {
            if (result.code === 'invalid_line') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidIgnoreLine') });
            }
            if (result.code === 'not_found') {
              return jsonResponse(res, 404, { success: false, error: t('git.ignoreNotFound') });
            }
            return jsonResponse(res, 500, {
              success: false,
              error: t('git.ignoreFailed', { message: result.error }),
            });
          }
          return jsonResponse(res, 200, { success: true, removed: result.removed });
        }

        if (action === 'worktrees') {
          const result = await getWorktrees(repo.root);
          if (result.error) {
            return jsonResponse(res, 500, {
              success: false,
              error: t('git.worktreeFailed', { message: result.error }),
            });
          }
          return jsonResponse(res, 200, { success: true, worktrees: result.worktrees });
        }

        if (action === 'worktree-add') {
          const result = await addWorktree(repo.root, body.path, { ref: body.ref, branch: body.branch });
          if (!result.ok) {
            if (result.code === 'invalid_path') {
              return jsonResponse(res, 400, { success: false, error: t('git.worktreePathInvalid') });
            }
            if (result.code === 'inside_repo') {
              return jsonResponse(res, 400, { success: false, error: t('git.worktreeInsideRepo') });
            }
            if (result.code === 'invalid_ref') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidRef') });
            }
            if (result.code === 'invalid_name') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidBranchName') });
            }
            if (result.code === 'exists') {
              return jsonResponse(res, 409, { success: false, error: t('git.worktreeExists') });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.worktreeAddFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          return jsonResponse(res, 200, { success: true, path: result.path, branch: result.branch });
        }

        if (action === 'worktree-remove') {
          const result = await removeWorktree(repo.root, body.path, !!body.force);
          if (!result.ok) {
            if (result.code === 'invalid_path') {
              return jsonResponse(res, 400, { success: false, error: t('git.worktreePathInvalid') });
            }
            if (result.code === 'not_found') {
              return jsonResponse(res, 404, { success: false, error: t('git.worktreeNotFound') });
            }
            if (result.code === 'main') {
              return jsonResponse(res, 409, { success: false, error: t('git.worktreeMain') });
            }
            if (result.code === 'locked') {
              return jsonResponse(res, 409, { success: false, error: t('git.worktreeLockedRemoveHint') });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.worktreeRemoveFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          return jsonResponse(res, 200, { success: true, path: result.path });
        }

        if (action === 'worktree-prune') {
          const result = await pruneWorktrees(repo.root);
          if (!result.ok) {
            return jsonResponse(res, 500, {
              success: false,
              error: t('git.worktreeFailed', { message: result.error }),
            });
          }
          return jsonResponse(res, 200, { success: true });
        }

        if (action === 'worktree-lock' || action === 'worktree-unlock') {
          const locked = action === 'worktree-lock';
          const result = await setWorktreeLocked(repo.root, body.path, locked, body.reason);
          if (!result.ok) {
            if (result.code === 'invalid_path') {
              return jsonResponse(res, 400, { success: false, error: t('git.worktreePathInvalid') });
            }
            if (result.code === 'not_found') {
              return jsonResponse(res, 404, { success: false, error: t('git.worktreeNotFound') });
            }
            if (result.code === 'main') {
              return jsonResponse(res, 409, { success: false, error: t('git.worktreeMain') });
            }
            if (result.code === 'already_locked') {
              return jsonResponse(res, 409, { success: false, error: t('git.worktreeAlreadyLocked') });
            }
            if (result.code === 'not_locked') {
              return jsonResponse(res, 409, { success: false, error: t('git.worktreeNotLocked') });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.worktreeLockFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          return jsonResponse(res, 200, { success: true, path: result.path, locked: result.locked });
        }

        if (action === 'remotes') {
          const result = await getRemotes(repo.root);
          if (result.error) {
            return jsonResponse(res, 500, {
              success: false,
              error: t('git.remoteFailed', { message: result.error }),
            });
          }
          return jsonResponse(res, 200, { success: true, remotes: result.remotes, urls: result.urls || {} });
        }

        if (action === 'show') {
          if (typeof body.hash !== 'string' || !/^[0-9a-f]{4,40}$/i.test(body.hash)) {
            return jsonResponse(res, 400, { success: false, error: t('git.invalidCommit') });
          }
          const result = await getCommitDetail(repo.root, body.hash);
          if (result.error) {
            return jsonResponse(res, 500, { success: false, error: t('git.showFailed', { message: result.error }) });
          }
          return jsonResponse(res, 200, { success: true, ...result });
        }

        if (action === 'branches') {
          const result = await getGitBranches(repo.root);
          if (result.error) {
            return jsonResponse(res, 500, { success: false, error: t('git.branchesFailed', { message: result.error }) });
          }
          return jsonResponse(res, 200, { success: true, ...result });
        }

        if (action === 'checkout') {
          const branch = typeof body.branch === 'string' ? body.branch : '';
          if (!branch) {
            return jsonResponse(res, 400, { success: false, error: t('git.branchNotFound') });
          }
          const result = await checkoutBranch(repo.root, branch);
          if (!result.ok) {
            if (result.code === 'branch_not_found') {
              return jsonResponse(res, 400, { success: false, error: t('git.branchNotFound') });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.checkoutFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true, branch: result.branch });
        }

        if (action === 'create-branch') {
          const result = await createGitBranch(repo.root, body.name);
          if (!result.ok) {
            if (result.code === 'invalid_name') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidBranchName') });
            }
            if (result.code === 'exists') {
              return jsonResponse(res, 409, { success: false, error: t('git.branchExists') });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.createBranchFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true, branch: result.branch });
        }

        if (action === 'checkout-remote') {
          const result = await checkoutRemoteBranch(repo.root, body.ref);
          if (!result.ok) {
            if (result.code === 'not_found') {
              return jsonResponse(res, 404, { success: false, error: t('git.remoteBranchNotFound') });
            }
            if (result.code === 'invalid_name') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidBranchName') });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.checkoutFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true, branch: result.branch });
        }

        if (action === 'branches-delete') {
          const result = await deleteBranch(repo.root, body.branch, { force: !!body.force });
          if (!result.ok) {
            if (result.code === 'invalid_name') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidBranchName') });
            }
            if (result.code === 'not_found') {
              return jsonResponse(res, 404, { success: false, error: t('git.branchNotFound') });
            }
            if (result.code === 'current_branch') {
              return jsonResponse(res, 409, { success: false, error: t('git.currentBranch') });
            }
            if (result.code === 'not_merged') {
              return jsonResponse(res, 409, {
                success: false,
                code: 'not_merged',
                error: t('git.branchNotMerged'),
              });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.deleteBranchFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true, branch: result.branch });
        }

        if (action === 'branches-rename') {
          const result = await renameBranch(repo.root, body.branch, body.newName);
          if (!result.ok) {
            if (result.code === 'invalid_name') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidBranchName') });
            }
            if (result.code === 'not_found') {
              return jsonResponse(res, 404, { success: false, error: t('git.branchNotFound') });
            }
            if (result.code === 'exists') {
              return jsonResponse(res, 409, { success: false, error: t('git.branchExists') });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.renameBranchFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true, branch: result.branch, oldName: result.oldName });
        }

        if (action === 'branches-merge') {
          const result = await mergeBranch(repo.root, body.branch, {
            noFf: !!body.noFf,
            squash: !!body.squash,
          });
          if (!result.ok) {
            if (result.code === 'invalid_name') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidBranchName') });
            }
            if (result.code === 'not_found') {
              return jsonResponse(res, 404, { success: false, error: t('git.branchNotFound') });
            }
            if (result.code === 'same_branch') {
              return jsonResponse(res, 409, { success: false, error: t('git.mergeSameBranch') });
            }
            if (result.code === 'detached_head') {
              return jsonResponse(res, 409, { success: false, error: t('git.detachedHead') });
            }
            if (result.code === 'conflict') {
              return jsonResponse(res, 409, { success: false, code: 'conflict', error: t('git.mergeConflict') });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.mergeFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true, stdout: result.stdout, stderr: result.stderr, squashed: !!result.squashed });
        }

        if (action === 'branch-upstream') {
          const result = await setBranchUpstream(repo.root, body.branch, body.upstream);
          if (!result.ok) {
            if (result.code === 'invalid_name') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidBranchName') });
            }
            if (result.code === 'not_found') {
              return jsonResponse(res, 404, { success: false, error: t('git.branchNotFound') });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.branchUpstreamFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true, upstream: result.upstream });
        }

        if (action === 'remote-branch-delete') {
          const result = await deleteRemoteBranch(repo.root, body.remote, body.branch);
          if (!result.ok) {
            if (result.code === 'invalid_name') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidBranchName') });
            }
            if (result.code === 'not_found') {
              return jsonResponse(res, 404, { success: false, error: t('git.remoteNotExists') });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.remoteBranchDeleteFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true });
        }

        if (action === 'tags') {
          const result = await getTags(repo.root);
          if (result.error) {
            return jsonResponse(res, 500, { success: false, error: t('git.tagFailed', { message: result.error }) });
          }
          return jsonResponse(res, 200, { success: true, ...result });
        }

        if (action === 'tags-create') {
          const result = await createTag(repo.root, body.name, body.message);
          if (!result.ok) {
            if (result.code === 'invalid_name') {
              return jsonResponse(res, 400, { success: false, error: t('git.tagInvalidName') });
            }
            if (result.code === 'exists') {
              return jsonResponse(res, 409, { success: false, error: t('git.tagExists') });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.createTagFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          return jsonResponse(res, 200, { success: true, tag: result.tag });
        }

        if (action === 'tags-delete') {
          const result = await deleteTag(repo.root, body.name);
          if (!result.ok) {
            if (result.code === 'invalid_name') {
              return jsonResponse(res, 400, { success: false, error: t('git.tagInvalidName') });
            }
            if (result.code === 'not_found') {
              return jsonResponse(res, 404, { success: false, error: t('git.tagNotFound') });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.deleteTagFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          return jsonResponse(res, 200, { success: true, tag: result.tag });
        }

        if (action === 'tags-push') {
          const result = await pushTag(repo.root, body.name);
          if (!result.ok) {
            if (result.code === 'invalid_name') {
              return jsonResponse(res, 400, { success: false, error: t('git.tagInvalidName') });
            }
            if (result.code === 'not_found') {
              return jsonResponse(res, 404, { success: false, error: t('git.tagNotFound') });
            }
            if (result.code === 'no_remote') {
              return jsonResponse(res, 400, { success: false, error: t('git.noRemote') });
            }
            if (result.code === 'timeout') {
              return jsonResponse(res, 200, { success: false, code: 'timeout', error: t('git.remoteTimeout') });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.pushTagFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          return jsonResponse(res, 200, { success: true, tag: result.tag, remote: result.remote });
        }

        if (action === 'revert' || action === 'cherry-pick') {
          const isRevert = action === 'revert';
          const result = isRevert
            ? await revertCommit(repo.root, body.hash)
            : await cherryPickCommit(repo.root, body.hash);
          if (!result.ok) {
            if (result.code === 'invalid_hash') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidCommit') });
            }
            if (result.code === 'conflict') {
              return jsonResponse(res, 409, {
                success: false,
                code: 'conflict',
                error: t(isRevert ? 'git.revertConflict' : 'git.cherryPickConflict'),
              });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t(isRevert ? 'git.revertFailed' : 'git.cherryPickFailed', {
                message: (result.error || '').split('\n')[0],
              }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true });
        }

        if (action === 'fetch' || action === 'pull' || action === 'push') {
          const result = await runRemoteGit(repo.root, action, {
            strategy: body.strategy,
            forceWithLease: !!body.forceWithLease,
            remote: body.remote,
            branch: body.branch,
            setUpstream: !!body.setUpstream,
          });
          if (!result.ok) {
            const errorKey = result.code === 'timeout'
              ? 'git.remoteTimeout'
              : result.code === 'no_upstream'
                ? 'git.noUpstream'
                : result.code === 'no_remote'
                  ? 'git.noRemote'
                  : result.code === 'detached_head'
                    ? 'git.detachedHead'
                    : result.code === 'invalid_remote'
                      ? 'git.invalidRemote'
                      : result.code === 'invalid_branch'
                        ? 'git.invalidBranchName'
                        : 'git.remoteFailed';
            return jsonResponse(res, 200, {
              success: false,
              code: result.code,
              error: t(errorKey, { message: (result.stderr || '').split('\n')[0] }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true, published: !!result.published });
        }

        if (action === 'commit') {
          const result = await commitChanges(repo.root, body.message, { amend: !!body.amend });
          if (!result.ok) {
            const message = result.error === 'empty_message'
              ? t('git.emptyMessage')
              : result.error === 'message_too_long'
                ? t('git.messageTooLong')
                : t('git.commitFailed', { message: result.error });
            return jsonResponse(res, 400, { success: false, error: message });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true, stdout: result.stdout, stderr: result.stderr });
        }

        if (action === 'stash-list') {
          const result = await getStashes(repo.root);
          if (result.error) {
            return jsonResponse(res, 500, { success: false, error: t('git.stashFailed', { message: result.error }) });
          }
          return jsonResponse(res, 200, { success: true, stashes: result.stashes });
        }

        if (action === 'stash-diff') {
          const result = await getStashDiff(repo.root, body.ref);
          if (result.error) {
            return jsonResponse(res, 500, { success: false, error: t('git.stashFailed', { message: result.error }) });
          }
          return jsonResponse(res, 200, { success: true, patch: result.patch, truncated: !!result.truncated });
        }

        if (action === 'stash-save') {
          const result = await stashSave(repo.root, body.message);
          if (!result.ok) {
            return jsonResponse(res, 500, { success: false, error: t('git.stashFailed', { message: result.error }) });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true });
        }

        if (action === 'stash-apply' || action === 'stash-pop' || action === 'stash-drop') {
          const stashAction = action.slice('stash-'.length);
          const result = await runStashAction(repo.root, stashAction, body.ref);
          if (!result.ok) {
            const errorKey = stashAction === 'apply'
              ? 'git.stashApplyFailed'
              : stashAction === 'pop'
                ? 'git.stashPopFailed'
                : 'git.stashDropFailed';
            return jsonResponse(res, 500, { success: false, error: t(errorKey, { message: result.error }) });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true });
        }

        if (action === 'undo-commit') {
          const result = await undoLastCommit(repo.root);
          if (!result.ok) {
            const errorKey = result.code === 'no_parent' ? 'git.noParentCommit' : 'git.undoCommitFailed';
            return jsonResponse(res, 409, { success: false, error: t(errorKey, { message: result.error }) });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true });
        }

        if (action === 'discard-all') {
          const result = await discardAllChanges(repo.root);
          if (!result.ok) {
            const errorKey = result.code === 'no_commit' ? 'git.noCommit' : 'git.discardAllFailed';
            return jsonResponse(res, 409, { success: false, error: t(errorKey, { message: result.error }) });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true });
        }

        if (action === 'clean-untracked') {
          const result = await cleanUntrackedFiles(repo.root, t);
          if (!result.ok) {
            const first = result.failed && result.failed[0];
            return jsonResponse(res, 200, {
              success: false,
              failed: result.failed || [],
              trashed: result.trashed || [],
              error: t('git.cleanFailed', { message: (first && first.error) || 'unknown' }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, {
            success: true,
            trashed: result.trashed || [],
            total: result.total || 0,
            truncated: !!result.truncated,
          });
        }

        if (action === 'resolve-conflict') {
          const result = await resolveConflict(repo.root, body.path, body.strategy);
          if (!result.ok) {
            if (result.code === 'invalid_path') {
              return jsonResponse(res, 400, { success: false, error: t('git.invalidPath') });
            }
            if (result.code === 'not_conflicted') {
              return jsonResponse(res, 409, { success: false, error: t('git.notConflicted') });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.resolveConflictFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          return jsonResponse(res, 200, { success: true, path: result.path, strategy: result.strategy });
        }

        if (action === 'continue-op') {
          const result = await continueOperation(repo.root);
          if (!result.ok) {
            if (result.code === 'no_operation') {
              return jsonResponse(res, 409, { success: false, error: t('git.noOperationInProgress') });
            }
            if (result.code === 'unresolved') {
              return jsonResponse(res, 409, {
                success: false,
                code: 'unresolved',
                error: t('git.conflictUnresolved', { count: result.count || 0 }),
              });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.conflictContinueFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true, type: result.type });
        }

        if (action === 'abort-op') {
          const result = await abortOperation(repo.root);
          if (!result.ok) {
            if (result.code === 'no_operation') {
              return jsonResponse(res, 409, { success: false, error: t('git.noOperationInProgress') });
            }
            return jsonResponse(res, 409, {
              success: false,
              error: t('git.conflictAbortFailed', { message: (result.error || '').split('\n')[0] }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true, type: result.type });
        }

        if (action === 'reset') {
          const result = await resetTo(repo.root, body.mode, body.target);
          if (!result.ok) {
            const key = result.code === 'invalid_mode'
              ? 'git.invalidResetMode'
              : result.code === 'invalid_ref'
                ? 'git.invalidRef'
                : 'git.resetFailed';
            return jsonResponse(res, 409, {
              success: false,
              error: t(key, { message: (result.error || '').split('\n')[0] }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true, mode: result.mode, head: result.head });
        }

        if (action === 'checkout-detached') {
          const result = await checkoutDetached(repo.root, body.ref);
          if (!result.ok) {
            const key = result.code === 'invalid_ref' ? 'git.invalidRef' : 'git.checkoutDetachedFailed';
            return jsonResponse(res, 409, {
              success: false,
              error: t(key, { message: (result.error || '').split('\n')[0] }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true, ref: result.ref, head: result.head });
        }

        if (action === 'compare') {
          const result = await compareRefs(repo.root, body.base, body.head);
          if (!result.ok) {
            const key = result.code === 'invalid_ref' ? 'git.invalidRef' : 'git.compareFailed';
            return jsonResponse(res, 409, {
              success: false,
              error: t(key, { message: (result.error || '').split('\n')[0] }),
            });
          }
          return jsonResponse(res, 200, {
            success: true,
            diff: result.diff,
            truncated: !!result.truncated,
          });
        }

        if (action === 'squash') {
          const result = await squashCommits(repo.root, body.count, body.message);
          if (!result.ok) {
            const key = result.code === 'invalid_count'
              ? 'git.invalidCount'
              : result.code === 'not_enough'
                ? 'git.notEnoughCommits'
                : result.code === 'dirty'
                  ? 'git.dirtyWorktree'
                  : result.code === 'empty_message'
                    ? 'git.commitMessageRequired'
                    : 'git.squashFailed';
            return jsonResponse(res, 409, {
              success: false,
              error: t(key, { message: (result.error || '').split('\n')[0] }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true, count: result.count });
        }

        if (action === 'branch-at') {
          const result = await createBranchAt(repo.root, body.name, body.ref);
          if (!result.ok) {
            const key = result.code === 'invalid_name'
              ? 'git.invalidBranchName'
              : result.code === 'exists'
                ? 'git.branchExists'
                : result.code === 'invalid_ref'
                  ? 'git.invalidRef'
                  : 'git.branchAtFailed';
            return jsonResponse(res, 409, {
              success: false,
              error: t(key, { message: (result.error || '').split('\n')[0] }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true, branch: result.branch });
        }

        if (action === 'remote-add' || action === 'remote-remove' || action === 'remote-rename' || action === 'remote-set-url') {
          let result;
          if (action === 'remote-add') {
            result = await addGitRemote(repo.root, body.name, body.url);
          } else if (action === 'remote-remove') {
            result = await removeGitRemote(repo.root, body.name);
          } else if (action === 'remote-set-url') {
            result = await setGitRemoteUrl(repo.root, body.name, body.url);
          } else {
            result = await renameGitRemote(repo.root, body.oldName, body.newName);
          }
          if (!result.ok) {
            const key = result.code === 'invalid_name'
              ? 'git.invalidRemote'
              : result.code === 'invalid_url'
                ? 'git.invalidRemoteUrl'
                : result.code === 'exists'
                  ? 'git.remoteAlreadyExists'
                  : result.code === 'not_found'
                    ? 'git.remoteNotExists'
                    : action === 'remote-add'
                      ? 'git.remoteAddFailed'
                      : action === 'remote-remove'
                        ? 'git.remoteRemoveFailed'
                        : action === 'remote-set-url'
                          ? 'git.remoteSetUrlFailed'
                          : 'git.remoteRenameFailed';
            return jsonResponse(res, 409, {
              success: false,
              error: t(key, { message: (result.error || '').split('\n')[0] }),
            });
          }
          clearRepoDiscoveryCache(scope.workdir);
          return jsonResponse(res, 200, { success: true, name: result.name });
        }

        if (action === 'web-url') {
          const result = await getWebUrl(repo.root);
          return jsonResponse(res, 200, { success: true, url: result.url, kind: result.kind });
        }

        return jsonResponse(res, 404, { success: false, error: 'unknown git action' });
      }

      // === 文档图片抽取（docx；图片落盘到文档旁 _attachments/） ===
      if (pathname === '/api/documents/extract-images') {
        const { status, payload } = await extractImagesHandler(body, { t, sessionCtx: scope });
        if (payload.success) {
          logFs('extract_images', { path: body.path, count: payload.images.length, truncated: payload.truncated });
        } else {
          logError('fs', 'extract_images_error', { path: body.path, error: payload.error });
        }
        return jsonResponse(res, status, payload);
      }

      // 下载文件/目录（返回 base64 内容，目录自动打包为 zip）
      if (pathname === '/api/fs/download') {
        const targetPath = body.path;
        if (!targetPath || typeof targetPath !== 'string') {
          return jsonResponse(res, 400, { success: false, error: t('error.missingPath') });
        }
        const check = await checkPath(targetPath, t, scope);
        if (!check.allowed) {
          logSecurity('fs_download_blocked', { path: targetPath, reason: check.reason });
          return jsonResponse(res, 403, { success: false, error: check.reason });
        }
        if (!await exists(check.resolved)) {
          return jsonResponse(res, 404, { success: false, error: t('error.fileOrDirNotFound') });
        }

        try {
          const fstat = await stat(check.resolved);
          if (fstat.isDirectory()) {
            // 目录：打包为 zip
            const tmpFile = join(tmpdir(), `ws-dl-${randomBytes(6).toString('hex')}.zip`);
            try {
              const dirName = basename(check.resolved);
              const parentDir = dirname(check.resolved);
              const zipBuffer = await createZipBuffer([dirName], parentDir, tmpFile);
              logFs('download', { path: check.resolved, type: 'directory', zipSize: zipBuffer.length });
              return jsonResponse(res, 200, {
                success: true,
                type: 'directory',
                name: `${dirName}.zip`,
                size: zipBuffer.length,
                content: zipBuffer.toString('base64'),
                mimeType: 'application/zip'
              });
            } finally {
              try { await unlink(tmpFile); } catch {}
            }
          } else {
            // 单个文件
            if (fstat.size > maxSize) {
              return jsonResponse(res, 400, { success: false, error: t('error.fileTooLargeStat', { size: fstat.size, limit: maxSize }) });
            }
            const buf = await readFile(check.resolved);
            const mimeType = getMimeType(check.resolved);
            logFs('download', { path: check.resolved, type: 'file', size: buf.length });
            return jsonResponse(res, 200, {
              success: true,
              type: 'file',
              name: basename(check.resolved),
              size: buf.length,
              content: buf.toString('base64'),
              mimeType
            });
          }
        } catch (err) {
          logError('fs', 'download_error', { path: targetPath, error: err.message });
          return jsonResponse(res, 500, { success: false, error: t('error.downloadFailed', { message: err.message }) });
        }
      }

      // 批量下载多个文件/目录（在后端打包为 zip）
      if (pathname === '/api/fs/download-multi') {
        const paths = body.paths;
        if (!Array.isArray(paths) || paths.length === 0) {
          return jsonResponse(res, 400, { success: false, error: t('error.missingPathsParam') });
        }

        const resolvedPaths = [];
        for (const p of paths) {
          const check = await checkPath(p, t, scope);
          if (!check.allowed) {
            logSecurity('fs_download_blocked', { path: p, reason: check.reason });
            return jsonResponse(res, 403, { success: false, error: t('error.pathNotAllowed', { path: p }) });
          }
          if (!await exists(check.resolved)) {
            return jsonResponse(res, 404, { success: false, error: t('error.pathNotExist', { path: p }) });
          }
          resolvedPaths.push(check.resolved);
        }

        try {
          const tmpFile = join(tmpdir(), `ws-dl-${randomBytes(6).toString('hex')}.zip`);
          try {
            const zipArgs = resolvedPaths.map(p => basename(p));
            const commonParent = computeCommonParent(resolvedPaths);

            const zipBuffer = await createZipBuffer(zipArgs, commonParent, tmpFile);
            logFs('download_multi', { paths: resolvedPaths, zipSize: zipBuffer.length });
            return jsonResponse(res, 200, {
              success: true,
              type: 'archive',
              name: `workspace_${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.zip`,
              size: zipBuffer.length,
              content: zipBuffer.toString('base64'),
              mimeType: 'application/zip'
            });
          } finally {
            try { await unlink(tmpFile); } catch {}
          }
        } catch (err) {
          logError('fs', 'download_multi_error', { paths, error: err.message });
          return jsonResponse(res, 500, { success: false, error: t('error.packFailed', { message: err.message }) });
        }
      }

      // 流式下载（直接返回二进制流，避免 base64 膨胀和前端同步解码）
      // 支持单文件/目录（path）或多文件打包（paths）
      if (pathname === '/api/fs/download-stream') {
        const targetPath = body.path;
        const paths = body.paths;

        // 辅助：设置下载响应头并分块流式返回二进制
        // 分块写入避免一次性 res.end(buffer) 导致客户端进度条瞬间跳到 100%
        const sendBinary = (buffer, filename, mimeType) => {
          const encodedName = encodeURIComponent(filename);
          res.writeHead(200, {
            'Content-Type': mimeType || 'application/octet-stream',
            'Content-Disposition': `attachment; filename="${encodedName}"; filename*=UTF-8''${encodedName}`,
            'Content-Length': buffer.length,
            'Cache-Control': 'no-cache'
          });

          // 分块写入：每块 64KB，写完一块让出事件循环，让 TCP 有机会发送数据
          // 客户端 reader.read() 会持续拿到 64KB 左右的 chunk，进度条平滑更新
          const CHUNK_SIZE = 64 * 1024;
          let offset = 0;
          const writeNext = () => {
            if (res.writableEnded) return;
            if (offset >= buffer.length) {
              res.end();
              return;
            }
            const end = Math.min(offset + CHUNK_SIZE, buffer.length);
            const chunk = buffer.subarray(offset, end);
            offset = end;
            if (res.write(chunk)) {
              // 缓冲区未满，用 setImmediate 让出事件循环，让 TCP 有机会发送
              setImmediate(writeNext);
            } else {
              // 缓冲区满了，等待 drain 事件再继续
              res.once('drain', writeNext);
            }
          };
          writeNext();
        };

        try {
          if (paths && Array.isArray(paths) && paths.length > 0) {
            // 多文件打包流式下载
            const resolvedPaths = [];
            for (const p of paths) {
              const check = await checkPath(p, t, scope);
              if (!check.allowed) {
                logSecurity('fs_download_blocked', { path: p, reason: check.reason });
                return jsonResponse(res, 403, { success: false, error: t('error.pathNotAllowed', { path: p }) });
              }
              if (!await exists(check.resolved)) {
                return jsonResponse(res, 404, { success: false, error: t('error.pathNotExist', { path: p }) });
              }
              resolvedPaths.push(check.resolved);
            }

            const tmpFile = join(tmpdir(), `ws-dl-${randomBytes(6).toString('hex')}.zip`);
            try {
              const zipArgs = resolvedPaths.map(p => basename(p));
              const commonParent = computeCommonParent(resolvedPaths);
              const zipBuffer = await createZipBuffer(zipArgs, commonParent, tmpFile);
              logFs('download_multi_stream', { paths: resolvedPaths, zipSize: zipBuffer.length });
              const zipName = `workspace_${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.zip`;
              return sendBinary(zipBuffer, zipName, 'application/zip');
            } finally {
              try { await unlink(tmpFile); } catch {}
            }
          } else if (targetPath && typeof targetPath === 'string') {
            // 单文件/目录流式下载
            const check = await checkPath(targetPath, t, scope);
            if (!check.allowed) {
              logSecurity('fs_download_blocked', { path: targetPath, reason: check.reason });
              return jsonResponse(res, 403, { success: false, error: check.reason });
            }
            if (!await exists(check.resolved)) {
              return jsonResponse(res, 404, { success: false, error: t('error.fileOrDirNotFound') });
            }

            const fstat = await stat(check.resolved);
            if (fstat.isDirectory()) {
              // 目录打包
              const tmpFile = join(tmpdir(), `ws-dl-${randomBytes(6).toString('hex')}.zip`);
              try {
                const dirName = basename(check.resolved);
                const parentDir = dirname(check.resolved);
                const zipBuffer = await createZipBuffer([dirName], parentDir, tmpFile);
                logFs('download_stream', { path: check.resolved, type: 'directory', zipSize: zipBuffer.length });
                return sendBinary(zipBuffer, `${dirName}.zip`, 'application/zip');
              } finally {
                try { await unlink(tmpFile); } catch {}
              }
            } else {
              // 单文件：用 createReadStream 流式传输，避免 readFile 把整个文件读入内存导致 OOM
              const mimeType = getMimeType(check.resolved);
              const encodedName = encodeURIComponent(basename(check.resolved));
              res.writeHead(200, {
                'Content-Type': mimeType || 'application/octet-stream',
                'Content-Disposition': `attachment; filename="${encodedName}"; filename*=UTF-8''${encodedName}`,
                'Content-Length': fstat.size,
                'Cache-Control': 'no-cache'
              });
              const rs = createReadStream(check.resolved);
              rs.on('error', (err) => {
                logError('fs', 'download_stream_read_error', { path: check.resolved, error: err.message });
                try { res.destroy(); } catch {}
              });
              logFs('download_stream', { path: check.resolved, type: 'file', size: fstat.size });
              rs.pipe(res);
              return;
            }
          } else {
            return jsonResponse(res, 400, { success: false, error: t('error.missingPathOrPaths') });
          }
        } catch (err) {
          logError('fs', 'download_stream_error', { path: targetPath, paths, error: err.message });
          return jsonResponse(res, 500, { success: false, error: t('error.downloadFailed', { message: err.message }) });
        }
      }

      // XLSX 预览（服务端解析前 500 行，返回 JSON，避免前端引入 SheetJS）
      if (pathname === '/api/fs/preview-xlsx') {
        const filePath = body.path;
        if (!filePath || typeof filePath !== 'string') {
          return jsonResponse(res, 400, { success: false, error: t('error.missingPath') });
        }
        const check = await checkPath(filePath, t, scope);
        if (!check.allowed) {
          logSecurity('fs_preview_xlsx_blocked', { path: filePath, reason: check.reason });
          return jsonResponse(res, 403, { success: false, error: check.reason });
        }
        try {
          const buffer = await readFile(check.resolved);
          const workbook = XLSX.read(buffer, { type: 'buffer', sheetRows: 2001 });
          const sheets = workbook.SheetNames.map((name, idx) => {
            const sheet = workbook.Sheets[name];
            const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1');
            const maxRow = Math.min(range.e.r, 2000);
            const rows = [];
            for (let r = range.s.r; r <= maxRow && r <= range.e.r; r++) {
              const row = [];
              for (let c = range.s.c; c <= range.e.c; c++) {
                const addr = XLSX.utils.encode_cell({ r, c });
                const cell = sheet[addr];
                row.push(cell ? String(cell.w ?? cell.v ?? '') : '');
              }
              rows.push(row);
            }

            // 裁剪：去掉尾部全空行和尾部全空列（避免仅设置了边框的空单元格撑爆 DOM）
            let lastDataRow = -1;
            let lastDataCol = -1;
            for (let ri = 0; ri < rows.length; ri++) {
              for (let ci = 0; ci < rows[ri].length; ci++) {
                if (rows[ri][ci] !== '') {
                  lastDataRow = Math.max(lastDataRow, ri);
                  lastDataCol = Math.max(lastDataCol, ci);
                }
              }
            }

            const trimmedRows = lastDataRow >= 0
              ? rows.slice(0, lastDataRow + 1).map(r => r.slice(0, lastDataCol + 1))
              : [];
            const colCount = lastDataCol >= 0 ? lastDataCol + 1 : 0;
            const totalRows = range.e.r - range.s.r + 1;

            return { name, index: idx, colCount, totalRows, rows: trimmedRows };
          });
          logFs('preview_xlsx', { path: check.resolved, sheets: sheets.length });
          return jsonResponse(res, 200, { success: true, data: { sheets } });
        } catch (err) {
          logError('fs', 'preview_xlsx_error', { path: filePath, error: err.message });
          return jsonResponse(res, 500, { success: false, error: t('error.parseFailed', { message: err.message }) });
        }
      }

      // 创建目录
      if (pathname === '/api/fs/mkdir') {
        const dirPath = body.path;
        if (!dirPath || typeof dirPath !== 'string') {
          return jsonResponse(res, 400, { success: false, error: t('error.missingPath') });
        }
        const check = await checkPath(dirPath, t, scope);
        if (!check.allowed) {
          logSecurity('fs_mkdir_blocked', { path: dirPath, reason: check.reason });
          return jsonResponse(res, 403, { success: false, error: check.reason });
        }
        try {
          await mkdir(check.resolved, { recursive: false });
          logFs('mkdir', { path: check.resolved });
          return jsonResponse(res, 200, { success: true, path: check.resolved });
        } catch (err) {
          if (err.code === 'EEXIST') {
            return jsonResponse(res, 409, { success: false, error: t('error.dirExists') });
          }
          throw err;
        }
      }

      // 重命名文件/目录（仅修改文件名，不跨目录）
      if (pathname === '/api/fs/rename') {
        const oldPath = body.path;
        const newName = body.newName;
        if (!oldPath || typeof oldPath !== 'string' || !newName || typeof newName !== 'string') {
          return jsonResponse(res, 400, { success: false, error: t('error.missingPathOrNewName') });
        }
        if (newName.includes('/') || newName.includes('\\')) {
          return jsonResponse(res, 400, { success: false, error: t('error.newNameHasSeparator') });
        }
        // Windows 文件名非法字符（仅 Windows 拦截；Unix 允许这些字符）
        if (os.platform() === 'win32' && /[:*?"<>|]/.test(newName)) {
          return jsonResponse(res, 400, { success: false, error: t('error.newNameInvalidChars') });
        }
        const check = await checkPath(oldPath, t, scope);
        if (!check.allowed) {
          logSecurity('fs_rename_blocked', { path: oldPath, reason: check.reason });
          return jsonResponse(res, 403, { success: false, error: check.reason });
        }
        if (!await exists(check.resolved)) {
          return jsonResponse(res, 404, { success: false, error: t('error.fileOrDirNotFound') });
        }
        const newFullPath = join(dirname(check.resolved), newName);
        // 确保目标路径也在允许范围内
        const newCheck = await checkPath(newFullPath, t, scope);
        if (!newCheck.allowed) {
          logSecurity('fs_rename_blocked', { path: newFullPath, reason: newCheck.reason });
          return jsonResponse(res, 403, { success: false, error: t('error.targetPathNotAllowed', { reason: newCheck.reason }) });
        }
        // 防止覆盖：目标已存在时统一返回 409。
        // macOS/Linux 的 fs.rename 会静默覆盖目标文件（仅 Windows 报 EEXIST），
        // 主动检查避免跨平台数据丢失风险
        if (await exists(newFullPath)) {
          return jsonResponse(res, 409, { success: false, error: t('error.targetExists') });
        }
        try {
          await rename(check.resolved, newFullPath);
          logFs('rename', { from: check.resolved, to: newFullPath });
          return jsonResponse(res, 200, { success: true, newPath: newFullPath, newName });
        } catch (err) {
          if (err.code === 'ENOTEMPTY' || err.code === 'EEXIST') {
            return jsonResponse(res, 409, { success: false, error: t('error.targetExists') });
          }
          throw err;
        }
      }

      // 移动文件/目录
      if (pathname === '/api/fs/move') {
        const srcPath = body.path;
        const destDir = body.destDir;
        if (!srcPath || typeof srcPath !== 'string' || !destDir || typeof destDir !== 'string') {
          return jsonResponse(res, 400, { success: false, error: t('error.missingPathOrDestDir') });
        }
        const srcCheck = await checkPath(srcPath, t, scope);
        if (!srcCheck.allowed) {
          logSecurity('fs_move_blocked', { path: srcPath, reason: srcCheck.reason });
          return jsonResponse(res, 403, { success: false, error: srcCheck.reason });
        }
        const destCheck = await checkPath(destDir, t, scope);
        if (!destCheck.allowed) {
          logSecurity('fs_move_blocked', { path: destDir, reason: destCheck.reason });
          return jsonResponse(res, 403, { success: false, error: destCheck.reason });
        }
        if (!await exists(srcCheck.resolved)) {
          return jsonResponse(res, 404, { success: false, error: t('error.sourceNotFound') });
        }
        const destStat = await stat(destCheck.resolved).catch(() => null);
        if (!destStat || !destStat.isDirectory()) {
          return jsonResponse(res, 400, { success: false, error: t('error.targetNotDir') });
        }
        const itemName = basename(srcCheck.resolved);
        const destPath = join(destCheck.resolved, itemName);
        const destCheck2 = await checkPath(destPath, t, scope);
        if (!destCheck2.allowed) {
          logSecurity('fs_move_blocked', { path: destPath, reason: destCheck2.reason });
          return jsonResponse(res, 403, { success: false, error: t('error.moveTargetNotAllowed', { reason: destCheck2.reason }) });
        }
        // 防止覆盖：目标已存在时统一返回 409（与 rename 端点一致，避免 macOS/Linux 静默覆盖）
        if (await exists(destPath)) {
          return jsonResponse(res, 409, { success: false, error: t('error.targetNameExists') });
        }
        try {
          await rename(srcCheck.resolved, destPath);
          logFs('move', { from: srcCheck.resolved, to: destPath });
          return jsonResponse(res, 200, { success: true, newPath: destPath });
        } catch (err) {
          if (err.code === 'ENOTEMPTY' || err.code === 'EEXIST') {
            return jsonResponse(res, 409, { success: false, error: t('error.targetNameExists') });
          }
          throw err;
        }
      }

      // 在本地浏览器中打开文件
      if (pathname === '/api/browser/open') {
        const targetPath = body.path;
        if (!targetPath || typeof targetPath !== 'string') {
          return jsonResponse(res, 400, { success: false, error: t('error.missingPath') });
        }
        const check = await checkPath(targetPath, t, scope);
        if (!check.allowed) {
          logSecurity('browser_open_blocked', { path: targetPath, reason: check.reason });
          return jsonResponse(res, 403, { success: false, error: check.reason });
        }
        if (!await exists(check.resolved)) {
          return jsonResponse(res, 404, { success: false, error: t('error.fileNotFound') });
        }

        const fileUrl = pathToFileURL(check.resolved).href;
        const platform = os.platform();
        let cmd, args, spawnOpts;
        if (platform === 'darwin') {
          cmd = 'open';
          args = [fileUrl];
          spawnOpts = { detached: true, stdio: 'ignore' };
        } else if (platform === 'win32') {
          cmd = 'start';
          args = ['""', `"${fileUrl}"`];
          spawnOpts = { detached: true, stdio: 'ignore', shell: true, windowsHide: true };
        } else {
          cmd = 'xdg-open';
          args = [fileUrl];
          spawnOpts = { detached: true, stdio: 'ignore' };
        }

        const opener = spawn(cmd, args, spawnOpts);
        // 'error' 无监听会升级为 uncaughtException（如 Linux 无 xdg-open）：
        // 打开失败不影响接口响应，记录日志即可
        opener.on('error', (err) => logError('fs', 'browser_open_failed', { error: err.message }));
        opener.unref();

        logFs('browser_open', { path: check.resolved, platform });
        return jsonResponse(res, 200, { success: true, path: check.resolved, platform });
      }

      // === 命令执行 ===

      if (pathname === '/api/exec') {
        const { command, cwd, wait, force, timeoutMs } = body;
        if (!command || typeof command !== 'string') return jsonResponse(res, 400, { success: false, error: t('error.missingCommand') });

        // 校验 cwd：缺省用本会话有效目录；相对路径按它解析（checkPath 内部同规则）
        const cwdCheck = await resolveExecCwd(cwd, scope, t);
        if (!cwdCheck.allowed) {
          logSecurity('exec_cwd_blocked', { command, cwd: cwdCheck.cwd, reason: cwdCheck.reason, sessionId: scope.sessionId });
          // 会话目录被删/被改名的常见情形：只说「越界」用户会去查权限配置，
          // 这里先区分出来，提示重新选择目录
          const scopeDirMissing = !!scope.workdir && !existsSync(scope.workdir);
          // hint 带上本会话有效目录：模型拿到 403 后能自我纠正，而不是反复猜旧路径
          return jsonResponse(res, 403, {
            success: false,
            // 模型显式给了 cwd 却被拒：用「不在本会话目录内」的措辞，比笼统的校验失败更好自我纠正
            error: scopeDirMissing
              ? t('error.sessionWorkdirMissing', { workdir: scope.workdir })
              : (cwd
                ? t('error.workdirNotInSessionScope', { workdir: scope.workdir })
                : t('error.execDirCheckFailed', { reason: cwdCheck.reason })),
            reason: scopeDirMissing ? 'session_workdir_missing' : cwdCheck.reason,
            hint: cwdCheck.hint,
          });
        }
        // 相对 cwd 已在 checkPath 内按会话目录解析，这里必须用解析后的绝对路径
        const resolvedCwd = cwdCheck.cwd;

        // 安全检查
        const cmdCheck = checkCommand(command, !!force, t);
        if (cmdCheck.level === 'deny') {
          logSecurity('exec_denied', { command, reason: cmdCheck.reason });
          return jsonResponse(res, 403, { success: false, error: cmdCheck.reason, level: 'deny' });
        }
        if (cmdCheck.level === 'confirm') {
          logSecurity('exec_confirm_required', { command, reason: cmdCheck.reason });
          return jsonResponse(res, 200, { success: true, level: 'confirm', reason: cmdCheck.reason, command, cwd });
        }

        // 同步等待模式
        if (wait) {
          try {
            const result = await executeCommandSync(command, resolvedCwd, timeoutMs);
            logExec('completed', {
              command,
              cwd: resolvedCwd,
              execId: result.execId,
              exitCode: result.exitCode,
              killed: result.killed,
              stdoutLen: (result.stdout || '').length,
              stderrLen: (result.stderr || '').length
            });
            return jsonResponse(res, 200, {
              success: true,
              level: 'allow',
              execId: result.execId,
              exitCode: result.exitCode,
              stdout: result.stdout || '',
              stderr: result.stderr || '',
              killed: result.killed,
              error: result.error
            });
          } catch (err) {
            logError('exec', 'error', { command, error: err.message });
            return jsonResponse(res, 500, { success: false, error: t('error.execFailed', { message: err.message }) });
          }
        }

        // 异步模式（透传 timeoutMs → 受管模式；未传则维持旧语义）
        const execId = executeCommand(command, resolvedCwd, null, (result) => {
          logExec('completed', {
            command,
            cwd: resolvedCwd,
            execId: result.execId,
            exitCode: result.exitCode,
            killed: result.killed
          });
        }, false, { timeoutMs });
        logExec('started', { command, cwd: resolvedCwd, execId });
        return jsonResponse(res, 200, {
          success: true,
          level: 'allow',
          execId,
          wsUrl: `ws://${host}:${port}/ws/exec/${execId}`
        });
      }

      // 停止命令
      if (pathname === '/api/exec/stop') {
        const stopped = killProcess(body.execId);
        logExec('stopped', { execId: body.execId, success: stopped });
        return jsonResponse(res, 200, { success: stopped, execId: body.execId });
      }

      // 显式 daemon 化：豁免超时（插件端空闲挂起分支调用；
      // 替代"WS 全断开即清定时器"的隐式推断，通讯故障不再意外保活）
      if (pathname === '/api/exec/detach') {
        const detached = detachProcess(body.execId);
        logExec('detached', { execId: body.execId, success: detached });
        return jsonResponse(res, 200, { success: detached, execId: body.execId });
      }

      // === 交互式终端（PTY） ===
      // 与 /api/exec 的一次性命令不同，终端会话常驻 shell，支持 stdin / TUI / 尺寸变化。
      // PTY 依赖（隔离目录 deps/terminal）缺失时回 503 并在后台自动安装，不影响其他功能。
      if (pathname === '/api/terminal/deps/install' && req.method === 'POST') {
        if (agentOperationInProgress) {
          return jsonResponse(res, 409, { success: false, error: t('error.operationInProgress') });
        }
        const result = startTerminalInstall(t);
        if (result.started) logSystem('terminal_install', { reason: 'api_request' });
        // 已在安装中回 200 + alreadyRunning：幂等重入，前端继续轮询而不是报错
        return jsonResponse(res, 200, result);
      }

      if (pathname === '/api/terminal/sessions') {
        if (!isTerminalAvailable()) {
          return terminalUnavailableResponse(res, t);
        }

        if (req.method === 'POST') {
          const cwdCheck = await resolveExecCwd(body.cwd, scope, t);
          if (!cwdCheck.allowed) {
            logSecurity('terminal_cwd_blocked', { cwd: cwdCheck.cwd, reason: cwdCheck.reason, sessionId: scope.sessionId });
            return jsonResponse(res, 403, {
              success: false,
              error: t('error.terminalCwdBlocked', { reason: cwdCheck.reason }),
              hint: cwdCheck.hint,
            });
          }
          try {
            const session = createTerminalSession({
              cwd: cwdCheck.cwd,
              cols: body.cols,
              rows: body.rows,
              sessionId: scope.sessionId,
            });
            logExec('terminal_open', { termId: session.termId, cwd: session.cwd, sessionId: scope.sessionId });
            return jsonResponse(res, 200, {
              success: true,
              termId: session.termId,
              cwd: session.cwd,
              cols: session.cols,
              rows: session.rows,
              wsUrl: `ws://${host}:${port}/ws/terminal/${session.termId}`,
            });
          } catch (err) {
            if (err?.code === 'too_many_sessions') {
              return jsonResponse(res, 429, { success: false, code: 'too_many_sessions', error: t('error.tooManyTerminalSessions') });
            }
            logError('terminal', 'create_failed', { error: err?.message || String(err) });
            return jsonResponse(res, 500, { success: false, error: t('error.terminalCreateFailed', { message: err?.message || '' }) });
          }
        }

        if (req.method === 'DELETE') {
          const closed = closeTerminalSession(body.termId);
          if (closed) logExec('terminal_close', { termId: body.termId });
          return jsonResponse(res, 200, { success: closed, termId: body.termId });
        }

        return jsonResponse(res, 405, { success: false, error: t('error.methodNotAllowed') });
      }

      // === Skill 操作（需要 body） ===

      // 回收站恢复
      if (pathname === '/api/trash/restore') {
        if (!body.trashId) return jsonResponse(res, 400, { success: false, error: t('error.missingTrashId') });
        const result = await restoreFromTrash(body.trashId, t);
        if (result.success) {
          logFs('trash_restore', { trashId: body.trashId, restoredPath: result.restoredPath });
        } else {
          logSecurity('trash_restore_failed', { trashId: body.trashId, reason: result.error });
        }
        return jsonResponse(res, result.success ? 200 : 400, result);
      }

      // 审计日志查询
      if (pathname === '/api/logs/query') {
        const limit = Math.min(body.limit || 200, 500); // 单次最多 500 条
        const cat = body.category || null;
        // 默认只查询最近 7 天的日志
        const today = new Date();
        const dates = [];
        for (let i = 0; i < 7; i++) {
          const d = new Date(today);
          d.setDate(d.getDate() - i);
          dates.push(d.toISOString().slice(0, 10));
        }
        let allEntries = [];
        for (const date of dates) {
          const result = queryLogs({ date, category: cat, limit: limit - allEntries.length, offset: 0 });
          allEntries = allEntries.concat(result.entries);
          if (allEntries.length >= limit) break;
        }
        allEntries = allEntries.slice(0, limit);
        return jsonResponse(res, 200, { success: true, entries: allEntries, total: allEntries.length, dates });
      }

      // 执行 Skill
      if (pathname === '/api/skill/run') {
        if (!body.name) return jsonResponse(res, 400, { success: false, error: t('error.missingName') });
        // 技能的 agent_file / agent_exec / agent_search 步骤走同一套沙箱，
        // 必须带本会话的目录上下文，否则会话目录会被判成越界
        const result = await runSkill(body.name, body.params || {}, undefined, scope);
        logSystem('skill_run', { skillName: body.name, success: result.success });
        return jsonResponse(res, result.success ? 200 : 400, result);
      }

      // 导入 Skill
      if (pathname === '/api/skill/import') {
        if (!body.name || !body.steps) {
          return jsonResponse(res, 400, { success: false, error: t('error.missingNameAndSteps') });
        }
        const result = await importSkill(body);
        logSystem('skill_import', { skillName: body.name });
        return jsonResponse(res, result.success ? 200 : 400, result);
      }

      // 删除 Skill
      if (pathname === '/api/skill/delete') {
        if (!body.name) return jsonResponse(res, 400, { success: false, error: t('error.missingName') });
        const result = await removeSkill(body.name);
        logSystem('skill_remove', { skillName: body.name });
        return jsonResponse(res, result.success ? 200 : 400, result);
      }

      // 切换 Skill 启用/停用
      if (pathname === '/api/skill/toggle') {
        if (!body.name) return jsonResponse(res, 400, { success: false, error: t('error.missingName') });
        const result = toggleSkill(body.name);
        logSystem('skill_toggle', { skillName: body.name, enabled: result.enabled });
        return jsonResponse(res, result.success ? 200 : 400, result);
      }

      // 重新加载 Skill
      if (pathname === '/api/skill/reload') {
        const count = await reloadSkills();
        logSystem('skill_reload', { count });
        return jsonResponse(res, 200, { success: true, count });
      }

      // === Agent Skill Markdown 管理 ===

      // 创建/更新 Agent Skill Markdown
      if (pathname === '/api/skill/save-markdown') {
        if (!body.name) {
          return jsonResponse(res, 400, { success: false, error: t('error.missingName') });
        }
        if (!body.markdown && !body.prompt) {
          return jsonResponse(res, 400, { success: false, error: t('error.missingMarkdownOrPrompt') });
        }
        // 检查是否为不可编辑的内置技能
        const { skills: skillsMap } = await import('./skill/registry.js');
        const existingSkill = skillsMap.get(body.name);
        if (existingSkill?.builtin && existingSkill?.editable === false) {
          return jsonResponse(res, 403, { success: false, error: t('error.builtinSkillNotEditable', { name: body.name }) });
        }
        const skillDef = {
          type: 'agent',
          name: body.name,
          description: body.description || '',
          version: body.version || '1.0',
          enabled: body.enabled !== false,
          fullPrompt: body.markdown || body.prompt || '',
          prompt: body.markdown || body.prompt || ''
        };
        const result = saveMarkdownSkill(getSkillsDir(), skillDef);
        if (result.success) {
          // 重新注册
          const { loadMarkdownSkill } = await import('./skill/markdown-loader.js');
          const skill = loadMarkdownSkill(result.dirPath);
          if (skill) {
            skillsMap.set(skill.name, skill);
          }
          logSystem('skill_save_markdown', { skillName: body.name });
        }
        return jsonResponse(res, result.success ? 200 : 400, result);
      }

      // 从 Zip 导入 Agent Skill（base64 编码的 zip 内容）
      if (pathname === '/api/skill/import-zip') {
        if (!body.zipData) {
          return jsonResponse(res, 400, { success: false, error: t('error.missingZipData') });
        }
        try {
          const zipBuffer = Buffer.from(body.zipData, 'base64');
          const result = await importMarkdownSkillFromZip(getSkillsDir(), zipBuffer, body.name);
          if (result.success && result.skill) {
            const { skills } = await import('./skill/registry.js');
            skills.set(result.skill.name, result.skill);
            logSystem('skill_import_zip', { skillName: result.skill.name });
          }
          return jsonResponse(res, result.success ? 200 : 400, result);
        } catch (err) {
          return jsonResponse(res, 400, { success: false, error: t('error.zipImportFailed', { message: err.message }) });
        }
      }

      // 从 URL 导入 Agent Skill
      if (pathname === '/api/skill/import-url') {
        if (!body.url) {
          return jsonResponse(res, 400, { success: false, error: t('error.missingUrl') });
        }
        try {
          const result = await importMarkdownSkillFromUrl(getSkillsDir(), body.url);
          if (result.success && result.skill) {
            const { skills } = await import('./skill/registry.js');
            skills.set(result.skill.name, result.skill);
            logSystem('skill_import_url', { skillName: result.skill.name, url: body.url });
          }
          return jsonResponse(res, result.success ? 200 : 400, result);
        } catch (err) {
          return jsonResponse(res, 400, { success: false, error: t('error.urlImportFailed', { message: err.message }) });
        }
      }

      // === MCP 操作（需要 body） ===

      // 添加 MCP 服务器
      if (pathname === '/api/mcp/servers' && req.method === 'POST') {
        const isHttp = body.transport === 'sse' || body.transport === 'streamableHttp' || body.transport === 'websocket';
        if (!body.id) {
          return jsonResponse(res, 400, { success: false, error: t('error.missingId') });
        }
        if (isHttp && !body.url) {
          return jsonResponse(res, 400, { success: false, error: t('error.httpRequiresUrl') });
        }
        if (!isHttp && !body.command) {
          return jsonResponse(res, 400, { success: false, error: t('error.stdioRequiresCommand') });
        }
        // stdio 传输：对 command + args 做安全校验，防止 MCP 成为命令管控后门
        if (!isHttp) {
          const fullCmd = body.args?.length > 0
            ? `${body.command} ${body.args.join(' ')}`
            : body.command;
          const cmdCheck = checkCommand(fullCmd, false, t);
          if (cmdCheck.level === 'deny') {
            logSecurity('mcp_stdio_denied', { command: fullCmd, reason: cmdCheck.reason });
            return jsonResponse(res, 403, { success: false, error: t('error.mcpCommandBlocked', { reason: cmdCheck.reason }) });
          }
          if (cmdCheck.level === 'confirm') {
            logSecurity('mcp_stdio_confirm_required', { command: fullCmd, reason: cmdCheck.reason });
            return jsonResponse(res, 200, { success: true, level: 'confirm', reason: cmdCheck.reason, message: t('message.mcpCommandConfirm', { reason: cmdCheck.reason }) });
          }
        }
        const result = await addMcpServer(body);
        logSystem('mcp_server_add', { serverId: body.id });
        return jsonResponse(res, result.success ? 200 : 400, result);
      }

      // 删除 MCP 服务器
      if (pathname === '/api/mcp/servers' && req.method === 'DELETE') {
        if (!body.id) return jsonResponse(res, 400, { success: false, error: t('error.missingIdParam') });
        const result = await removeMcpServer(body.id);
        logSystem('mcp_server_remove', { serverId: body.id });
        return jsonResponse(res, result.success ? 200 : 400, result);
      }

      // MCP 连接
      if (pathname === '/api/mcp/servers/connect') {
        if (!body.id) return jsonResponse(res, 400, { success: false, error: t('error.missingIdParam') });
        const result = await connectMcpServer(body.id);
        logSystem('mcp_server_connect', { serverId: body.id, success: result.success });
        return jsonResponse(res, result.success ? 200 : 500, result);
      }

      // MCP 断开
      if (pathname === '/api/mcp/servers/disconnect') {
        if (!body.id) return jsonResponse(res, 400, { success: false, error: t('error.missingIdParam') });
        const result = await disconnectMcpServer(body.id);
        logSystem('mcp_server_disconnect', { serverId: body.id });
        return jsonResponse(res, 200, result);
      }

      // MCP 启用/禁用切换
      if (pathname === '/api/mcp/servers/toggle') {
        if (body.id === undefined || body.enabled === undefined) {
          return jsonResponse(res, 400, { success: false, error: t('error.missingIdAndEnabled') });
        }
        // 禁用时先断开连接，确保工具立即可用/不可用
        if (!body.enabled) {
          await disconnectMcpServer(body.id);
        }
        const result = await toggleMcpServer(body.id, body.enabled);
        logSystem('mcp_server_toggle', { serverId: body.id, enabled: body.enabled });
        return jsonResponse(res, result.success ? 200 : 400, result);
      }

      // MCP 工具调用
      if (pathname === '/api/mcp/call') {
        if (!body.serverId || !body.toolName) {
          return jsonResponse(res, 400, { success: false, error: t('error.missingServerIdAndToolName') });
        }
        const result = await callMcpTool(body.serverId, body.toolName, body.args || {});
        logSystem('mcp_tool_call', { serverId: body.serverId, toolName: body.toolName, success: result.success });
        return jsonResponse(res, result.success ? 200 : 500, result);
      }
    }

    // ========== 外部任务插件接口（配对 token + X-AIH-Identity 声明安装身份） ==========
    if (pathname.startsWith('/api/ext/')) {
      return extApiRouter(req, res, pathname, url, t, extId, requestBody);
    }

    // ========== Skill 管理接口（仅 GET 路由） ==========

    // Skill 列表
    if (req.method === 'GET' && pathname === '/api/skill/list') {
      return jsonResponse(res, 200, getSkillList());
    }

    // Skill 详情
    if (req.method === 'GET' && pathname === '/api/skill/detail') {
      const name = url.searchParams.get('name');
      if (!name) return jsonResponse(res, 400, { success: false, error: t('error.missingName') });
      return jsonResponse(res, 200, getSkill(name));
    }

    // Agent Skill Prompts（用于 AI System Prompt 注入）
    if (req.method === 'GET' && pathname === '/api/skill/agent-prompts') {
      const prompts = getAgentSkillPrompts();
      return jsonResponse(res, 200, { success: true, prompts });
    }

    // 按需加载单个 Agent Skill 的完整内容
    if (req.method === 'GET' && pathname === '/api/skill/agent-prompt') {
      const skillName = url.searchParams.get('name');
      if (!skillName) return jsonResponse(res, 400, { success: false, error: t('error.missingName') });
      // 项目技能优先：同一份 .ai-helper/skills 跟随会话工作目录，同名时覆盖全局技能
      const projectSkill = getProjectSkillPrompt(scope.workdir, skillName);
      if (projectSkill) return jsonResponse(res, 200, projectSkill);
      const result = getAgentSkillPrompt(skillName);
      return jsonResponse(res, result.success ? 200 : 404, result);
    }

    // 导出 Agent Skill ZIP（base64 编码，包含 SKILL.md 与全部资源）
    if (req.method === 'GET' && pathname === '/api/skill/export') {
      const name = url.searchParams.get('name');
      if (!name) return jsonResponse(res, 400, { success: false, error: t('error.missingName') });
      const result = getSkill(name);
      if (!result.success) return jsonResponse(res, 404, result);
      const skill = result.skill;
      if (skill.type !== 'agent') {
        return jsonResponse(res, 400, { success: false, error: t('error.notAgentSkill') });
      }
      try {
        const zipBuffer = await exportMarkdownSkillToZip(skill.dirPath);
        const skillDirName = basename(skill.dirPath);
        return jsonResponse(res, 200, {
          success: true,
          fileName: `${skillDirName}.zip`,
          zipData: zipBuffer.toString('base64')
        });
      } catch (err) {
        return jsonResponse(res, 500, { success: false, error: t('error.packFailed', { message: err.message }) });
      }
    }

    // Agent Skill 的 SKILL.md 内容
    if (req.method === 'GET' && pathname === '/api/skill/markdown') {
      const name = url.searchParams.get('name');
      if (!name) return jsonResponse(res, 400, { success: false, error: t('error.missingName') });
      const result = getSkill(name);
      if (!result.success) return jsonResponse(res, 404, result);
      const skill = result.skill;
      if (skill.type !== 'agent') {
        return jsonResponse(res, 400, { success: false, error: t('error.notAgentSkill') });
      }
      return jsonResponse(res, 200, {
        success: true,
        name: skill.name,
        markdown: skill.fullPrompt || skill.prompt || '',
        frontmatter: {
          name: skill.name,
          description: skill.description,
          version: skill.version,
          enabled: skill.enabled
        },
        resources: skill.resources || [],
        dirPath: skill.dirPath
      });
    }

    // Skill 资源文件内容
    if (req.method === 'GET' && pathname === '/api/skill/resource') {
      const name = url.searchParams.get('name');
      const resource = url.searchParams.get('resource');
      if (!name || !resource) {
        return jsonResponse(res, 400, { success: false, error: t('error.missingNameOrResource') });
      }
      const result = getSkill(name);
      if (!result.success) return jsonResponse(res, 404, result);
      const skill = result.skill;
      if (skill.type !== 'agent') {
        return jsonResponse(res, 400, { success: false, error: t('error.notAgentSkill') });
      }
      const resInfo = skill.resources?.find(r => r.name === resource);
      if (!resInfo) {
        return jsonResponse(res, 404, { success: false, error: t('error.resourceNotFound', { resource }) });
      }
      try {
        const content = await readFile(resInfo.path, 'utf-8');
        return jsonResponse(res, 200, { success: true, name: resource, content, size: resInfo.size });
      } catch (err) {
        return jsonResponse(res, 500, { success: false, error: t('error.readResourceFailed', { message: err.message }) });
      }
    }

    // ========== MCP 管理接口（仅 GET 路由） ==========

    // 回收站列表
    if (req.method === 'GET' && pathname === '/api/trash/list') {
      const result = await listTrash();
      return jsonResponse(res, 200, result);
    }

    // MCP Servers 列表
    if (req.method === 'GET' && pathname === '/api/mcp/servers') {
      return jsonResponse(res, 200, getMcpServersStatus());
    }

    // MCP 工具列表
    if (req.method === 'GET' && pathname === '/api/mcp/tools') {
      const serverId = url.searchParams.get('serverId') || undefined;
      return jsonResponse(res, 200, getMcpTools(serverId));
    }

    // ========== RAG 知识库检索接口（可选依赖，按需加载） ==========

    // RAG 依赖安装（固定白名单 + 异步任务；位于认证区，强制 Bearer，不走本机来源免认证豁免）
    if (req.method === 'POST' && pathname === '/api/rag/install') {
      // 更新操作进行中时拒绝（R2）：与 /api/agent/update 双向互斥
      if (agentOperationInProgress) {
        return jsonResponse(res, 409, { success: false, error: t('error.operationInProgress') });
      }
      const result = startRagInstall(t);
      if (result.started) {
        logSystem('rag_install', { reason: 'api_request', extId });
      }
      return jsonResponse(res, result.started ? 200 : 409, result);
    }

    // RAG 安装进度轮询（前端每隔数秒查询一次）
    if (req.method === 'GET' && pathname === '/api/rag/install/status') {
      return jsonResponse(res, 200, getRagInstallStatus());
    }

    // 重新检测 RAG 依赖可用性（手动安装依赖后调用；探测在子进程执行，失败时附带真实原因）
    if (req.method === 'POST' && pathname === '/api/rag/detect') {
      resetRagDetection();
      const available = await detectRagAvailable();
      const error = available ? null : getLastRagProbeError();
      return jsonResponse(res, 200, { success: true, available, error });
    }

    // 其余 RAG 接口：依赖不可用时直接 503（不加载路由模块）
    if (pathname.startsWith('/api/rag/')) {
      if (!isRagAvailable()) {
        return jsonResponse(res, 503, { success: false, error: t('error.ragNotAvailable') });
      }
      // 动态 import：仅在依赖可用且真实收到请求时加载 RAG 路由模块
      let ragRouter;
      try {
        ({ ragRouter } = await import('./rag/routes.js'));
      } catch (err) {
        // 长驻进程内模块求值失败会被 Node 永久缓存（重启代理端才能恢复，见 detect.js R8）：
        // 给出明确指引与真实错误，避免停留在不可诊断的 500
        logError('system', 'rag_route_load_failed', { error: err.message });
        return jsonResponse(res, 500, { success: false, error: t('error.ragLoadFailed', { message: err.message }) });
      }
      return ragRouter(req, res, pathname, url, t, requestBody, scope);
    }

    // ========== 语音输入（本地 STT）接口（可选组件，默认不装不启用） ==========

    if (pathname.startsWith('/api/asr/')) {
      // 依赖安装/检测：固定白名单 + 强制 Bearer（位于认证区，不走本机来源免认证豁免）
      if (req.method === 'POST' && pathname === '/api/asr/deps/install') {
        if (agentOperationInProgress) {
          return jsonResponse(res, 409, { success: false, error: t('error.operationInProgress') });
        }
        const result = startAsrInstall(t);
        if (result.started) logSystem('asr_install', { reason: 'api_request', extId });
        // 已在安装中一律回 200 + alreadyRunning：这是幂等重入而非错误，
        // 前端据此继续轮询进度，避免把「重复点击」误报成「安装失败」
        return jsonResponse(res, 200, result);
      }

      if (req.method === 'GET' && pathname === '/api/asr/deps/install/status') {
        return jsonResponse(res, 200, getAsrInstallStatus());
      }

      if (req.method === 'POST' && pathname === '/api/asr/deps/detect') {
        resetAsrDetection();
        const available = await detectAsrAvailable({ force: true });
        return jsonResponse(res, 200, {
          success: true,
          available,
          error: available ? null : getLastAsrProbeError(),
        });
      }

      // 依赖不可用时的降级：只拦截真正需要引擎的端点；
      // status / config / models* 必须可用，否则配置页无法告诉用户「缺哪一环」
      if (!isAsrDepsIndependentPath(pathname) && !isAsrAvailable()) {
        return jsonResponse(res, 503, { success: false, code: 'deps_missing', error: t('error.asrNotAvailable') });
      }
      return asrRouter(req, res, pathname, url, t, requestBody);
    }

    // 长期记忆业务端点（逻辑与数据文件同侧；零外部依赖，静态加载）
    if (pathname.startsWith('/api/memory/')) {
      return memoryRouter(req, res, pathname, url, t, requestBody);
    }

    // 404
    jsonResponse(res, 404, { success: false, error: t('error.unknownApiPath') });
  }

  // 追踪所有活跃 socket 连接，用于优雅关闭时强制断开
  const activeSockets = new Set();

  server.on('connection', (socket) => {
    activeSockets.add(socket);
    socket.on('close', () => activeSockets.delete(socket));
  });

  // ==================== WebSocket Server ====================
  const wss = new WebSocketServer({ noServer: true });

  // 语音输入流式会话管理器（进程级单例；并发上限见 asr/config.js）
  const asrSessions = createAsrSessionManager({
    getModels: () => {
      const resolved = resolveAsrModels();
      return { online: resolved.online, offline: resolved.offline, vad: resolved.vad };
    },
    getIdleUnloadMs: () => getAsrConfig().idleUnloadMs,
    // 识别节奏档位：会话创建时快照一次（instant/precise 会改变逐句精修行为）
    getPacing: () => getAsrConfig().asrPacing,
    onError: (stage, err) => logError('system', 'asr_session_error', { stage, error: err?.message || String(err) }),
    onLog: (event, payload) => logSystem(event, payload),
  });

  server.on('upgrade', (request, socket, head) => {
    let url;
    try {
      url = new URL(request.url, `http://${host}:${port}`);
    } catch {
      socket.destroy();
      return;
    }
    const pathParts = url.pathname.split('/');

    if (pathParts[1] === 'ws' && pathParts[2] === 'exec') {
      const execId = pathParts[3];

      // WebSocket 连接也同步语言到各子模块
      const wsLang = getRequestI18n(request).lang;
      setExecutorLang(wsLang);
      setSecurityLang(wsLang);
      setConfigLang(wsLang);

      // WebSocket 认证：优先用 Authorization Header；回退到 ?token= query 是因为
      // 浏览器 WebSocket API 不支持自定义 Header（插件端 new WebSocket() 无法设置 Header）。
      // 安全注意：query token 可能被代理日志/Referer 记录，故此处绝不将 token 写入任何日志。
      const authHeader = request.headers.authorization;
      let token = null;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.slice(7);
      } else {
        token = url.searchParams.get('token');
      }
      if (!verifyToken(token)) {
        logSecurity('ws_auth_invalid', { execId });
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        const added = addWsClient(execId, ws);
        if (!added) {
          ws.send(JSON.stringify({ type: 'error', error: getRequestI18n(request).t('error.processNotFound'), execId }));
          // 进程已不存在，发送错误后关闭 WebSocket，避免客户端空等
          ws.close();
          return;
        }
        // 控制面心跳：检测半开连接（TCP 假死）。浏览器对 ping 自动回 pong，
        // 两拍未回视为连接已死 → terminate → 走 disconnect 收敛路径（受管模式定时器仍在）
        ws.isAlive = true;
        ws.on('pong', () => { ws.isAlive = true; });
        const heartbeat = setInterval(() => {
          if (ws.readyState !== 1) { clearInterval(heartbeat); return; }
          if (!ws.isAlive) { try { ws.terminate(); } catch {} clearInterval(heartbeat); return; }
          ws.isAlive = false;
          ws.ping();
        }, 30000);
        heartbeat.unref();
        // 客户端断开时，从监听列表中移除；所有客户端都断开后按受管/旧语义分别处理超时
        ws.on('close', () => {
          clearInterval(heartbeat);
          disconnectWsClient(execId, ws);
        });
      });
    } else if (pathParts[1] === 'ws' && pathParts[2] === 'terminal') {
      // 交互式终端通道：双向 input/output + resize；鉴权规则与 /ws/exec 一致
      const termId = pathParts[3];
      const authHeader = request.headers.authorization;
      let token = null;
      if (authHeader && authHeader.startsWith('Bearer ')) token = authHeader.slice(7);
      else token = url.searchParams.get('token');
      if (!verifyToken(token)) {
        logSecurity('ws_terminal_auth_invalid', { termId });
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        const attached = attachTerminalClient(termId, ws, {
          cols: Number(url.searchParams.get('cols')) || undefined,
          rows: Number(url.searchParams.get('rows')) || undefined,
        });
        if (!attached) {
          ws.send(JSON.stringify({ type: 'error', error: getRequestI18n(request).t('error.terminalSessionNotFound'), termId }));
          ws.close();
          return;
        }
        ws.isAlive = true;
        ws.on('pong', () => { ws.isAlive = true; });
        const heartbeat = setInterval(() => {
          if (ws.readyState !== 1) { clearInterval(heartbeat); return; }
          if (!ws.isAlive) { try { ws.terminate(); } catch {} clearInterval(heartbeat); return; }
          ws.isAlive = false;
          ws.ping();
        }, 30000);
        heartbeat.unref();
        ws.on('message', (data) => handleTerminalClientMessage(termId, ws, data));
        ws.on('close', () => {
          clearInterval(heartbeat);
          detachTerminalClient(termId, ws);
        });
      });
    } else if (pathParts[1] === 'ws' && pathParts[2] === 'asr') {
      // 语音输入流式通道：鉴权规则与 /ws/exec 完全一致（Header 优先，回退 ?token=）
      const asrSessionId = pathParts[3] || randomBytes(8).toString('hex');
      const wsLang = getRequestI18n(request).lang;
      setAsrLang(wsLang);

      const authHeader = request.headers.authorization;
      let asrToken = null;
      if (authHeader && authHeader.startsWith('Bearer ')) asrToken = authHeader.slice(7);
      else asrToken = url.searchParams.get('token');
      if (!verifyToken(asrToken)) {
        logSecurity('ws_asr_auth_invalid', { sessionId: asrSessionId });
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      // 依赖不可用时直接拒连（客户端按 deps_missing 引导用户去安装）
      if (!isAsrAvailable()) {
        socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        // 控制面心跳：与 /ws/exec 同节奏，检测半开连接
        ws.isAlive = true;
        ws.on('pong', () => { ws.isAlive = true; });
        const heartbeat = setInterval(() => {
          if (ws.readyState !== 1) { clearInterval(heartbeat); return; }
          if (!ws.isAlive) { try { ws.terminate(); } catch {} clearInterval(heartbeat); return; }
          ws.isAlive = false;
          ws.ping();
        }, 30000);
        heartbeat.unref();
        ws.on('close', () => clearInterval(heartbeat));

        asrSessions.attach(ws, asrSessionId, {
          language: url.searchParams.get('language') || getAsrConfig().language,
        });
      });
    } else {
      socket.destroy();
    }
  });

  // Start server
  server.on('error', (err) => {
    console.error(`[Agent] ${ln('serverError')}:`, err.message);
    logError('system', 'server_error', { message: err.message, code: err.code });
    if (err.code === 'EADDRINUSE') {
      console.error(`[Agent] ${ln('portInUse')}`);
      process.exit(1);
    }
  });

  server.listen(port, host, () => {
    console.log(`[Agent] ${ln('httpStarted', { host, port })}`);
    console.log(`[Agent] ${ln('wsStarted', { host, port })}`);

    // 同步 server 级语言到各子模块，确保启动日志语言一致（--lang / AI_HELPER_LANG / 系统检测）
    setLoggerLocale(serverLang);
    setAuthLang(serverLang);
    setTrashLang(serverLang);
    setConfigLang(serverLang);
    setExecutorLang(serverLang);
    setSecurityLang(serverLang);
    setSearchLang(serverLang);
    setRagLang(serverLang);
    setAsrLang(serverLang);
    setSkillLoaderLang(serverLang);
    setSkillRegistryLang(serverLang);
    setSkillExecutorLang(serverLang);
    setMarkdownLoaderLang(serverLang);
    setMcpRegistryLang(serverLang);
    setMcpClientLang(serverLang);

    startPairCodeRotation();

    // 启动回收站定期清理（每6小时）+ 启动时清理一次过期文件
    startPeriodicCleanup();

    // 后台异步初始化 MCP 和 Skill，不阻塞主流程
    (async () => {
      try {
        await initializeMcpRegistry();
      } catch (err) {
        console.error(`[Agent] ${ln('mcpInitFailed')}:`, err.message);
      }

      try {
        await initializeSkillRegistry();
        startSkillDirWatcher();
      } catch (err) {
        console.error(`[Agent] ${ln('skillInitFailed')}:`, err.message);
      }
    })();

    // 语音输入：零成本磁盘判定 → 必要时子进程探测 → 预热（全异步，不阻塞启动）
    // 未装依赖的用户不会付出任何探测/加载开销（见 asr/detect.js 文件头）。
    (async () => {
      try {
        const available = await detectAsrAvailable();
        if (!available) return;
        const config = getAsrConfig();
        if (!config.enabled) return;
        const resolved = resolveAsrModels();
        if (!resolved.online && !resolved.offline) return;
        // 流式引擎在主线程预热，offline 引擎在 worker 线程预热（不阻塞启动，也不重复驻留模型）
        const result = await warmupAsrEngines(resolved, { idleUnloadMs: config.idleUnloadMs });
        if (result.failed.length > 0) {
          logError('system', 'asr_warmup_failed', { failed: result.failed });
        }
        if (result.warmed.length > 0) {
          logSystem('asr_warmup', { warmed: result.warmed, trigger: 'startup' });
        }
      } catch (err) {
        console.error(`[Agent] ASR warmup failed:`, err.message);
      }
    })();
  });

  /**
   * 监听技能目录（~/.ai-helper-agent/skills/）的文件变更，
   * 当对话中通过写文件创建/更新技能后，自动重新扫描并加载，无需手动「重新加载」。
   */
  let skillDirWatchTimer = null;
  let skillDirWatcher = null;
  function startSkillDirWatcher() {
    try {
      const dir = getSkillsDir();
      if (!existsSync(dir)) return;
      skillDirWatcher = watch(dir, { recursive: true }, (_event, filename) => {
        if (!filename) return;
        // 仅关心 SKILL.md / _meta.json 等技能相关文件变更
        if (!/\.md$|\.json$/.test(filename)) return;
        if (skillDirWatchTimer) clearTimeout(skillDirWatchTimer);
        skillDirWatchTimer = setTimeout(async () => {
          try {
            await reloadSkills();
            logSystem('skill_auto_reload', { reason: 'dir_change', file: filename });
          } catch (err) {
            console.error(`[Agent] Skill auto-reload failed:`, err.message);
          }
        }, 800);
      });
      skillDirWatcher.on('error', (err) => {
        console.warn(`[Agent] Skill dir watcher error:`, err.message);
      });
    } catch (err) {
      console.warn(`[Agent] Failed to start skill dir watcher:`, err.message);
    }
  }

  // 优雅关闭（异步 + 防并发 + 超时兜底）
  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Agent] ${ln('shuttingDown')}`);

    // Timeout safety: force exit after 10s to prevent server.close() from hanging
    const forceExitTimer = setTimeout(() => {
      console.log(`[Agent] ${ln('gracefulShutdownTimeout')}`);
      process.exit(1);
    }, 10000);
    forceExitTimer.unref();

    stopPairCodeRotation();
    stopPeriodicCleanup();

    // 中止 RAG 依赖安装并回收 npm 进程树（R1/R3）：不留孤儿 npm 继续写依赖目录
    try { await stopRagInstall(); } catch {}

    // 中止 ASR 依赖安装 + 释放全部流式会话（不留孤儿 npm / 原生引擎句柄）
    try { await stopAsrInstall(); } catch {}
    try { asrSessions.closeAll(); } catch {}
    // 中止终端依赖安装（不留孤儿 npm 继续写 deps/terminal）
    try { await stopTerminalInstall(); } catch {}
    // 交互式终端：关闭所有 PTY，避免代理退出后留下孤儿 shell
    try { closeAllTerminalSessions(); } catch {}
    // offline 定稿线程也要收掉：native 会话持有几百 MB，进程退出前让它先 free
    try { await closeOfflinePool(); } catch {}
    // 本地 embedding 子进程（onnxruntime）同样要收：它跑在独立进程里，父进程退出不会自动回收
    try { await closeEmbedWorker(); } catch {}

    // 终止所有运行中的进程
    for (const entry of getRunningProcesses()) {
      killProcess(entry.execId);
    }

    // 关闭所有 MCP 连接
    try { await shutdownMcpRegistry(); } catch {}

    // 强制断开所有 WebSocket 客户端
    wss.clients.forEach((client) => {
      try { client.terminate(); } catch {}
    });

    // 强制销毁所有活跃 HTTP socket，避免 server.close() 挂起等待
    for (const socket of activeSockets) {
      try { socket.destroy(); } catch {}
    }

    // 等待 server 和 wss 关闭
    await Promise.all([
      new Promise(resolve => server.close(resolve)),
      new Promise(resolve => wss.close(resolve))
    ]);

    // 清理 PID 文件
    try { if (await exists(PID_FILE)) await unlink(PID_FILE); } catch {}

    clearTimeout(forceExitTimer);
    logSystem('server_stop', { reason: 'shutdown' });
    process.exit(0);
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  // 全局崩溃防护：捕获未处理的异常，记录日志但不退出进程
  if (process.listenerCount('uncaughtException') === 0) {
    process.on('uncaughtException', (err) => {
      console.error(`[Agent] ${ln('uncaughtException')}:`, err);
      logError('system', 'uncaught_exception', { message: err.message, stack: err.stack });
    });
  }

  if (process.listenerCount('unhandledRejection') === 0) {
    process.on('unhandledRejection', (reason) => {
      console.error(`[Agent] ${ln('unhandledRejection')}:`, reason);
      logError('system', 'unhandled_rejection', { message: reason?.message || String(reason), stack: reason?.stack });
    });
  }

  return { server, wss, shutdown };
}
