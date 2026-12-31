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
import { SIDE_RAIL_STORAGE_KEY, normalizeSideRailEntries } from '../shared/side-rail-entries.js';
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
    systemPrompt: '你是用户的 AI 助手，正在执行一条由第三方系统或命令行提交的外部任务。请直接、准确地完成任务并返回结果，不要询问提交方。',
    workdirLine: '\n\n当前工作目录: {workdir}\n（相对路径均基于该目录。）',
    emptyResult: '（本次执行没有返回文本结果）',
    progressStarted: '开始执行（模型：{model}，工具{tools}）',
    progressToolsOn: '已启用',
    progressToolsOff: '已关闭',
    extraPromptBlock: '\n\n用户附加指令（请优先遵循）：\n{instruction}',
    noToolsLine: '\n\n本次执行未启用任何工具：你无法读写文件、执行命令或访问网络。请直接用文字完成任务，不要输出任何工具调用语法（例如 invoke / parameter 之类的标记）。',
    toolCallBlocked: '（模型尝试调用工具，但本次执行未启用工具，因此没有产出文本结果。如需读写文件或执行命令，请重试并勾选「允许使用工具」。）',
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
    systemPrompt: 'You are the user\'s AI assistant, executing an external task submitted by an external system or CLI. Complete it directly and accurately; do not ask the submitter questions.',
    workdirLine: '\n\nCurrent working directory: {workdir}\n(Resolve relative paths against it.)',
    emptyResult: '(This run produced no textual result)',
    progressStarted: 'Started (model: {model}, tools {tools})',
    progressToolsOn: 'enabled',
    progressToolsOff: 'disabled',
    extraPromptBlock: '\n\nThe user\'s additional instructions (follow them while completing the task):\n{instruction}',
    noToolsLine: '\n\nNo tools are enabled for this run: you cannot read or write files, run commands, or access the network. Answer directly in text and do not emit any tool-call markup (such as invoke / parameter tags).',
    toolCallBlocked: '(The model tried to call a tool, but tools are disabled for this run, so no textual result was produced. If file or command access is needed, retry with "Allow tools" enabled.)',
  },
});

const ALARM_NAME = 'externalTasksPoll';
const CACHE_KEY = 'externalTasksCache';
const SYNC_MIN_INTERVAL_MS = 15000;
const REQUEST_TIMEOUT_MS = 20000;
// 进度上报的最小间隔：reactLoop 的日志增量很密，节流后只保留有意义的步骤
const PROGRESS_MIN_INTERVAL_MS = 2000;

/** 本地执行中的任务：taskId → {agentId, sessionId, callId, startedAt} */
const RUNNING = new Map();
// 孤儿执行判定宽限期：避开「begin 成功」到「runTask 登记 RUNNING」之间的那一小段窗口
const ORPHAN_RUNNING_GRACE_MS = 60 * 1000;
/** 正在回收的孤儿任务：避免相邻两次同步重复写回 */
const healingOrphans = new Set();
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
 * 是否需要轮询外部任务：入口被关掉、或没有任何可用的已配对代理时不做任何网络请求。
 * 入口开关是用户的显式意图——关掉后连"新任务提醒"也不该继续轰炸。
 * @returns {Promise<boolean>}
 */
async function shouldPollExternalTasks() {
  try {
    const stored = (await chrome.storage.local.get(SIDE_RAIL_STORAGE_KEY))?.[SIDE_RAIL_STORAGE_KEY];
    if (normalizeSideRailEntries(stored).external === false) return false;
  } catch { /* 读取失败按开启处理 */ }
  const agents = await getPairedAgents().catch(() => []);
  return agents.some((agent) => !agent.disabled);
}

/**
 * 回收「孤儿执行」：代理端仍是 running，但本机（同一安装身份）已经没有任何执行在跑。
 * 典型成因：浏览器/SW 被杀、写回结果时断网。不回收就会永久停在 running ——
 * 既不能再触发执行（begin 会判 not_pending），也不会被过期/保留策略清理。
 * 判定只认本进程的 RUNNING 表：SW 重启后表为空，此时 running 必然已经没有执行者。
 * @param {Array} tasks 本次同步到的任务（会被就地改写为失败态）
 * @param {Map<string, object>} agentById
 */
async function healOrphanRuns(tasks, agentById) {
  const now = Date.now();
  for (const task of tasks) {
    if (task.state !== 'running' || RUNNING.has(task.task_id)) continue;
    if (!task.started_at || now - task.started_at < ORPHAN_RUNNING_GRACE_MS) continue;
    const agent = agentById.get(task.agentId);
    if (!agent || healingOrphans.has(task.task_id)) continue;
    healingOrphans.add(task.task_id);
    try {
      const res = await agentFetch(agent, `/api/ext/external-tasks/${task.task_id}/finish`, {
        method: 'POST',
        body: {
          success: false,
          content: '',
          error: 'task_interrupted',
          durationMs: now - (task.started_at || now),
        },
      });
      if (res?.success) {
        task.state = 'failed';
        task.finished_at = now;
        task.result = { content: '', error: 'task_interrupted', usage: null, duration_ms: now - (task.started_at || now) };
        logger.warn('[ExternalTask] orphan run recovered:', task.task_id);
      } else {
        logger.debug('[ExternalTask] orphan run recovery failed:', task.task_id, res?.error);
      }
    } finally {
      healingOrphans.delete(task.task_id);
    }
  }
}

/**
 * 同步所有已配对代理端的外部任务到缓存
 * @param {{force?: boolean}} [options]
 */
export async function syncExternalTasks({ force = false } = {}) {
  if (!force && Date.now() - lastSyncAt < SYNC_MIN_INTERVAL_MS) return getCachedExternalTasks();
  if (syncing) return syncing;
  // 入口关闭 / 没有可用代理：不发请求，直接回上次缓存（面板仍能看到历史任务）
  if (!(await shouldPollExternalTasks())) return getCachedExternalTasks();

  syncing = (async () => {
    const agents = (await getPairedAgents()).filter((agent) => !agent.disabled);
    const tasks = [];
    const agentById = new Map(agents.map((agent) => [agent.id, agent]));
    // 某个代理本轮拉取失败时沿用它上一轮的缓存，避免任务在面板上整块消失（网络抖动而已）
    const prevCache = await getCachedExternalTasks();
    const prevByAgent = new Map();
    for (const prev of prevCache.tasks || []) {
      if (!prev?.agentId) continue;
      if (!prevByAgent.has(prev.agentId)) prevByAgent.set(prev.agentId, []);
      prevByAgent.get(prev.agentId).push(prev);
    }
    // 各代理端的过滤后总数：用来判断列表是否被 limit 截断（未终态任务不会被截掉）
    let total = 0;
    for (const agent of agents) {
      // 显式带上全部状态：代理端默认只回 pending+running，
      // 不指定的话「已完成」里永远是空的（跑完的任务会直接从列表消失）
      const res = await agentFetch(agent, '/api/ext/external-tasks?limit=200&state=pending,running,succeeded,failed,canceled,expired');
      if (!res?.success) {
        // 老版本代理端没有该路由：保持静默跳过，不影响其他代理
        if (res?.httpStatus !== 404) {
          const kept = prevByAgent.get(agent.id) || [];
          tasks.push(...kept);
          total += kept.length;
          logger.debug('[ExternalTask] keep cached tasks for unreachable agent:', agent.id, kept.length);
        }
        continue;
      }
      total += Number(res.total) || (res.tasks || []).length;
      for (const task of res.tasks || []) {
        tasks.push({ ...task, agentId: agent.id, agentName: agent.name || agent.url });
      }
    }
    await healOrphanRuns(tasks, agentById);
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

/**
 * 生成进度上报器：把执行过程中的关键步骤写到代理端任务里（收件箱「执行进度」用）。
 * 纯展示用途：节流 + 去重 + 失败静默，绝不阻塞或影响执行结果。
 * @param {object} agent
 * @param {string} taskId
 * @returns {(text: string, opts?: {force?: boolean}) => Promise<void>}
 */
function makeProgressReporter(agent, taskId) {
  let lastAt = 0;
  let lastText = '';
  return async (text, { force = false } = {}) => {
    const message = String(text || '').trim();
    if (!message || message === lastText) return;
    const now = Date.now();
    if (!force && now - lastAt < PROGRESS_MIN_INTERVAL_MS) return;
    lastAt = now;
    lastText = message;
    await agentFetch(agent, `/api/ext/external-tasks/${taskId}/progress`, {
      method: 'POST',
      body: { text: message },
    }).catch(() => {});
  };
}

/** 从执行日志里挑一条最有信息量的步骤文案（跳过仍在 processing 的节点） */
function describeLogStep(log) {
  const entries = Array.isArray(log) ? log : [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (!entry || !entry.nodeName) continue;
    if (entry.status === 'processing') continue;
    return entry.nodeName;
  }
  return '';
}

/**
 * 去掉模型原样输出的「工具调用标记」。
 * 未启用工具时模型仍可能按训练习惯吐出 DSML / XML 伪调用（<|DSML| … / <invoke name="…">），
 * 这些步骤根本没执行过，直接当结果返回给提交方就是垃圾内容。
 * @param {string} text
 * @returns {string}
 */
function stripToolCallMarkup(text) {
  if (!text) return '';
  let out = String(text);
  // DeepSeek DSML 特殊标记：管道符在渲染层可能显示为全角 ｜
  out = out.replace(/<[|｜]{1,2}\s*DSML\s*[|｜]{1,2}[\s\S]*$/i, '');
  // 通用 XML 伪工具调用块（模型自创或跨协议串味）
  out = out
    .replace(/<function_calls>[\s\S]*?<\/function_calls>/gi, '')
    .replace(/<tool_calls?>[\s\S]*?<\/tool_calls?>/gi, '')
    .replace(/<invoke\b[^>]*>[\s\S]*?<\/invoke>/gi, '');
  return out.replace(/[ \t]+\n/g, '\n').trim();
}

/** 构造本轮执行的消息体 */
async function buildMessages(task, sessionId, useTools = false, extraPrompt = '') {
  let workdir = '';
  try {
    workdir = (await getEffectiveWorkdir(sessionId)) || '';
  } catch { /* 目录解析失败不阻塞执行 */ }
  const system = t('extTask.systemPrompt')
    + `\n\nCurrent time: ${new Date().toLocaleString()}`
    // 未启用工具时必须显式告知：否则模型容易按训练习惯吐出工具调用标记，
    // 而本轮没传 tools，标记会原样落进结果里（提交方拿到一堆 XML/DSML）
    + (useTools ? '' : t('extTask.noToolsLine'))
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
  // 用户触发执行时填写的附加指令：放进用户消息里，既约束模型行为也留在会话中可回看
  const extra = typeof extraPrompt === 'string' ? extraPrompt.trim() : '';
  const extraBlock = extra ? t('extTask.extraPromptBlock', { instruction: extra }) : '';
  const userContent = `【${t('extTask.userMsgPrefix')}】\n${meta}\n\n${task.text || ''}${extraBlock}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: userContent },
  ];
}

/**
 * 询问面板：结果此刻是不是已经展现在用户眼前（可见 + 当前会话正是该任务的执行会话）。
 * 外部任务在后台跑、没有「发起实例端口」可查，只能反过来问面板实例；
 * 只有「确实展示着该会话」的实例才应答，并把自身可见性快照带回来，
 * 由通知中心用权威的窗口焦点 / 活跃 tab 镜像最终裁决（没人应答 → 快照为空 → 照常弹）。
 * @param {string|null} sessionId
 * @returns {Promise<object|null>} 面板快照；无实例应答时为 null
 */
async function queryResultViewSnapshot(sessionId) {
  if (!sessionId) return null;
  try {
    const reply = await Promise.race([
      chrome.runtime.sendMessage({ type: 'EXTERNAL_TASK_RESULT_VISIBLE', sessionId }),
      new Promise((resolve) => setTimeout(() => resolve(null), 500)),
    ]);
    return reply?.visible === true ? (reply.snapshot || {}) : null;
  } catch {
    // 没有面板实例（页面已卸载）时 sendMessage 会 reject
    return null;
  }
}

/** 真正跑一轮对话并把结果写回代理端（后台独立执行，不关心面板是否还在） */
async function runTask({ agent, task, sessionId, model, useTools, providerProfileId, messages, extraPrompt = '' }) {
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
    const apiParams = { temperature: config.temperature ?? 0.2, top_p: config.topP ?? 1.0, reasoningEffort: config.reasoningEffort };
    // 执行时可按任务临时指定厂商：请求级生效，不改当前激活配置（与「临时模型」同一机制）
    if (providerProfileId && useModel) apiParams.providerProfileId = providerProfileId;
    // 用户问题已由 executeExternalTask 先行落库（保证面板切到会话时就能看到提问）
    const msgs = messages || await buildMessages(task, sessionId, useTools, extraPrompt);

    const tools = useTools ? await getTools(null, null, null) : [];
    const reattachOptions = { reattachable: true };
    const reportProgress = makeProgressReporter(agent, taskId);
    await reportProgress(t('extTask.progressStarted', {
      model: useModel || '—',
      tools: tools.length > 0 ? t('extTask.progressToolsOn') : t('extTask.progressToolsOff'),
    }), { force: true });
    let result;
    if (tools.length > 0) {
      // reactLoop 的 onLogUpdate 能拿到执行日志增量：据此把「正在调用哪个工具」同步给收件箱面板
      const r = await reactLoop(msgs, useModel, tools, null, apiParams, sessionId, null, (log) => {
        reportProgress(describeLogStep(log));
      }, { value: 0 }, [], callId, null, reattachOptions);
      result = { content: r.content !== undefined ? r.content : r, executionLog: r.executionLog || [], usage: r.usage || null, reasoningContent: r.reasoningContent || null };
    } else {
      const r = await callApiNonStream(msgs, useModel, apiParams, sessionId, {}, callId, reattachOptions);
      // callApiNonStream 不返回 executionLog，token 用量在顶层 r.usage，
      // 需包装成 api_call 日志节点，否则会话结果底部不显示 token 消耗（与定时任务同一处理）
      const executionLog = r.usage ? [{
        id: `et_api_${Date.now().toString(36)}`,
        iteration: 1,
        timestamp: new Date().toISOString(),
        status: 'success',
        nodeType: 'api_call',
        apiResponse: { tokenUsage: r.usage },
      }] : [];
      result = { content: r.content !== undefined ? r.content : r, executionLog, usage: r.usage || null, reasoningContent: r.reasoningContent || null };
    }

    const rawContent = typeof result.content === 'string' ? result.content : JSON.stringify(result.content ?? '');
    const withoutMarkup = stripToolCallMarkup(rawContent);
    const hadMarkup = withoutMarkup !== rawContent.trim();
    if (hadMarkup) logger.warn('[ExternalTask] stripped tool-call markup from result:', taskId, useTools);
    content = withoutMarkup;
    // 只剩伪工具调用、没有可用文本时给出可操作提示（而不是把标记当结果交出去或只说"没有结果"）
    if (!content) content = (hadMarkup && tools.length === 0) ? t('extTask.toolCallBlocked') : t('extTask.emptyResult');
    usage = result.usage || null;

    await appendMessageToSession(sessionId, {
      role: 'assistant',
      content,
      executionLog: result.executionLog || [],
      reasoningContent: result.reasoningContent || null,
      timestamp: new Date().toISOString(),
      callId,
    });
    sendStreamMessage(sessionId, {
      type: 'API_COMPLETE',
      sessionId,
      callId,
      content,
      executionLog: (result.executionLog || []).slice(-1000),
      reasoningContent: result.reasoningContent || null,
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
    // 执行结束（不带 phase）：与定时任务同构。面板据此重载已打开的会话，
    // 并对「已切走」的会话失效 DOM 缓存 —— 否则后台写回的结果在切回该会话时看不到
    chrome.runtime.sendMessage({ type: 'EXTERNAL_TASK_SESSION_UPDATED', sessionId, taskId }).catch(() => {});
    // 结果是否正展现在用户眼前：有面板应答「正在展示该会话」并把可见性快照带回来，
    // 通知中心再按权威的窗口焦点 / 活跃 tab 裁决，能看到就不打扰
    const viewerSnapshot = await queryResultViewSnapshot(sessionId);
    notifyTaskFeedback({
      success: ok,
      sessionId,
      name: task.title || taskId,
      error: ok ? '' : (error || ''),
      // 外部任务由后台执行、无发起实例端口；通知开关独立（外部任务通知）
      source: 'external',
      panelSnapshot: viewerSnapshot,
    }).catch(() => {});
    syncExternalTasks({ force: true }).catch(() => {});
  }
}

/**
 * 用户手动触发执行
 * @param {{taskId: string, agentId?: string, mode?: 'new'|'current', sessionId?: string,
 *          model?: string, providerOverrideId?: string, useTools?: boolean, retry?: boolean,
 *          extraPrompt?: string}} options
 *        retry=true 表示对「失败任务」主动重试（代理端只允许 failed → running）
 *        extraPrompt 为用户在触发时追加的执行指令，附加到本次任务消息中引导模型行为
 */
export async function executeExternalTask({ taskId, agentId, mode = 'new', sessionId, model, providerProfileId, useTools = false, retry = false, extraPrompt = '' }) {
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

  // 抢占（pending → running；重试时 failed → running）：失败说明任务已被别的设备执行/已过期，
  // 此时把刚建的空会话删掉，避免留下孤儿会话
  const begin = await agentFetch(agent, `/api/ext/external-tasks/${taskId}/begin`, {
    method: 'POST',
    body: {
      retry: retry === true,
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
    preparedMessages = await buildMessages(task, targetSessionId, useTools, extraPrompt);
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
    extraPrompt,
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
          retry: message.retry === true,
          extraPrompt: typeof message.extraPrompt === 'string' ? message.extraPrompt : '',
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

/**
 * 按当前条件重算轮询排期：入口开启且存在可用代理时挂闹钟并立刻同步一次，
 * 否则清掉闹钟（不再无条件每 30 秒请求代理端）
 */
async function refreshExternalTasksPolling() {
  const needed = await shouldPollExternalTasks();
  try {
    if (needed) {
      // 30 秒一拍：Chrome 120+ 的 alarms 下限就是 0.5 分钟，更小的值会被浏览器夹回；
      // 老版本 Chrome 仍会夹到 1 分钟，属于可接受的降级。重复 create 同名闹钟即覆盖周期。
      chrome.alarms.create(ALARM_NAME, { periodInMinutes: 0.5 });
    } else {
      chrome.alarms.clear(ALARM_NAME);
    }
  } catch (err) {
    logger.debug('[ExternalTask] schedule alarm failed:', err?.message || err);
  }
  if (needed) await syncExternalTasks({ force: true }).catch(() => {});
}

/** SW 启动时挂上闹钟与监听（幂等）；开关/配对变化后重新排期 */
export function initExternalTasks() {
  if (!alarmListenerBound) {
    alarmListenerBound = true;
    chrome.alarms.onAlarm.addListener((alarm) => {
      if (alarm.name !== ALARM_NAME) return;
      syncExternalTasks().catch(() => {});
    });
    // 入口开关或配对列表变化 → 重新决定是否轮询（关掉入口后立刻静默）
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (!changes[SIDE_RAIL_STORAGE_KEY] && !changes.pairedAgents) return;
      refreshExternalTasksPolling().catch(() => {});
    });
  }
  refreshExternalTasksPolling().catch(() => {});
}
