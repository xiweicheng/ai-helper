// background/external-tasks.js - 外部任务（第三方任务）后台
//
// 职责：
//  1) 轮询已配对代理端的 /api/ext/external-tasks，把「待处理/执行中」任务缓存给面板；
//  2) 用户手动触发后：抢占任务（begin）→ 建会话 → 跑一轮对话 → 结果写回（finish）；
//  3) 拒绝任务（reject）、开放 API 密钥管理；
//  4) 新任务到达时的桌面提醒。
//
// 执行必须放在后台而不是面板：用户点完执行可能立刻关掉侧边栏，结果仍要写回代理端。

import { getStoredConfig } from './config.js';
import { getTools } from './tool-executor.js';
import { reactLoop, callApiNonStream, activeReactLoops } from './react-loop.js';
import { sendStreamMessage } from './stream-controller.js';
import { recordTokenUsage } from './token-recorder.js';
import { getPairedAgents, getActiveAgent } from './local-agent-client.js';
import { createExternalTaskSession, appendMessageToSession } from '../storage/session-store.js';
import { getSession, deleteSession } from '../storage/db.js';
import { getEffectiveWorkdir } from '../shared/workdir-scope.js';
import { getInstallIdentityId } from '../shared/install-identity.js';
import { notifyTaskFeedback } from './notifier.js';
import logger from '../shared/logger.js';
import { t, registerTranslations, getLanguage } from '../shared/i18n.js';

registerTranslations('zh', {
  extTask: {
    alreadyRunning: '该任务正在执行中',
    taskMissing: '任务不存在或已被处理',
    agentMissing: '未找到对应的代理端，请重新配对',
    sessionMissing: '目标会话不存在',
    sessionBusy: '当前会话正在生成回答，请稍后再试或改用新建会话',
    beginFailed: '任务抢占失败，可能已被其他设备执行',
    finishFailed: '结果写回失败',
    requestFailed: '代理端请求失败：{error}',
    notifyTitle: '收到新的外部任务',
    notifyMsg: '「{title}」等 {count} 个任务等待处理',
    userMsgPrefix: '外部任务',
    metaTaskId: '任务号',
    metaTitle: '标题',
    metaSubmittedAt: '提交时间',
    metaSource: '来源',
    runningHint: '正在执行外部任务',
    systemPrompt: '你是用户的 AI 助手，正在执行一条由第三方通过开放 API 提交的外部任务。请直接、准确地完成任务并返回结果，不要询问提交方。',
    workdirLine: '\n\n当前工作目录: {workdir}\n（相对路径均基于该目录。）',
    emptyResult: '（本次执行没有返回文本结果）',
  },
});
registerTranslations('en', {
  extTask: {
    alreadyRunning: 'This task is already running',
    taskMissing: 'Task not found or already handled',
    agentMissing: 'Matching agent not found, please pair again',
    sessionMissing: 'Target session not found',
    sessionBusy: 'The current session is still generating a reply; try again later or run in a new session',
    beginFailed: 'Failed to claim the task; it may have been executed by another device',
    finishFailed: 'Failed to write back the result',
    requestFailed: 'Agent request failed: {error}',
    notifyTitle: 'New external task',
    notifyMsg: '"{title}" and {count} task(s) are waiting',
    userMsgPrefix: 'External task',
    metaTaskId: 'Task id',
    metaTitle: 'Title',
    metaSubmittedAt: 'Submitted at',
    metaSource: 'Source',
    runningHint: 'Running external task',
    systemPrompt: 'You are the user\'s AI assistant, executing an external task submitted by a third party through the Open API. Complete it directly and accurately; do not ask the submitter questions.',
    workdirLine: '\n\nCurrent working directory: {workdir}\n(Resolve relative paths against it.)',
    emptyResult: '(This run produced no textual result)',
  },
});

const ALARM_NAME = 'externalTasksPoll';
const CACHE_KEY = 'externalTasksCache';
const SYNC_MIN_INTERVAL_MS = 15000;
const REQUEST_TIMEOUT_MS = 20000;

/** 本地执行中的任务：taskId → {agentId, sessionId, callId, startedAt} */
const RUNNING = new Map();
let lastSyncAt = 0;
let syncing = null;
let alarmListenerBound = false;
// 已提醒过的待处理任务 id：首次同步只建基线、不提醒，避免 SW 重启后重复弹窗
let knownPendingIds = null;

/** 带认证访问某个已配对代理端（外部任务专用，不依赖「当前活跃代理」） */
async function agentFetch(agent, path, { method = 'GET', body = null, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = {
      'Authorization': `Bearer ${agent.token}`,
      'Accept-Language': getLanguage(),
      'X-AIH-Identity': await getInstallIdentityId(),
    };
    if (body) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${agent.url}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (data && typeof data === 'object') data.httpStatus = res.status;
    return data;
  } catch (err) {
    const error = err?.name === 'AbortError' ? `timeout(${timeoutMs}ms)` : (err?.message || String(err));
    logger.debug('[ExternalTask] agent request failed:', path, error);
    return { success: false, error: t('extTask.requestFailed', { error }) };
  } finally {
    clearTimeout(timer);
  }
}

/** 读取缓存（面板首次渲染用，不触发网络） */
export async function getCachedExternalTasks() {
  try {
    const cache = (await chrome.storage.local.get(CACHE_KEY))?.[CACHE_KEY];
    if (cache && typeof cache === 'object') return cache;
  } catch { /* 读取失败按空缓存处理 */ }
  return { updatedAt: 0, tasks: [], agents: [] };
}

/** 新任务到达提醒（首次同步只建基线） */
async function maybeNotifyNewTasks(tasks) {
  const pending = tasks.filter((task) => task.state === 'pending');
  const currentIds = new Set(pending.map((task) => task.task_id));
  if (knownPendingIds === null) {
    knownPendingIds = currentIds;
    return;
  }
  const fresh = pending.filter((task) => !knownPendingIds.has(task.task_id));
  knownPendingIds = currentIds;
  if (!fresh.length) return;
  try {
    const enabled = (await chrome.storage.local.get('externalTaskNotifyEnabled'))?.externalTaskNotifyEnabled !== false;
    if (!enabled) return;
    chrome.notifications.create(`extTask|new|${fresh[0].task_id}`, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title: t('extTask.notifyTitle'),
      message: t('extTask.notifyMsg', { title: fresh[0].title || fresh[0].task_id, count: fresh.length }),
      silent: false,
    });
  } catch (err) {
    logger.debug('[ExternalTask] notify failed:', err?.message || err);
  }
}

/**
 * 同步所有已配对代理端的外部任务到缓存
 * @param {{force?: boolean}} [options]
 */
export async function syncExternalTasks({ force = false } = {}) {
  if (!force && Date.now() - lastSyncAt < SYNC_MIN_INTERVAL_MS) return getCachedExternalTasks();
  if (syncing) return syncing;

  syncing = (async () => {
    const agents = (await getPairedAgents()).filter((agent) => !agent.disabled);
    const tasks = [];
    // 各代理端的过滤后总数：用来判断列表是否被 limit 截断（未终态任务不会被截掉）
    let total = 0;
    for (const agent of agents) {
      // 显式带上全部状态：代理端默认只回 pending+running，
      // 不指定的话「已完成」里永远是空的（跑完的任务会直接从列表消失）
      const res = await agentFetch(agent, '/api/ext/external-tasks?limit=200&state=pending,running,succeeded,failed,canceled,expired');
      if (!res?.success) {
        // 老版本代理端没有该路由：静默跳过，不影响其他代理
        if (res?.httpStatus === 404) continue;
        continue;
      }
      total += Number(res.total) || (res.tasks || []).length;
      for (const task of res.tasks || []) {
        tasks.push({ ...task, agentId: agent.id, agentName: agent.name || agent.url });
      }
    }
    const cache = {
      updatedAt: Date.now(),
      tasks,
      total,
      agents: agents.map((agent) => ({ id: agent.id, name: agent.name || agent.url })),
    };
    lastSyncAt = cache.updatedAt;
    try {
      await chrome.storage.local.set({ [CACHE_KEY]: cache });
    } catch { /* 存储失败不影响本次返回 */ }
    await maybeNotifyNewTasks(tasks);
    return cache;
  })();

  try {
    return await syncing;
  } finally {
    syncing = null;
  }
}

/** 从缓存里找任务 */
async function findCachedTask(agentId, taskId) {
  const cache = await getCachedExternalTasks();
  return (cache.tasks || []).find((task) => task.task_id === taskId && (!agentId || task.agentId === agentId)) || null;
}

async function findAgent(agentId) {
  const agents = (await getPairedAgents()).filter((agent) => !agent.disabled);
  if (agentId) return agents.find((agent) => agent.id === agentId) || null;
  const active = await getActiveAgent();
  // activeAgentId 可能与「助手 Agent 配置」的同名旧键冲突而被迁移清空，
  // 此时回落到第一个可用代理，避免密钥管理因为一个空键直接不可用
  if (active && !active.disabled) return active;
  return agents[0] || null;
}

/** 构造本轮执行的消息体 */
async function buildMessages(task, sessionId) {
  let workdir = '';
  try {
    workdir = (await getEffectiveWorkdir(sessionId)) || '';
  } catch { /* 目录解析失败不阻塞执行 */ }
  const system = t('extTask.systemPrompt')
    + `\n\nCurrent time: ${new Date().toLocaleString()}`
    + (workdir ? t('extTask.workdirLine', { workdir }) : '');
  // 会话里要能一眼看出「这是哪个任务、问的是什么」：
  // 标题 + 任务号 + 提交方/时间 + 正文，全部落在这一条用户消息里
  const meta = [
    `${t('extTask.metaTaskId')}: #${task.task_id}`,
    task.title ? `${t('extTask.metaTitle')}: ${task.title}` : '',
    task.submitted_at ? `${t('extTask.metaSubmittedAt')}: ${new Date(task.submitted_at).toLocaleString()}` : '',
    task.metadata && Object.keys(task.metadata).length
      ? `${t('extTask.metaSource')}: ${Object.entries(task.metadata)
        .map(([k, v]) => `${k}=${v && typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
        .join(', ')}`
      : '',
  ].filter(Boolean).join('\n');
  const userContent = `【${t('extTask.userMsgPrefix')}】\n${meta}\n\n${task.text || ''}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: userContent },
  ];
}

/** 真正跑一轮对话并把结果写回代理端（后台独立执行，不关心面板是否还在） */
async function runTask({ agent, task, sessionId, model, useTools, providerProfileId, messages }) {
  const taskId = task.task_id;
  const callId = `et_${taskId}_${Date.now().toString(36)}`;
  const startedAt = Date.now();
  let ok = false;
  let content = '';
  let error = null;
  let usage = null;

  RUNNING.set(taskId, { agentId: agent.id, sessionId, callId, startedAt });

  try {
    const config = await getStoredConfig();
    const useModel = model || config.modelName;
    const apiParams = { temperature: config.temperature ?? 0.2, top_p: config.topP ?? 1.0 };
    // 执行时可按任务临时指定厂商：请求级生效，不改当前激活配置（与「临时模型」同一机制）
    if (providerProfileId && useModel) apiParams.providerProfileId = providerProfileId;
    // 用户问题已由 executeExternalTask 先行落库（保证面板切到会话时就能看到提问）
    const msgs = messages || await buildMessages(task, sessionId);

    const tools = useTools ? await getTools(null, null, null) : [];
    const reattachOptions = { reattachable: true };
    let result;
    if (tools.length > 0) {
      const r = await reactLoop(msgs, useModel, tools, null, apiParams, sessionId, null, null, { value: 0 }, [], callId, null, reattachOptions);
      result = { content: r.content !== undefined ? r.content : r, executionLog: r.executionLog || [], usage: r.usage || null };
    } else {
      const r = await callApiNonStream(msgs, useModel, apiParams, sessionId, {}, callId, reattachOptions);
      result = { content: r.content !== undefined ? r.content : r, executionLog: r.executionLog || [], usage: r.usage || null };
    }

    content = typeof result.content === 'string' ? result.content : JSON.stringify(result.content ?? '');
    if (!content) content = t('extTask.emptyResult');
    usage = result.usage || null;

    await appendMessageToSession(sessionId, {
      role: 'assistant',
      content,
      executionLog: result.executionLog || [],
      timestamp: new Date().toISOString(),
      callId,
    });
    sendStreamMessage(sessionId, {
      type: 'API_COMPLETE',
      sessionId,
      callId,
      content,
      executionLog: (result.executionLog || []).slice(-1000),
    });
    if (usage) {
      recordTokenUsage({ sessionId, model: useModel || '', usage, callType: 'external_task' }).catch(() => {});
    }
    ok = true;
  } catch (err) {
    error = err?.message || String(err);
    logger.warn('[ExternalTask] run failed:', taskId, error);
    try {
      await appendMessageToSession(sessionId, {
        role: 'assistant',
        content: `⚠️ ${error}`,
        timestamp: new Date().toISOString(),
        callId,
      });
      sendStreamMessage(sessionId, { type: 'API_ERROR', sessionId, callId, error, executionLog: [] });
    } catch { /* 写失败说明不影响写回 */ }
  } finally {
    const finish = await agentFetch(agent, `/api/ext/external-tasks/${taskId}/finish`, {
      method: 'POST',
      body: {
        success: ok,
        content: ok ? content : '',
        error: ok ? null : error,
        usage,
        durationMs: Date.now() - startedAt,
      },
    });
    if (!finish?.success) {
      logger.warn('[ExternalTask] finish write-back failed:', taskId, finish?.error);
    }
    RUNNING.delete(taskId);
    chrome.runtime.sendMessage({ type: 'EXTERNAL_TASK_RUN_STATE', taskId, agentId: agent.id, running: false }).catch(() => {});
    chrome.runtime.sendMessage({ type: 'EXTERNAL_TASKS_CHANGED' }).catch(() => {});
    notifyTaskFeedback({
      success: ok,
      sessionId,
      name: task.title || taskId,
      error: ok ? '' : (error || ''),
      // 外部任务由后台执行，与定时任务同样不做可见性抑制
      source: 'scheduled',
    }).catch(() => {});
    syncExternalTasks({ force: true }).catch(() => {});
  }
}

/**
 * 用户手动触发执行
 * @param {{taskId: string, agentId?: string, mode?: 'new'|'current', sessionId?: string,
 *          model?: string, useTools?: boolean}} options
 */
export async function executeExternalTask({ taskId, agentId, mode = 'new', sessionId, model, providerProfileId, useTools = false }) {
  if (RUNNING.has(taskId)) return { success: false, error: t('extTask.alreadyRunning') };
  const task = await findCachedTask(agentId, taskId);
  if (!task) return { success: false, error: t('extTask.taskMissing') };
  const agent = await findAgent(task.agentId || agentId);
  if (!agent) return { success: false, error: t('extTask.agentMissing') };

  let targetSessionId = sessionId;
  let createdSession = null;
  if (mode === 'current') {
    const session = targetSessionId ? await getSession(targetSessionId) : null;
    if (!session) return { success: false, error: t('extTask.sessionMissing') };
    if (activeReactLoops.has(targetSessionId)) return { success: false, error: t('extTask.sessionBusy') };
  } else {
    createdSession = await createExternalTaskSession({ id: taskId, title: task.title, model, useTools });
    targetSessionId = createdSession.id;
  }

  // 抢占（pending → running）：失败说明任务已被别的设备执行/已过期，
  // 此时把刚建的空会话删掉，避免留下孤儿会话
  const begin = await agentFetch(agent, `/api/ext/external-tasks/${taskId}/begin`, {
    method: 'POST',
    body: {
      executor: {
        agentId: agent.id,
        sessionId: targetSessionId,
        sessionTitle: task.title || taskId,
      },
    },
  });
  if (!begin?.success) {
    if (createdSession) {
      try { await deleteSession(createdSession.id); } catch { /* 忽略 */ }
    }
    return { success: false, error: begin?.error || t('extTask.beginFailed') };
  }

  chrome.runtime.sendMessage({ type: 'EXTERNAL_TASK_RUN_STATE', taskId, agentId: agent.id, running: true }).catch(() => {});

  // 先把「任务提问」写进会话再返回：面板紧接着会切到这个新会话，
  // 若落库晚于切换，就会出现「只有结果、没有提问」的会话（上下文串不起来）
  let preparedMessages = null;
  try {
    preparedMessages = await buildMessages(task, targetSessionId);
    await appendMessageToSession(targetSessionId, {
      role: 'user',
      content: preparedMessages[1].content,
      timestamp: new Date().toISOString(),
    });
    // phase=started：已打开的会话据此重载内容并重新挂上流式镜像（当前会话模式下必需）
    chrome.runtime.sendMessage({
      type: 'EXTERNAL_TASK_SESSION_UPDATED',
      sessionId: targetSessionId,
      taskId,
      phase: 'started',
    }).catch(() => {});
  } catch (err) {
    logger.warn('[ExternalTask] append task question failed:', err?.message || err);
  }

  // 后台独立跑：面板关掉也不影响执行与写回
  runTask({
    agent,
    task,
    sessionId: targetSessionId,
    model,
    providerProfileId,
    useTools,
    messages: preparedMessages,
  }).catch((err) => {
    logger.error('[ExternalTask] unexpected run error:', err);
  });
  return { success: true, sessionId: targetSessionId };
}

/** 拒绝任务（可选原因，会回传给提交方） */
export async function rejectExternalTask({ taskId, agentId, reason }) {
  const agent = await findAgent(agentId);
  if (!agent) return { success: false, error: t('extTask.agentMissing') };
  const res = await agentFetch(agent, `/api/ext/external-tasks/${taskId}/reject`, {
    method: 'POST',
    body: { reason: reason || '' },
  });
  if (res?.success) {
    chrome.runtime.sendMessage({ type: 'EXTERNAL_TASKS_CHANGED' }).catch(() => {});
    syncExternalTasks({ force: true }).catch(() => {});
  }
  return res;
}

/** 开放 API 密钥：list / create / revoke（作用于当前活跃代理） */
export async function manageOpenApiKeys({ action, name, expiresInDays, keyId }) {
  const agent = await findAgent(null);
  if (!agent) return { success: false, error: t('extTask.agentMissing') };
  if (action === 'identity') {
    return agentFetch(agent, '/api/ext/identity');
  }
  if (action === 'create') {
    return agentFetch(agent, '/api/ext/openapi/keys', {
      method: 'POST',
      body: { name: name || '', expiresInDays: expiresInDays || null },
    });
  }
  if (action === 'revoke') {
    return agentFetch(agent, `/api/ext/openapi/keys/${encodeURIComponent(keyId)}`, { method: 'DELETE' });
  }
  return agentFetch(agent, '/api/ext/openapi/keys');
}

/**
 * 消息入口（由 background/index.js 路由）
 * @returns {boolean} 是否异步 sendResponse
 */
export function handleExternalTaskCommand(message, sendResponse) {
  const { type } = message;

  if (type === 'EXTERNAL_TASKS_SYNC') {
    (async () => {
      try {
        const cache = await syncExternalTasks({ force: message.force === true });
        sendResponse({ success: true, ...cache });
      } catch (err) {
        sendResponse({ success: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (type === 'EXTERNAL_TASK_EXECUTE') {
    (async () => {
      try {
        sendResponse(await executeExternalTask({
          taskId: message.taskId,
          agentId: message.agentId,
          mode: message.mode,
          sessionId: message.sessionId,
          model: message.model,
          providerProfileId: message.providerProfileId,
          useTools: message.useTools === true,
        }));
      } catch (err) {
        sendResponse({ success: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (type === 'EXTERNAL_TASK_REJECT') {
    (async () => {
      try {
        sendResponse(await rejectExternalTask({
          taskId: message.taskId,
          agentId: message.agentId,
          reason: message.reason,
        }));
      } catch (err) {
        sendResponse({ success: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (type === 'EXTERNAL_TASK_KEYS') {
    (async () => {
      try {
        sendResponse(await manageOpenApiKeys({
          action: message.action,
          name: message.name,
          expiresInDays: message.expiresInDays,
          keyId: message.keyId,
        }));
      } catch (err) {
        sendResponse({ success: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  return false;
}

/** SW 启动时挂上闹钟与监听（幂等） */
export function initExternalTasks() {
  try {
    // 30 秒一拍：Chrome 120+ 的 alarms 下限就是 0.5 分钟，更小的值会被浏览器夹回；
    // 老版本 Chrome 仍会夹到 1 分钟，属于可接受的降级。重复 create 同名闹钟即覆盖周期。
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: 0.5 });
  } catch (err) {
    logger.debug('[ExternalTask] create alarm failed:', err?.message || err);
  }
  if (!alarmListenerBound) {
    alarmListenerBound = true;
    chrome.alarms.onAlarm.addListener((alarm) => {
      if (alarm.name !== ALARM_NAME) return;
      syncExternalTasks().catch(() => {});
    });
  }
  syncExternalTasks({ force: true }).catch(() => {});
}
