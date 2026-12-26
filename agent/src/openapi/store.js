// agent/src/openapi/store.js - 外部任务（Open API）落盘基础设施
// 所有数据都在 ~/.ai-helper-agent/openapi/ 下，一个任务一个 JSON 文件：
//   settings.json     开放 API 总开关与保留策略
//   identities.json   插件安装身份（extensionId + 安装级 identityId）
//   keys.json         开放 API 密钥（secret 混淆落盘，与 pairings.json 同策略）
//   tasks/<id>.json   外部任务
// 写文件统一走「临时文件 + rename」的原子替换，避免进程被杀时留下半截 JSON。

import { join } from 'path';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, chmodSync, readdirSync, unlinkSync, statSync } from 'fs';
import { randomBytes } from 'crypto';
import { AGENT_DIR } from '../config.js';

export const OPENAPI_DIR = join(AGENT_DIR, 'openapi');
export const TASKS_DIR = join(OPENAPI_DIR, 'tasks');
const SETTINGS_FILE = join(OPENAPI_DIR, 'settings.json');
export const IDENTITY_FILE = join(OPENAPI_DIR, 'identities.json');
export const KEY_FILE = join(OPENAPI_DIR, 'keys.json');

/** 开放 API 默认策略：待处理 7 天过期、终态保留 7 天、单密钥最多 50 条待处理 */
export const DEFAULT_SETTINGS = {
  enabled: true,
  pendingTtlDays: 7,
  keepDays: 7,
  maxPendingPerKey: 50,
  // 回调地址默认拒绝内网/本机（防 SSRF）；用户确有内网回调需求时可在 settings.json 里打开
  allowPrivateCallbacks: false,
};

let settingsCache = null;
let settingsCacheMtime = 0;

// 写互斥：同名文件串行，避免并发读改写互相覆盖
const locks = new Map();

function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const next = prev.then(() => fn());
  // 用 catch 兜住尾部 rejection，否则一次失败会让后续同 key 的写入全部被拒
  const tail = next.catch(() => {});
  locks.set(key, tail);
  // 队列排空后移除条目：任务 id 无上限，长期运行的进程不能为每个历史任务常驻一个 Promise
  tail.then(() => {
    if (locks.get(key) === tail) locks.delete(key);
  });
  return next;
}

export function ensureOpenApiDirs() {
  if (!existsSync(OPENAPI_DIR)) mkdirSync(OPENAPI_DIR, { recursive: true, mode: 0o700 });
  if (!existsSync(TASKS_DIR)) mkdirSync(TASKS_DIR, { recursive: true, mode: 0o700 });
}

function getMtime(file) {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * 读取 JSON 文件；文件不存在或损坏时返回 fallback
 * @param {string} file
 * @param {*} fallback
 */
export function readJson(file, fallback) {
  try {
    if (!existsSync(file)) return fallback;
    return JSON.parse(readFileSync(file, 'utf-8'));
  } catch (err) {
    console.error(`[OpenAPI] read ${file} failed:`, err.message);
    return fallback;
  }
}

/**
 * 原子写入 JSON（0600）
 * @param {string} file
 * @param {*} data
 */
export function writeJson(file, data) {
  ensureOpenApiDirs();
  const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 });
    renameSync(tmp, file);
  } catch (err) {
    // 写失败（磁盘满/权限）时清掉半截临时文件，否则会在数据目录里越积越多
    try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* 清理失败不影响主流程 */ }
    throw err;
  }
  try { chmodSync(file, 0o600); } catch { /* Windows 上可能不支持 */ }
}

/**
 * 读改写一个小 JSON 文件（加锁）
 * @param {string} file
 * @param {*} fallback
 * @param {(data: any) => any} mutator 返回值即新数据；返回 undefined 表示不写盘
 */
export function updateJson(file, fallback, mutator) {
  return withLock(file, () => {
    const data = readJson(file, fallback);
    const next = mutator(data);
    if (next !== undefined) writeJson(file, next);
    return next === undefined ? data : next;
  });
}

/** 任务文件加锁（按任务 id） */
export function withTaskLock(taskId, fn) {
  return withLock(`task:${taskId}`, fn);
}

// ==================== 设置 ====================

function clampDays(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(365, n);
}

/** 读取开放 API 设置（带 mtime 缓存，settings.json 手改后立即生效） */
export function loadSettings() {
  ensureOpenApiDirs();
  const mtime = getMtime(SETTINGS_FILE);
  if (settingsCache && mtime === settingsCacheMtime) return settingsCache;
  const raw = readJson(SETTINGS_FILE, {});
  // 数值字段做一次范围收敛，避免手写成 0/负数把保留策略变成「立刻清空」
  const merged = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
  merged.pendingTtlDays = clampDays(merged.pendingTtlDays, DEFAULT_SETTINGS.pendingTtlDays);
  merged.keepDays = clampDays(merged.keepDays, DEFAULT_SETTINGS.keepDays);
  merged.maxPendingPerKey = Number.isFinite(merged.maxPendingPerKey) && merged.maxPendingPerKey > 0
    ? Math.min(1000, Math.floor(merged.maxPendingPerKey))
    : DEFAULT_SETTINGS.maxPendingPerKey;
  merged.enabled = merged.enabled !== false;
  merged.allowPrivateCallbacks = merged.allowPrivateCallbacks === true;
  settingsCache = merged;
  settingsCacheMtime = mtime;
  return merged;
}

/** 更新设置（部分字段） */
export function saveSettings(patch) {
  const next = { ...loadSettings(), ...(patch || {}) };
  writeJson(SETTINGS_FILE, next);
  settingsCache = null;
  return loadSettings();
}

// ==================== 任务文件 ====================

/**
 * 生成带前缀的随机 id
 * @param {string} prefix
 * @param {number} [bytes]
 */
export function newId(prefix, bytes = 8) {
  return `${prefix}_${Date.now().toString(36)}${randomBytes(bytes).toString('hex')}`;
}

/** 任务文件路径 */
export function taskFile(taskId) {
  return join(TASKS_DIR, `${taskId}.json`);
}

/** 列出所有任务 id（按文件名，不解析 JSON） */
export function listTaskIds() {
  ensureOpenApiDirs();
  try {
    return readdirSync(TASKS_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.slice(0, -5));
  } catch {
    return [];
  }
}

/** 删除任务文件（失败不抛，清理任务里不应因单个坏文件中断） */
export function removeTaskFile(taskId) {
  try {
    const file = taskFile(taskId);
    if (existsSync(file)) unlinkSync(file);
    return true;
  } catch (err) {
    console.error('[OpenAPI] remove task file failed:', taskId, err.message);
    return false;
  }
}
