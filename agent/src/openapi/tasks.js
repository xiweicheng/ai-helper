// agent/src/openapi/tasks.js - 外部任务生命周期（一个任务一个 JSON 文件）
//
// 状态机：pending → running → succeeded / failed
//         pending → canceled（用户拒绝 / 提交方撤销）
//         pending → expired（超过保留期）
// 关键约束：
//  - 只有插件端能「抢占」任务（begin），pending → running 是原子操作，多设备也只会跑一次；
//  - 第三方只能创建、查询、撤销「待处理」任务，不能选择模型/工具/工作目录；
//  - 结果以任务文件为唯一权威来源，回调只是通知。

import { readJson, writeJson, taskFile, withTaskLock, listTaskIds, removeTaskFile, loadSettings, newId, TASKS_DIR } from './store.js';
import { readdirSync, statSync, unlinkSync } from 'fs';
import { join } from 'path';
import { deliverCallback } from './callbacks.js';
import { getKeyName } from './registry.js';

export const STATE = {
  PENDING: 'pending',
  RUNNING: 'running',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  CANCELED: 'canceled',
  EXPIRED: 'expired',
};

export const TERMINAL_STATES = [STATE.SUCCEEDED, STATE.FAILED, STATE.CANCELED, STATE.EXPIRED];

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_TITLE_LEN = 120;
const MAX_TEXT_LEN = 20000;
const MAX_PROGRESS = 30;
const MAX_ATTEMPTS = 10;

/** 读单个任务文件 */
export function readTask(taskId) {
  if (!/^task_[a-z0-9]+$/.test(String(taskId))) return null;
  return readJson(taskFile(taskId), null);
}

/** 列出全部任务（解析文件；量级由保留策略兜住） */
export function readAllTasks() {
  const tasks = [];
  for (const id of listTaskIds()) {
    const task = readJson(taskFile(id), null);
    if (task && task.id) tasks.push(task);
  }
  return tasks;
}

/** 命中幂等键的历史任务（同密钥 24h 内） */
export function findByIdempotency(apiKeyId, idempotencyKey) {
  if (!idempotencyKey) return null;
  const since = Date.now() - DAY_MS;
  for (const task of readAllTasks()) {
    if (task.apiKeyId !== apiKeyId) continue;
    if (task.idempotencyKey !== idempotencyKey) continue;
    if ((task.submittedAt || 0) < since) continue;
    return task;
  }
  return null;
}

/** 某密钥当前待处理任务数 */
export function countPendingByKey(apiKeyId) {
  return readAllTasks().filter((t) => t.apiKeyId === apiKeyId && t.state === STATE.PENDING).length;
}

/** 屏蔽任务里的内部字段，给提交方看的视图 */
export function submitterView(task) {
  return {
    task_id: task.id,
    state: task.state,
    title: task.input?.title || '',
    text: task.input?.text || '',
    metadata: task.input?.metadata || null,
    submitted_at: task.submittedAt,
    expires_at: task.expiresAt,
    started_at: task.startedAt || null,
    finished_at: task.finishedAt || null,
    callback_url: task.callback?.url || null,
    result: task.result
      ? {
          content: task.result.content || '',
          error: task.result.error || null,
          usage: task.result.usage || null,
          duration_ms: task.result.durationMs || null,
        }
      : null,
    rejected_reason: task.rejectedReason || null,
  };
}

/** 插件端视图：多出执行会话、进度、独占信息，便于面板展示 */
export function executorView(task) {
  return {
    ...submitterView(task),
    // 任务文件只存 apiKeyId：插件端要能看出「这是哪个密钥提交的」，
    // 名称按 id 从密钥注册表解析（撤销的密钥仍保留名称），解析不到时给空串
    api_key_id: task.apiKeyId || null,
    api_key_name: getKeyName(task.apiKeyId),
    progress: task.progress || [],
    executor: task.executor || null,
    attempts: task.attempts || [],
    callback_deliveries: (task.callback?.deliveries || []).slice(-5),
  };
}

/**
 * 新建任务
 * @param {{identityId: string, apiKeyId: string, input: {title: string, text: string, metadata?: object},
 *          callbackUrl?: string|null, expiresInDays?: number|null, idempotencyKey?: string|null}} input
 * @returns {Promise<{task: object, deduped: boolean}>}
 */
export async function createTask({ identityId, apiKeyId, input, callbackUrl, expiresInDays, idempotencyKey }) {
  const settings = loadSettings();

  if (idempotencyKey) {
    const existing = findByIdempotency(apiKeyId, idempotencyKey);
    if (existing) return { task: existing, deduped: true };
  }

  const now = Date.now();
  const ttlDays = Number.isFinite(Number(expiresInDays)) && Number(expiresInDays) > 0
    ? Math.min(settings.pendingTtlDays, Number(expiresInDays))
    : settings.pendingTtlDays;

  const task = {
    id: newId('task'),
    identityId,
    apiKeyId,
    idempotencyKey: idempotencyKey || null,
    state: STATE.PENDING,
    input: {
      title: String(input.title || '').slice(0, MAX_TITLE_LEN),
      text: String(input.text || '').slice(0, MAX_TEXT_LEN),
      metadata: input.metadata && typeof input.metadata === 'object' ? input.metadata : null,
    },
    callback: callbackUrl ? { url: callbackUrl, deliveries: [] } : null,
    submittedAt: now,
    expiresAt: now + ttlDays * DAY_MS,
    startedAt: null,
    finishedAt: null,
    executor: null,
    attempts: [],
    progress: [],
    result: null,
    rejectedReason: null,
  };
  writeJson(taskFile(task.id), task);
  return { task, deduped: false };
}

/** 按身份查询任务列表 */
export function listTasks({ identityId, states = null, since = 0, limit = 100 }) {
  const filterStates = Array.isArray(states) && states.length ? new Set(states) : null;
  return readAllTasks()
    .filter((t) => t.identityId === identityId)
    .filter((t) => (filterStates ? filterStates.has(t.state) : true))
    .filter((t) => (since ? (t.submittedAt || 0) > since : true))
    .sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0))
    .slice(0, Math.max(1, Math.min(500, limit)));
}

/**
 * 插件端收件箱视角的任务列表：**未终态永远优先**，再做截断。
 *
 * 为什么不能直接按提交时间截断：待处理任务可能很老（等人工触发），
 * 一旦终态任务多到把 limit 占满，那条待处理就会被挤出列表、在收件箱里彻底消失。
 * 因此这里先放 pending/running（按提交时间升序，最老的优先保住），
 * 再用终态任务按完成时间倒序补足剩余名额。
 *
 * @returns {{tasks: Array, total: number}} total 为过滤后的总数，用于前端提示"已截断"
 */
export function listExecutorTasks({ identityId, states = null, since = 0, limit = 200 }) {
  const cap = Math.max(1, Math.min(500, limit));
  const filterStates = Array.isArray(states) && states.length ? new Set(states) : null;
  const matched = readAllTasks()
    .filter((t) => t.identityId === identityId)
    .filter((t) => (filterStates ? filterStates.has(t.state) : true))
    .filter((t) => (since ? (t.submittedAt || 0) > since : true));
  const isActive = (t) => t.state === STATE.PENDING || t.state === STATE.RUNNING;
  const active = matched
    .filter(isActive)
    .sort((a, b) => (a.submittedAt || 0) - (b.submittedAt || 0));
  const terminal = matched
    .filter((t) => !isActive(t))
    .sort((a, b) => (b.finishedAt || b.submittedAt || 0) - (a.finishedAt || a.submittedAt || 0));
  return { tasks: [...active, ...terminal].slice(0, cap), total: matched.length };
}

/** 任务文件读改写（加锁），文件不存在返回 null */
async function mutateTask(taskId, mutator) {
  return withTaskLock(taskId, () => {
    const task = readTask(taskId);
    if (!task) return null;
    const next = mutator(task);
    if (!next) return null;
    writeJson(taskFile(next.id), next);
    return next;
  });
}

/**
 * 插件端抢占任务：pending → running（原子）
 * @param {object} [options]
 * @param {boolean} [options.retry] 允许 failed/expired → running（用户主动重试），默认只允许 pending
 * @returns {Promise<{ok: true, task: object} | {ok: false, code: string}>}
 */
export async function beginTask(taskId, identityId, executor = {}, { retry = false } = {}) {
  let failure = null;
  const task = await mutateTask(taskId, (current) => {
    if (current.identityId !== identityId) { failure = 'forbidden'; return null; }
    // 重试只针对失败/过期：pending 走正常抢占，canceled（被拒绝/撤销）属于已终结语义，不复活
    const retrying = retry && (current.state === STATE.FAILED || current.state === STATE.EXPIRED);
    if (current.state !== STATE.PENDING && !retrying) {
      failure = current.state === STATE.EXPIRED ? 'expired' : 'not_pending';
      return null;
    }
    if (!retrying && current.expiresAt && Date.now() > current.expiresAt) {
      current.state = STATE.EXPIRED;
      current.finishedAt = Date.now();
      failure = 'expired';
      return current;
    }
    if (retrying) {
      // 重试等于重跑一轮：清掉上一轮终态与结果，避免提交方在 running 期间读到旧失败结果
      current.finishedAt = null;
      current.result = null;
      current.rejectedReason = null;
      current.progress = [];
    }
    current.state = STATE.RUNNING;
    current.startedAt = Date.now();
    current.executor = {
      agentId: executor.agentId || null,
      sessionId: executor.sessionId || null,
      sessionTitle: executor.sessionTitle || null,
      startedAt: current.startedAt,
    };
    current.attempts = [...(current.attempts || []), {
      at: current.startedAt,
      action: retrying ? 'retry' : 'begin',
      agentId: executor.agentId || null,
      sessionId: executor.sessionId || null,
    }].slice(-MAX_ATTEMPTS);
    return current;
  });
  if (!task) return { ok: false, code: failure || 'not_found' };
  // 过期任务是在事务里被就地转成 expired 的，此时 mutateTask 仍会返回对象；
  // 不判状态就会把「已过期」当抢占成功返回，调用方照常执行一条失效任务（结果写回必然 409）
  if (task.state !== STATE.RUNNING) return { ok: false, code: failure || 'not_pending' };
  return { ok: true, task };
}

/**
 * 插件端写回结果：running → succeeded/failed
 * @param {{success: boolean, content?: string, error?: string|null, usage?: object|null,
 *          executionLog?: any[]|null, durationMs?: number|null}} payload
 */
export async function finishTask(taskId, identityId, payload = {}) {
  let failure = null;
  const task = await mutateTask(taskId, (current) => {
    if (current.identityId !== identityId) { failure = 'forbidden'; return null; }
    if (current.state !== STATE.RUNNING) { failure = 'not_running'; return null; }
    const now = Date.now();
    current.state = payload.success ? STATE.SUCCEEDED : STATE.FAILED;
    current.finishedAt = now;
    current.result = {
      content: typeof payload.content === 'string' ? payload.content : '',
      error: payload.success ? null : (payload.error || 'unknown_error'),
      usage: payload.usage && typeof payload.usage === 'object' ? payload.usage : null,
      executionLog: Array.isArray(payload.executionLog) ? payload.executionLog.slice(-200) : null,
      durationMs: Number.isFinite(payload.durationMs) ? payload.durationMs : (now - (current.startedAt || now)),
    };
    current.attempts = [...(current.attempts || []), { at: now, action: 'finish', success: !!payload.success }].slice(-MAX_ATTEMPTS);
    return current;
  });
  if (!task) return { ok: false, code: failure || 'not_found' };
  if (task.callback?.url) deliverCallback(task, (delivery) => recordCallbackDelivery(task.id, delivery));
  return { ok: true, task };
}

/**
 * 用户拒绝任务：pending → canceled（可带原因）
 */
export async function rejectTask(taskId, identityId, reason = '') {
  let failure = null;
  const task = await mutateTask(taskId, (current) => {
    if (current.identityId !== identityId) { failure = 'forbidden'; return null; }
    if (current.state !== STATE.PENDING) { failure = 'not_pending'; return null; }
    current.state = STATE.CANCELED;
    current.finishedAt = Date.now();
    current.rejectedReason = String(reason || '').slice(0, 200) || null;
    current.result = { content: '', error: 'rejected_by_owner', usage: null, durationMs: 0 };
    current.attempts = [...(current.attempts || []), { at: Date.now(), action: 'reject' }].slice(-MAX_ATTEMPTS);
    return current;
  });
  if (!task) return { ok: false, code: failure || 'not_found' };
  if (task.callback?.url) deliverCallback(task, (delivery) => recordCallbackDelivery(task.id, delivery));
  return { ok: true, task };
}

/**
 * 提交方撤销任务：仅 pending 可撤销
 */
export async function cancelTask(taskId, apiKeyId) {
  let failure = null;
  const task = await mutateTask(taskId, (current) => {
    if (current.apiKeyId !== apiKeyId) { failure = 'forbidden'; return null; }
    if (current.state !== STATE.PENDING) { failure = 'not_pending'; return null; }
    current.state = STATE.CANCELED;
    current.finishedAt = Date.now();
    current.rejectedReason = 'canceled_by_submitter';
    current.result = { content: '', error: 'canceled_by_submitter', usage: null, durationMs: 0 };
    return current;
  });
  if (!task) return { ok: false, code: failure || 'not_found' };
  if (task.callback?.url) deliverCallback(task, (delivery) => recordCallbackDelivery(task.id, delivery));
  return { ok: true, task };
}

/** 执行进度（插件端推送，面板展示用；不进结果） */
export async function appendProgress(taskId, identityId, text) {
  const message = String(text || '').slice(0, 200);
  if (!message) return null;
  return mutateTask(taskId, (current) => {
    if (current.identityId !== identityId || current.state !== STATE.RUNNING) return null;
    current.progress = [...(current.progress || []), { at: Date.now(), text: message }].slice(-MAX_PROGRESS);
    return current;
  });
}

/** 回调投递结果回写（deliveries 追加） */
export async function recordCallbackDelivery(taskId, delivery) {
  return mutateTask(taskId, (current) => {
    current.callback = current.callback || { url: '', deliveries: [] };
    current.callback.deliveries = [...(current.callback.deliveries || []), delivery].slice(-20);
    return current;
  });
}

/** 残留临时文件超过这个时长才允许清理（避免删掉正在写入的那一份） */
const STALE_TMP_MS = 60 * 60 * 1000;
/** 任务文件坏掉超过这个时长才允许清理（给手工修复/同步工具留出窗口） */
const CORRUPT_GRACE_MS = 5 * 60 * 1000;

/**
 * 清理任务目录里的「永久垃圾」：不可解析的任务文件与写失败残留的 .tmp。
 * 坏文件不会出现在任何列表里，却会在每次轮询反序列化时刷一条错误日志、永远不被回收；
 * 长期运行的进程必须自己把它们扫掉，否则日志与磁盘只会单向增长。
 * @returns {number} 清理条数
 */
function cleanupOrphanTaskFiles() {
  let entries = [];
  try {
    entries = readdirSync(TASKS_DIR);
  } catch {
    return 0;
  }
  const now = Date.now();
  let removed = 0;
  for (const name of entries) {
    const file = join(TASKS_DIR, name);
    const isTmp = name.endsWith('.tmp');
    if (!isTmp && !name.endsWith('.json')) continue;
    try {
      const age = now - statSync(file).mtimeMs;
      if (age < (isTmp ? STALE_TMP_MS : CORRUPT_GRACE_MS)) continue;
      if (!isTmp && readJson(file, null)?.id) continue;
      unlinkSync(file);
      removed += 1;
    } catch { /* 单个文件失败不影响其它清理 */ }
  }
  return removed;
}

/**
 * 过期与回收：pending 超期转 expired、running 超期转 failed（中断兜底）、终态超保留期删文件（均触发回调）
 * @returns {Promise<{expired: number, interrupted: number, removed: number}>}
 */
export async function sweepTasks() {
  const settings = loadSettings();
  const now = Date.now();
  const keepMs = settings.keepDays * DAY_MS;
  let expired = 0;
  let interrupted = 0;
  // 先清不可解析的文件与残留临时文件，再把正常任务按策略流转/回收
  let removed = cleanupOrphanTaskFiles();

  for (const task of readAllTasks()) {
    if (task.state === STATE.PENDING && task.expiresAt && now > task.expiresAt) {
      const next = await mutateTask(task.id, (current) => {
        if (current.state !== STATE.PENDING) return null;
        current.state = STATE.EXPIRED;
        current.finishedAt = now;
        current.result = { content: '', error: 'task_expired', usage: null, durationMs: 0 };
        return current;
      });
      if (next?.state === STATE.EXPIRED) {
        expired++;
        if (next.callback?.url) deliverCallback(next, (delivery) => recordCallbackDelivery(next.id, delivery));
      }
      continue;
    }
    // 兜底回收中断的执行：插件端正常会自己写回失败（见 healOrphanRuns），
    // 但用户长期不开浏览器时没人回收，任务会永远停在 running（既不能重试也不被清理）
    if (task.state === STATE.RUNNING) {
      const started = task.startedAt || task.submittedAt || 0;
      if (started && now - started > keepMs) {
        const next = await mutateTask(task.id, (current) => {
          if (current.state !== STATE.RUNNING) return null;
          current.state = STATE.FAILED;
          current.finishedAt = now;
          current.result = { content: '', error: 'task_interrupted', usage: null, durationMs: now - started };
          current.attempts = [...(current.attempts || []), { at: now, action: 'sweep_interrupted' }].slice(-MAX_ATTEMPTS);
          return current;
        });
        if (next?.state === STATE.FAILED) {
          interrupted++;
          if (next.callback?.url) deliverCallback(next, (delivery) => recordCallbackDelivery(next.id, delivery));
        }
      }
      continue;
    }
    if (TERMINAL_STATES.includes(task.state)) {
      const finished = task.finishedAt || task.submittedAt || 0;
      if (finished && now - finished > keepMs) {
        if (removeTaskFile(task.id)) removed++;
      }
    }
  }
  if (expired || interrupted || removed) {
    console.log(`[OpenAPI] sweep: ${expired} expired, ${interrupted} interrupted, ${removed} removed`);
  }
  return { expired, interrupted, removed };
}

let sweepTimer = null;

/** 启动周期清理（进程内单例，30 分钟一次；unref 不阻塞进程退出） */
export function startTaskSweeper() {
  if (sweepTimer) return;
  sweepTasks().catch(() => {});
  sweepTimer = setInterval(() => {
    sweepTasks().catch((err) => console.error('[OpenAPI] sweep failed:', err.message));
  }, 30 * 60 * 1000);
  sweepTimer.unref?.();
}
