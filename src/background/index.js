// background/index.js - Service Worker 入口文件

import { cancelReactLoop, isCancelled, resetDialogApiCallCount, incrementDialogApiCallCount, getDialogApiCallCount, abortCurrentTool, registerKeepalivePort, unregisterKeepalivePort, hasKeepalivePort, setKeepaliveIdentity, registerPanelObserverPort, unregisterPanelObserverPort, hasLivePanel, releaseEphemeralSessionState } from './state.js';
import { getStoredConfig, getChatConfig } from './config.js';
import { getTools, clearAgentConnectivityCache, loadMcpTools, unloadMcpTools, loadRagTools, unloadRagTools, cancelRunningAgentCommands, clearSkillLoadCache, setSessionForcedMcpServers, mergeForcedMcpTools, getMcpToolMetaById } from './tool-executor.js';
import { RAW_TOOLS } from './constants.js';
import { reactLoop, callApiNonStream, activeReactLoops, resumeReactLoopFromCheckpoint, revokeTaskLoopApproval } from './react-loop.js';
import { sendStreamMessage } from './stream-controller.js';
import { goalIsRunning } from '../shared/goal.js';
import { preselectTools } from './tool-preselector.js';
import { recordTokenUsage } from './token-recorder.js';
import { rehydrateAlarms, handleScheduledTaskCommand, finishScheduledRunFromResume, isScheduledSessionRunning } from './scheduler.js';
import { initExternalTasks, handleExternalTaskCommand } from './external-tasks.js';
import { initTrashSweeper } from './session-trash-sweeper.js';
import { initTodoReminder } from './todo-reminder.js';
import { restoreDetachWindowId } from './detach-window.js';
import { initNotifier, notifyTaskFeedback, notifyPanelDetached, notifyAutoResumeExhausted, shouldNotifyPanelDetached } from './notifier.js';
import { initPanelVisibility, isPanelVisibleToUser } from './panel-visibility.js';
import { enqueueInjection } from './injection.js';
import * as AgentClient from './local-agent-client.js';
import { getAsrStatus, clearAsrStatusCache, transcribeWavBase64, openAsrSession, base64ToUint8 } from './asr-client.js';
import { getReactCheckpoint, checkReactCheckpointExists, deleteReactCheckpoint, cleanupExpiredReactCheckpoints, getAllReactCheckpoints, saveReactCheckpoint } from '../storage/db.js';
import { getGoal, applyGoalCommand, removeGoal } from './goal-store.js';
import { registerAutoResumeAlarmHandler, decideAutoResume, AUTO_RESUME_MAX_ATTEMPTS, createAutoResumeCallId } from './auto-resume.js';
// 会话级活跃 callId 登记：面板重启/重开后 reattach 需要它才能接上实时流
import { getActiveCallMap } from './active-call-registry.js';
// 终态落库兜底：面板不在场时（SW 重启后续跑）结果由后台写回，避免任务白跑
import { persistCompletionWithoutPanel } from './panel-absent-persist.js';
// 自动续跑的终态收尾：与手动 RESUME_REACT 同构（兜底落库 + 广播），否则续跑跑完没人收尾
import { finalizeAutoResume } from './auto-resume-finalize.js';
import { generateCompactionSummary } from './context-compactor.js';
import { persistCompactionSummary } from './compaction-memory.js';
// 划词浮层工具执行复用来源会话的工作目录（临时 sessionId 无目录绑定）
import { beginSessionRun, endSessionRun, resolveWorkdirForSession, setAgentSessionAlias, clearAgentSessionAlias } from '../shared/workdir-scope.js';
import logger from '../shared/logger.js';
import { initI18n, t, registerTranslations } from '../shared/i18n.js';
import { wrapUntrusted, ensureUntrustedContract, getContractText, sanitizeFakeTags } from '../shared/untrusted-content.js';
import { loadCalibrationSnapshots } from '../shared/token-counter.js';
import { cleanupOldTokenStats } from '../storage/token-store.js';

// 恢复按模型持久化的 token 估算校准快照（失败静默，不影响任何主流程）
Promise.resolve().then(() => loadCalibrationSnapshots()).catch(() => {});

// 清理超出上限的 token 历史记录（保留最近记录，失败静默）
Promise.resolve().then(() => cleanupOldTokenStats()).catch(() => {});

// 背景脚本自注册翻译
registerTranslations('zh', { 
  bg: { 
    missingSessionId: '缺少 sessionId',
    resumingFromCheckpoint: '从 checkpoint 恢复中...',
    checkpointNotFound: '未找到可恢复的任务 checkpoint，可能已过期或被清理。请检查 Service Worker 控制台中的诊断日志（搜索 "checkpoint" 关键字）。',
    resumeFailed: '恢复失败',
    missingSkillName: '缺少技能名称',
    fetchFailed: '获取失败',
    preparing: '准备中...',
    toolPreselect: '工具预筛选',
    requestCancelled: '请求已被用户取消',
    reactCancelled: 'ReAct 循环已被用户取消',
    apiCallFailed: 'API 调用失败',
  },
  selectionPrompt: {
    explain: '你正在处理用户在网页上选中的内容。用1-3句简洁解释选中内容，必要时补充一个简短示例。不要展开长篇论述。',
    translate: '你正在处理用户在网页上选中的内容。自动检测语言：中文→英文，英文→中文，其他语言→同时给出中英文。只输出翻译结果，不添加额外说明。',
    summary: '你正在处理用户在网页上选中的内容。用3-5个要点总结选中内容，每条要点一句话，提炼核心信息即可。',
    default: '你正在处理用户在网页上选中的内容，请用简洁的语言回答用户的问题。',
    contextHeader: '[网页上下文]',
    contextTitle: '标题',
    contextUrl: 'URL',
    contextHint: '当选中内容含义不完整或包含指代时，请结合网页上下文理解其真实含义后再作答；否则仍以选中内容为主。',
  }
});
registerTranslations('en', { 
  bg: { 
    missingSessionId: 'Missing sessionId',
    resumingFromCheckpoint: 'Resuming from checkpoint...',
    checkpointNotFound: 'No checkpoint found for resumption. It may have expired or been cleaned. Check Service Worker console logs (search "checkpoint").',
    resumeFailed: 'Resume failed',
    missingSkillName: 'Missing skill name',
    fetchFailed: 'Fetch failed',
    preparing: 'Preparing...',
    toolPreselect: 'Tool Pre-filter',
    requestCancelled: 'Request was cancelled by user',
    reactCancelled: 'ReAct loop was cancelled by user',
  },
  selectionPrompt: {
    explain: 'You are handling content selected by the user on a web page. Explain the selected content concisely in 1-3 sentences, adding one short example only when necessary. Do not write a long explanation.',
    translate: 'You are handling content selected by the user on a web page. Detect the language automatically: Chinese to English, English to Chinese, and for other languages provide both Chinese and English. Output only the translation, with no extra explanation.',
    summary: 'You are handling content selected by the user on a web page. Summarize the selected content in 3-5 bullet points, one sentence each, covering only the key information.',
    default: 'You are handling content selected by the user on a web page. Answer the user\'s question concisely.',
    contextHeader: '[Page context]',
    contextTitle: 'Title',
    contextUrl: 'URL',
    contextHint: 'When the selected content is ambiguous or contains references, use the page context to understand its actual meaning before answering; otherwise, base the answer mainly on the selected content.',
  }
});

// 初始化国际化（读取语言偏好，供 local-agent-client 设置 Accept-Language 头）
const i18nReady = initI18n();

// 启动时重建定时任务闹钟（SW 空闲被回收后由 chrome.alarms 唤醒，需从 DB 恢复）
rehydrateAlarms();

// 回收站到期清理：补齐周期闹钟并顺跑一次（浏览器重启可能清空闹钟）
initTrashSweeper();

// 待办到期提醒：同样用周期闹钟补拍，浏览器重开后的首拍会补发漏掉的提醒
initTodoReminder();

// 【方案 B：长任务自动续跑】主任务执行期由 reactLoop 包装器注册 30s 周期闹钟（auto-resume.js）；
// SW 被系统回收后闹钟唤醒 SW，本处理扫描残留 checkpoint 自动续跑：
// - 终态（user_cancelled/error）不自动续，保持人工确认语义；执行中会话跳过（防双执行）；
// - 续跑前先回写递增计数（即使本次又抛错也不会形成无限重试风暴）；
// - 刚耗尽的当拍桌面通知一次人工介入（后续拍静默，防通知风暴）。
// 子任务写操作不会二次执行：子任务级 subtaskProgress 防重放机制已保证恢复只跑剩余子任务。
registerAutoResumeAlarmHandler(async () => {
  const checkpoints = await getAllReactCheckpoints();
  const { targets, justExhausted } = decideAutoResume(checkpoints, activeReactLoops);
  for (const cp of justExhausted) {
    logger.warn(`[Background] auto-resume exhausted for session ${cp.sessionId} (${AUTO_RESUME_MAX_ATTEMPTS} attempts), manual intervention required`);
    notifyAutoResumeExhausted({ sessionId: cp.sessionId, count: AUTO_RESUME_MAX_ATTEMPTS });
    // 次数已耗尽：这个 checkpoint 不会再有续跑来收尾。定时任务必须当场回写失败，
    // 否则 lastStatus 永远停在 running（入口一直转圈、GET_CHECKPOINT.running 永远为 true）。
    await finishScheduledRunFromResume(cp.sessionId, {
      success: false,
      error: t('sched.autoResumeExhausted', { count: AUTO_RESUME_MAX_ATTEMPTS }),
    });
  }
  for (const { checkpoint, nextAttempts } of targets) {
    // 每次续跑都生成新的 callId：checkpoint 里那个属于已经被回收的面板实例，沿用会让
    // 新面板 listener 的 myCallId 过滤把 STREAM_* / EXECUTION_STATUS_UPDATE 全丢掉。
    // 新 callId 与手动 RESUME_REACT 路径同构，面板 reattach 用注册表下发的同一个值。
    const autoCallId = createAutoResumeCallId();
    logger.info(`[Background] 🔄 auto-resume session ${checkpoint.sessionId} (attempt ${nextAttempts}/${AUTO_RESUME_MAX_ATTEMPTS}, reason=${checkpoint.interruptedReason}, callId=${autoCallId})`);
    await saveReactCheckpoint({ ...checkpoint, autoResumeAttempts: nextAttempts });
    try {
      const result = await resumeReactLoopFromCheckpoint(checkpoint.sessionId, '', autoCallId);
      if (!result) {
        // checkpoint 在扫描后被清掉（正常完成）或数据损坏：没有终态可收尾
        logger.warn(`[Background] auto-resume produced no result for session ${checkpoint.sessionId}`);
      } else {
        // 与手动「继续执行」同构：先兜底落库（面板不在场时结果不白跑），
        // 再广播终态（面板重开的镜像靠它收尾渲染，写入按 callId 去重）。
        // 不做这一步的后果：续跑跑完，气泡永远停在「生成中」，刷新后会话里什么都没有。
        await finalizeAutoResume({
          sessionId: checkpoint.sessionId,
          callId: autoCallId,
          content: result.content || '',
          executionLog: truncateLogForMessage(result.executionLog),
          reflectionScore: result.reflectionScore,
          reasoningContent: result.reasoningContent || null,
          wasRevised: result.wasRevised || false,
          budgetEnded: result.budgetEnded === true,
          exhaustedBy: result.exhaustedBy || null,
        });
        // 定时任务跑到一半被回收：续跑已补上回答，任务侧状态不能永远停在 running
        await finishScheduledRunFromResume(checkpoint.sessionId, { success: true });
      }
    } catch (e) {
      logger.warn(`[Background] auto-resume failed for session ${checkpoint.sessionId}:`, e?.message || e);
      // 失败终态同样要入会话：静默失败等于用户回来只见「什么都没发生」
      await finalizeAutoResume({
        sessionId: checkpoint.sessionId,
        callId: autoCallId,
        error: e?.message || t('bg.resumeFailed'),
        executionLog: truncateLogForMessage(e?.executionLog || []),
      });
      await finishScheduledRunFromResume(checkpoint.sessionId, { success: false, error: e?.message || t('bg.resumeFailed') });
    }
  }
});

// SW 启动时清理过期的 ReAct checkpoint（TTL: 7 天）
// 同时作为 DB 自检：验证 reactCheckpoints store 可访问（若 store 不存在会触发 retry 重建连接）
// 同时执行旧格式 Agent 数据迁移
Promise.all([
  cleanupExpiredReactCheckpoints().then(() => getAllReactCheckpoints()),
  AgentClient.migrateFromLegacyFormat()
])
  .then(([all, migrated]) => {
    logger.debug(`[Background] DB self-check passed,current has  ${all.length}  checkpoint` + (migrated ? ',completedoldformat Agent migrate' : ''));
  })
  .catch(err => {
    logger.warn('[Background] cleanup expired checkpoint  or  DB self-check failed:', err);
  });

// chrome.runtime.sendMessage 单条消息最大 64MiB，此常量用于截断大消息
const MAX_LOG_ENTRIES_FOR_MSG = 1000;

// 面板断开通知的延迟复核窗口：给「取消 / 刚好完成」留出收尾时间，
// 避免把正在 teardown 的任务误判为仍在后台执行（真·关闭只是晚几秒知情）
const PANEL_DETACH_NOTIFY_DELAY_MS = 2000;

/**
 * 面板端口断开后的统一复核：延迟一会儿再决定要不要弹桌面提醒。
 *
 * keepalive（发起实例的 callApi 端口）与 panel-observer（接管实例的观察端口）
 * 都走这一处，判定逻辑不许有第二份：两个事件源各写一遍必然演化成「第一次关有提醒、
 * 第二次关没提醒」这类只覆盖一条通道的 bug。
 * @param {string} sessionId 会话
 */
function checkPanelDetached(sessionId) {
  // 【面板关闭提醒】不在这一刻直接弹，延迟复核后再决定：
  // 面板点「停止」会在同一 tick 内 disconnect 端口，而 reactLoop 的 finally
  // （activeReactLoops.delete）要等取消信号逐层冒泡才执行，此刻读到「仍在执行」是假阳性；
  // CANCEL_REACT 与端口断开是两条不保证顺序的通道，此刻 isCancelled 也可能尚未置位。
  // 真·面板关闭只是晚几秒知情，而作废 / 刚好完成 / 关了又立刻打开都在窗口内被挡掉。
  setTimeout(() => {
    if (shouldNotifyPanelDetached({
      active: activeReactLoops.has(sessionId),
      cancelled: isCancelled(sessionId),
      // 任一端口还在，就说明仍然有面板看着这个任务：发起实例与接管实例都要算
      panelReconnected: hasLivePanel(sessionId),
    })) {
      notifyPanelDetached({ sessionId });
    }
  }, PANEL_DETACH_NOTIFY_DELAY_MS);
}

// 最终消息日志截断：超过上限时保留尾部 N 条，但 subtask_plan 条目必须留下——
// 它是"计划了哪些子任务"的唯一载体且位于日志最前端，纯尾部切片会必然丢弃，
// 导致历史视图无法展示从未执行的子任务。
function truncateLogForMessage(log, limit = MAX_LOG_ENTRIES_FOR_MSG) {
  if (!Array.isArray(log) || log.length <= limit) return log || [];
  const tail = log.slice(-limit);
  const tailIds = new Set(tail.map((e) => e && e.id));
  const plans = log.filter((e) => e && e.nodeType === 'subtask_plan' && !tailIds.has(e.id));
  return plans.length ? [...plans, ...tail] : tail;
}

// MCP 工具查询缓存，避免每次 GET_MCP_TOOLS 都向 Agent 发网络请求
let mcpToolsCache = null;

// Agent Skill Prompts 缓存
let skillPromptsCache = null;

// SW 存活保持：side panel 通过 chrome.runtime.connect 建立长连接，
// 防止 API 调用期间 Chrome 判定 SW 空闲而将其杀死。
// 连接注册表统一维护在 state.js（供澄清弹框等「只发给发起实例」的定向消息复用）

// 脱离窗口的 windowId（全局变量，同步访问）
// chrome.sidePanel.open() 要求用户手势上下文，不能在 await 之后调用，
// 因此用全局变量跟踪脱离窗口状态，避免 async storage 破坏手势上下文
let _detachWindowId = null;

// SW 启动时从 storage 恢复脱离窗口状态
// （扩展重载/SW 终止竞态下 storage 可能失败：按无脱离窗口静默降级，见 detach-window.js）
restoreDetachWindowId().then((windowId) => {
  _detachWindowId = windowId;
});

// 【SW 终止竞态防护】扩展重载/终止瞬间 chrome API 可能已被剥离为 undefined，
// 模块顶层直接访问（如 chrome.storage.onChanged）会抛 TypeError 并整体中断
// SW 启动（表现为 "No SW"、Unchecked runtime.lastError 等报错）。因此顶层 API
// 访问统一用可选链保护：进程将死时跳过注册/读取是可接受的降级。
chrome.runtime?.onConnect?.addListener?.(async (port) => {
  // 接管实例（reattach，无 callApi 闭包）为会话挂的观察端口：
  // 存在的唯一意义是让「面板第二次关闭」也能被这里感知到。
  // 刻意不 registerKeepalivePort —— 那张表还承担澄清/工具确认的定向消息投递与
  // 实例身份上报，接管实例并非发起实例，抢过来只会把消息投给答不了的一侧。
  if (port.name?.startsWith('panel-observer-')) {
    const sessionId = port.name.replace('panel-observer-', '');
    registerPanelObserverPort(sessionId, port);
    logger.debug('[Background] panel observer port connected, sessionId:', sessionId);
    port.onDisconnect.addListener(() => {
      unregisterPanelObserverPort(sessionId, port);
      logger.debug('[Background] panel observer port disconnected, sessionId:', sessionId);
      checkPanelDetached(sessionId);
    });
    return;
  }
  if (port.name?.startsWith('keepalive-')) {
    const sessionId = port.name.replace('keepalive-', '');
    // 判断是否为重连（SW 重启后的重连），而非首次连接
    const isReconnection = hasKeepalivePort(sessionId);
    registerKeepalivePort(sessionId, port);
    logger.debug('[Background] keepalive portconnected, sessionId:', sessionId, isReconnection ? '(reconnect)' : '(first times)');

    // 接收实例身份上报（窗口）：供桌面通知按“发起实例”判定面板是否可见。
    // 上报缺失（查询失败/旧版本面板）按不可见保守处理（宁可多弹不漏弹）。
    port.onMessage.addListener((msg) => {
      if (msg?.type === 'KEEPALIVE_IDENTITY') {
        // 宿主 tab 权威解析：面板页的活跃 tab 镜像受 isPanelEnabledForTab 异步判断与
        // “切到无面板 tab 不跟随”逻辑影响，极端时序下可能滞后；本 SW 的
        // _activeTabByWindow 由 tabs.onActivated 无条件维护（含启动补水），是权威源。
        // KEEPALIVE_IDENTITY 在发起任务的同步栈内上报（此刻用户正在面板上操作），
        // 因此该窗口的活跃 tab 即宿主 tab。窗口未知 → 身份为 null（保守按不可见）。
        const windowId = msg.identity?.windowId != null ? msg.identity.windowId : null;
        const hostTabId = windowId != null ? (_activeTabByWindow.get(windowId) ?? null) : null;
        const identity = windowId != null ? { windowId, hostTabId } : null;
        setKeepaliveIdentity(sessionId, identity);
        logger.debug('[Background] keepalive identity reported, sessionId:', sessionId, JSON.stringify(identity));
        // 权威值回传面板：覆盖本地乐观值（任务完成时随 TASK_FEEDBACK_NOTIFY 快照携带）；
        // port 已断开（页面卸载竞态）时忽略，面板保留乐观值
        try {
          port.postMessage({ type: 'HOST_TAB_RESOLVED', sessionId, hostTabId });
        } catch (err) {
          logger.debug('[Background] send HOST_TAB_RESOLVED failed:', err.message);
        }
      }
    });

    // SW 静默重启检测：仅在重连时检测，避免首次连接时 activeReactLoops 尚未初始化导致的误报
    if (isReconnection && !activeReactLoops.has(sessionId)) {
      logger.warn('[Background] ⚠️ detected SW re started,sessionId', sessionId, '  API call lost');
      // 检查是否存在 checkpoint，若存在则在通知中带上元数据，供前端展示"继续执行"按钮
      let checkpointMeta = null;
      try {
        const cp = await getReactCheckpoint(sessionId);
        if (cp) {
          checkpointMeta = {
            iteration: cp.iteration,
            interruptedReason: cp.interruptedReason,
            updatedAt: cp.updatedAt,
            messageCount: cp.currentMessages?.length || 0,
            subtaskPlan: cp.subtaskPlan ? { subtaskCount: cp.subtaskPlan.subtasks?.length || 0 } : null,
          };
          logger.debug('[Background] detected recoverable checkpoint:', checkpointMeta);
        }
      } catch (e) {
        logger.warn('[Background] read checkpoint failed:', e.message);
      }
      try {
        port.postMessage({ type: 'SW_RESTARTED', sessionId, checkpoint: checkpointMeta });
      } catch (e) {
        logger.warn('[Background] send SW_RESTARTED message failed:', e.message);
      }
    }

    port.onDisconnect.addListener(() => {
      unregisterKeepalivePort(sessionId, port);
      logger.debug('[Background] keepalive port disconnected, sessionId:', sessionId);
      checkPanelDetached(sessionId);
    });
  }
});

// ==================== Side Panel 路由配置 ====================

/**
 * Side Panel 路由配置
 * Chrome 114+ 使用 side_panel.open() API
 * 不使用 openPanelOnActionClick，改为手动控制：
 * 当脱离窗口存在时，点击插件图标不再打开侧边栏，避免多窗口并行
 */
chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: false }).catch(() => {});

// 侧边栏作用域模式：'global' | 'tab-specific'
// 注：不再自建「绑定 tab」状态。Chrome 的侧边栏是 per-window 的，per-tab 的
// 启用状态由 Chrome 自己按 tab 保存，一个全局 tabId 既表达不了多窗口也用不上。
let _sidePanelScope = 'global';

// 侧边栏打开状态镜像：快捷键 toggle 必须在用户手势的同步调用栈里判断“是否已打开”
// （open() 之前不能 await），所以需要一份同步可读的状态。
// Chrome 141+ 用 sidePanel.onOpened/onClosed 精确维护，粒度是 windowId → tabId：
//   - null：该窗口打开的是全局面板（面板在窗口内所有 tab 可见）
//   - 数字：该窗口打开的是 tab 专属面板（仅该 tab 可见）
// 低版本没有这两个事件，退化为 SW 启动时的 getContexts 快照（best-effort）
const _openPanelsByWindow = new Map();
const _hasPanelOpenEvents = !!chrome.sidePanel?.onOpened;
let _legacyPanelOpen = false;

// SW 启动瞬间的面板快照。getContexts 的 IPC 在 onCommand 里的 open() 之前派发，
// 因此这份快照表达的是「open() 之前」的状态，冷启动时快捷键靠它判断
// “面板本来就开着”（见 toggleSidePanelColdStart）。
// 注意：实测 getContexts 对 side panel 返回的 windowId/tabId 是 -1（无法归到具体窗口），
// 所以它只能回答「有没有面板开着」，窗口归属只能靠 sidePanel.onOpened/onClosed。
// （SW 终止/重载竞态下 getContexts 可能不可用：静默降级为空快照）
const _startupPanelProbe = (async () => {
  try {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] });
    _legacyPanelOpen = contexts.length > 0;
    return contexts;
  } catch {
    return [];
  }
})();
chrome.sidePanel?.onOpened?.addListener((info) => {
  if (info?.windowId == null) return;
  logger.debug('[Background] sidePanel onOpened:', JSON.stringify(info));
  _openPanelsByWindow.set(info.windowId, info.tabId ?? null);
});
chrome.sidePanel?.onClosed?.addListener((info) => {
  if (info?.windowId == null) return;
  logger.debug('[Background] sidePanel onClosed:', JSON.stringify(info));
  const boundTabId = _openPanelsByWindow.get(info.windowId);
  _openPanelsByWindow.delete(info.windowId);
  // 关闭的是某个 tab 的面板 → 该 tab 不再绑定，移出 AI Helper 分组
  // （info.tabId 仅在 tab 专属面板时提供，缺失时退回记录中的绑定 tab）
  const closedTabId = info.tabId ?? (typeof boundTabId === 'number' ? boundTabId : null);
  if (closedTabId != null) unbindTabFromAiHelperGroup(closedTabId);
});

// manifest 不再声明 side_panel.default_path（否则 manifest 默认值会覆盖运行时
// 全局禁用，导致 tabId 绑定失效），因此启动时先同步设置默认 path，
// 保证 storage 异步读取完成前 sidePanel.open() 可用
chrome.sidePanel?.setOptions?.({ path: 'side_panel.html', enabled: true }).catch(() => {});

// SW 启动时从 storage 恢复作用域模式（Chrome 自己保存 per-tab 启用状态，无需恢复）
// （SW 终止/重载竞态下 storage 可能不可用：保持默认作用域模式）
(async () => {
  try {
    const result = await chrome.storage.local.get(['sidePanelScope']);
    _sidePanelScope = normalizeSidePanelScope(result.sidePanelScope);
    applySidePanelScope();
  } catch {
    /* 静默降级 */
  }
})();

/**
 * 作用域模式取值白名单（导入配置、手工改 storage 都可能写入非法值）
 * @param {*} value
 * @returns {'global'|'tab-specific'}
 */
function normalizeSidePanelScope(value) {
  return value === 'tab-specific' ? 'tab-specific' : 'global';
}

/**
 * 按当前作用域模式配置 sidePanel 默认启用状态。
 *
 * 采用 webbrain / Claude 官方扩展验证过的模型（避免“No active side panel”竞态）：
 * 竞态只发生在把某 tab 从 enabled→disabled→enabled 反复翻转时。因此：
 * - 全局模式：设全局默认 path+enabled，所有 tab 可用；
 * - 标签页绑定模式：关闭全局默认（面板不泄露到未点击的 tab），
 *   只在用户显式打开时对那个 tab 做 per-tab 启用，且绝不对任何 tab 调 enabled:false。
 * Chrome 原生会跨切换保留每个 tab 的面板打开状态：未点过的 tab 无面板（隐藏），
 * 点过的 tab 切走隐藏、切回自动重现，无需任何代码维护。
 */
function applySidePanelScope() {
  if (_sidePanelScope === 'tab-specific') {
    // 关闭全局默认：未显式启用的 tab 不显示面板（无 manifest default_path，此禁用生效）
    chrome.sidePanel?.setOptions?.({ enabled: false }).catch(() => {});
  } else {
    // 全局模式：所有 tab 可用；分组只在绑定模式下有意义，切回来时解散已有分组
    chrome.sidePanel?.setOptions?.({ path: 'side_panel.html', enabled: true }).catch(() => {});
    _aiHelperGroupsReady?.then(() => dissolveAiHelperGroups()).catch(() => {});
  }
}

/**
 * 用户显式打开侧边栏时调用（紧跟着同步 open({tabId})）。
 * tab-specific 模式：对该 tab 做 fire-and-forget 的 per-tab 启用（传 path 使其
 * 成为 tab 专属面板，open({tabId}) 仅在该 tab 打开）；因为从不主动禁用任何 tab，
 * setOptions+open 背靠背不会产生“新启用无法覆盖旧禁用”的竞态。
 * group 默认开启，但只在标签页绑定模式下生效（全局模式所有 tab 都可用面板，
 * 标记分组既无信息量又会打乱 tab 顺序）；设置变更等非用户主动行为传 { group: false }。
 */
function bindSidePanelToTab(tabId, { group = true } = {}) {
  if (group && _sidePanelScope === 'tab-specific') ensureAiHelperGroupById(tabId);
  if (_sidePanelScope !== 'tab-specific') return;
  // per-tab 启用（fire-and-forget，不 await，保留随后的 open() 手势）；绝不禁用其他 tab
  chrome.sidePanel?.setOptions?.({ tabId, path: 'side_panel.html', enabled: true }).catch(() => {});
}

// ==================== Tab 分组（仅标签页绑定模式，纯视觉整理，可选） ====================
//
// 把用户显式打开过侧边栏的 tab 归入一个每窗口一个的彩色分组，方便一眼看出哪些
// tab 绑定了 AI 面板；tab 的面板被关闭（或切回全局模式）时移出分组。分组不影响
// 面板可见性（关闭分组也不会禁用面板），由设置 autoGroupTabs（默认开）控制。
// windowId -> tabGroups groupId。
const _aiHelperGroupByWindow = new Map();
const AI_HELPER_GROUPS_KEY = '_aiHelperGroupByWindow';
const AI_HELPER_GROUP_TITLE = 'AI Helper';

async function shouldAutoGroupTabs() {
  try {
    const stored = await chrome.storage.local.get('autoGroupTabs');
    return stored?.autoGroupTabs !== false;
  } catch {
    return true;
  }
}

async function loadAiHelperGroups() {
  if (!chrome.tabGroups) return;
  try {
    const stored = await chrome.storage.session.get(AI_HELPER_GROUPS_KEY);
    const arr = stored[AI_HELPER_GROUPS_KEY];
    if (Array.isArray(arr)) {
      // 重新接管前校验分组仍存在（用户可能手动取消分组，或 SW 重启后 ID 失效）
      for (const [windowId, groupId] of arr) {
        try {
          await chrome.tabGroups.get(groupId);
          _aiHelperGroupByWindow.set(windowId, groupId);
        } catch { /* 分组已不存在，跳过 */ }
      }
    }
  } catch { /* session storage 不可用 */ }
}
function saveAiHelperGroups() {
  chrome.storage.session?.set({
    [AI_HELPER_GROUPS_KEY]: Array.from(_aiHelperGroupByWindow.entries()),
  }).catch(() => {});
}
// ensureAiHelperGroup 会 await 这个 Promise：避免冷启动后立刻打开面板时，
// 「乐观建组」与 loadAiHelperGroups 内部 await 循环交错，导致映射被旧 groupId 覆盖
const _aiHelperGroupsReady = loadAiHelperGroups();

/**
 * 确保 tab.windowId 有一个 AI Helper 分组且 tab 已在其中。
 */
async function ensureAiHelperGroup(tab) {
  if (!chrome.tabGroups || !tab?.id || tab.windowId == null) return;
  // 固定标签页无法归组（tabs.group 会抛错），直接跳过而不是静默失败
  if (tab.pinned) return;
  if (!await shouldAutoGroupTabs()) return;
  await _aiHelperGroupsReady;
  try {
    let groupId = _aiHelperGroupByWindow.get(tab.windowId);
    // 校验缓存的分组仍存在（用户可能手动取消分组，或 SW 重启后拿到陈旧 ID）
    if (groupId != null) {
      try {
        await chrome.tabGroups.get(groupId);
      } catch {
        groupId = null;
        _aiHelperGroupByWindow.delete(tab.windowId);
        saveAiHelperGroups();
      }
    }
    if (groupId == null) {
      // session storage 不跨浏览器重启，而 tab 分组会持久化：先按标题复用已有分组，
      // 避免重启后重复建出第二个 "AI Helper" 组
      try {
        const reused = await chrome.tabGroups.query({ windowId: tab.windowId, title: AI_HELPER_GROUP_TITLE });
        if (reused.length > 0) groupId = reused[0].id;
      } catch { /* query 失败则退回新建 */ }

      if (groupId == null) {
        // 为该窗口新建分组（不传 groupId → 把源 tab 归入新组）
        groupId = await chrome.tabs.group({ tabIds: [tab.id] });
        try {
          await chrome.tabGroups.update(groupId, { title: AI_HELPER_GROUP_TITLE, color: 'blue', collapsed: false });
        } catch { /* 忽略样式失败 */ }
      } else if (tab.groupId !== groupId) {
        // 复用已有同名分组：源 tab 不在其中则加入，不覆盖其标题/颜色
        try {
          await chrome.tabs.group({ groupId, tabIds: [tab.id] });
        } catch { /* tab 可能正在移动，忽略 */ }
      }
      _aiHelperGroupByWindow.set(tab.windowId, groupId);
      saveAiHelperGroups();
    } else if (tab.groupId !== groupId) {
      // 该窗口已有缓存分组但源 tab 不在其中，加入
      try {
        await chrome.tabs.group({ groupId, tabIds: [tab.id] });
      } catch { /* tab 可能正在移动，忽略 */ }
    }
  } catch (e) {
    logger.debug('[Background] ensureAiHelperGroup failed:', e?.message);
  }
}

// open 入口只有 tabId，分组需要 windowId，故先取 tab 再归组（异步，不占手势）
function ensureAiHelperGroupById(tabId) {
  if (!chrome.tabGroups || tabId == null) return;
  chrome.tabs.get(tabId).then((tab) => ensureAiHelperGroup(tab)).catch(() => {});
}

/**
 * 该 tab 上不再有侧边栏（面板被关闭 / tab 已绑定失效）→ 从 AI Helper 分组移出。
 * 只在绑定模式下执行；分组清空后 Chrome 会自动删除该分组，tabGroups.onRemoved 会清映射。
 */
async function unbindTabFromAiHelperGroup(tabId) {
  if (_sidePanelScope !== 'tab-specific' || !chrome.tabGroups || !chrome.tabs?.ungroup) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    // 只有该 tab 仍是所在窗口的活动 tab 时才认定“用户真的关掉了这个 tab 的面板”：
    // 切到别的 tab 导致面板隐藏时活动 tab 已经变人，借此避免误把只是隐藏的 tab 移出分组
    const [activeTab] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    if (activeTab?.id !== tab.id) return;
    const groupId = _aiHelperGroupByWindow.get(tab.windowId);
    if (groupId == null || tab.groupId !== groupId) return;
    await chrome.tabs.ungroup([tab.id]);
    logger.debug('[Background] tab unbound from AI Helper group:', tab.id);
  } catch (e) {
    logger.debug('[Background] unbindTabFromAiHelperGroup failed:', e?.message);
  }
}

/**
 * 解散本扩展建过的所有 AI Helper 分组（把其中的 tab 移出，不动 tab 本身）。
 * 用于切回全局模式：全局模式下面板对所有 tab 可用，分组标记失去意义。
 */
async function dissolveAiHelperGroups() {
  if (!chrome.tabGroups || !chrome.tabs?.ungroup) return;
  const groupIds = [...new Set(_aiHelperGroupByWindow.values())];
  if (groupIds.length === 0) return;
  _aiHelperGroupByWindow.clear();
  saveAiHelperGroups();
  for (const groupId of groupIds) {
    try {
      const tabs = await chrome.tabs.query({ groupId });
      if (tabs.length > 0) await chrome.tabs.ungroup(tabs.map((tab) => tab.id));
    } catch { /* 分组可能已被用户删除 */ }
  }
  logger.debug('[Background] AI Helper groups dissolved (scope switched to global)');
}

// 监听配置变更，动态切换作用域模式
chrome.storage?.onChanged?.addListener?.((changes, area) => {
  if (area === 'local' && changes.sidePanelScope) {
    const newScope = normalizeSidePanelScope(changes.sidePanelScope.newValue);
    if (newScope !== _sidePanelScope) {
      _sidePanelScope = newScope;
      if (newScope === 'tab-specific') {
        // 切成 tab-specific 会对全局默认做 enabled:false，当前 tab 若没有 per-tab
        // 启用（全局模式下不需要）面板会被关掉，因此这里必须补上 per-tab 启用，
        // 让用户已打开的面板原地保留。设置变更非用户主动打开，故不参与自动分组。
        chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] }).then((contexts) => {
          if (contexts.length > 0) {
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
              if (tabs[0]?.id) bindSidePanelToTab(tabs[0].id, { group: false });
              applySidePanelScope();
            });
          } else {
            applySidePanelScope();
          }
        }).catch(() => { applySidePanelScope(); });
        return;
      }
      applySidePanelScope();
      logger.debug('[Background] sidePanel scope changed to:', newScope);
    }
  }
});

// 手动处理插件图标点击：脱离窗口存在时跳过，否则打开侧边栏
// 注意：sidePanel.open() 要求用户手势上下文，必须同步调用，不能 await
chrome.action?.onClicked?.addListener?.((tab) => {
  if (_detachWindowId) {
    // 脱离窗口仍存在，尝试聚焦到该窗口
    try {
      chrome.windows.update(_detachWindowId, { focused: true }).catch(() => {
        // 窗口已不存在，清理并打开侧边栏
        _detachWindowId = null;
        chrome.storage.local.remove('_detachWindowId').catch(() => {});
        bindSidePanelToTab(tab.id);
        chrome.sidePanel?.open?.({ tabId: tab.id }).catch(() => {});
      });
    } catch {
      _detachWindowId = null;
      chrome.storage.local.remove('_detachWindowId').catch(() => {});
      bindSidePanelToTab(tab.id);
      chrome.sidePanel?.open?.({ tabId: tab.id }).catch(() => {});
    }
    return;
  }
  // tab-specific 模式下先绑定再打开
  bindSidePanelToTab(tab.id);
  chrome.sidePanel?.open?.({ tabId: tab.id }).catch((e) => {
    logger.warn('[Background] open sidePanel failed:', e?.message);
  });
});

// 窗口关闭（用户直接关闭窗口）：清理脱离窗口 windowId + 丢弃该窗口的分组映射
// 注：windows.onRemoved 不在用户手势上下文中，无法调用 sidePanel.open()，
// 因此不自动重开侧边栏，用户点击插件图标或快捷键即可重新打开
chrome.windows?.onRemoved?.addListener?.((windowId) => {
  if (_detachWindowId === windowId) {
    _detachWindowId = null;
    chrome.storage.local.remove('_detachWindowId').catch(() => {});
    logger.debug('[Background] detached window closed, cleaned up windowId:', windowId);
  }
  if (_aiHelperGroupByWindow.has(windowId)) {
    _aiHelperGroupByWindow.delete(windowId);
    saveAiHelperGroups();
  }
});

// 监听标签页加载完成：仅全局模式下重申全局默认启用。
// tab-specific 模式下不在此处 setOptions 全局 path，避免反复重设默认实例
// 干扰绑定 tab 的原生“打开状态”记忆（影响切回自动重现）
chrome.tabs?.onUpdated?.addListener?.((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.url?.startsWith('http')) {
    if (_sidePanelScope === 'global') {
      chrome.sidePanel?.setOptions?.({ path: 'side_panel.html', enabled: true });
    }
  }
});

// 注：按 webbrain 模型，不在 onActivated/onCreated/onUpdated 里对单个 tab 做
// enabled:false 或重申启用——那正是导致面板泄露到新 tab、以及 enable→disable→enable
// 竞态（点不开）的根源。Chrome 已原生跨切换保留每个 tab 的面板状态，无需重申。

// 分组清理：用户取消分组（或 Chrome 自动折叠删除）后，忘掉该窗口的映射，
// 下次点击可重新建组而不是复用已失效的 groupId
chrome.tabGroups?.onRemoved?.addListener?.((group) => {
  for (const [windowId, gid] of _aiHelperGroupByWindow) {
    if (gid === group.id) {
      _aiHelperGroupByWindow.delete(windowId);
      saveAiHelperGroups();
      break;
    }
  }
});

// ==================== 全局快捷键：切换 Side Panel ====================
//
// sidePanel.open() 只在「用户手势的同步调用栈」里可用：哪怕只走一次 tabs.query
// 回调，手势就失效并抛 "sidePanel.open() may only be called in response to a
// user gesture"。所以判断与 open() 都必须在 onCommand 的同步栈内完成，靠三份同步
// 可读的镜像替代 await：
//   _lastFocusedWindowId / _activeTabByWindow → 目标 tab（窗口、tab 事件 + 启动补水）
//   _openPanelsByWindow → 面板是否已打开（sidePanel.onOpened/onClosed）
//   _startupPanelProbe → 冷启动镜像还空时，用启动瞬间的快照判断“本来就已打开”
// 关闭方向不校验手势（close() 无此限制），因此“纠错”可以放到异步里；
// 打开方向必须在同步栈里调用，冷启动只能对「当前窗口」下手（见 toggleSidePanelColdStart）。

const TOGGLE_SIDEPANEL_COMMAND = '_toggle_sidepanel';

// 目标 tab 的内存镜像：tabs/windows 事件维持
const _activeTabByWindow = new Map();
let _lastFocusedWindowId = null;

chrome.tabs?.onActivated?.addListener?.(({ tabId, windowId }) => {
  _activeTabByWindow.set(windowId, tabId);
  _lastFocusedWindowId = windowId;
});
chrome.tabs?.onRemoved?.addListener?.((tabId, { windowId }) => {
  if (_activeTabByWindow.get(windowId) === tabId) _activeTabByWindow.delete(windowId);
});
chrome.windows?.onFocusChanged?.addListener?.((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  _lastFocusedWindowId = windowId;
});

// 浏览器是否处于 OS 焦点（失焦 = WINDOW_ID_NONE）。独立监听、不改动上面的镜像逻辑：
// 快捷键镜像刻意忽略失焦事件，而通知可见性判定需要区分“浏览器失焦 → 面板看不到”。
// 三态语义：null = SW 冷启动后焦点未知（尚未收到 onFocusChanged）。未知期间任务完成
// 通知必须保守按“未聚焦”处理（多弹不漏弹），避免误静默；冷启动查询补水见下方。
let _chromeWindowFocused = null;
chrome.windows?.onFocusChanged?.addListener?.((windowId) => {
  _chromeWindowFocused = windowId !== chrome.windows.WINDOW_ID_NONE;
});
// 冷启动补水：仅在未知时写入，避免覆盖已被事件更新的值；查询失败保持 null（保守弹）
// 记下补水 Promise：首次安装时 onFocusChanged / onActivated 从未触发，镜像一直是 null，
// 通知可见性判定必须等这两份补水完成后再读，否则会把“还没补水”误当成“未聚焦/无聚焦窗口”
// 保守弹通知（用户明明看着面板仍弹）——即“切换一次开关后才正常”的根因（切开关会触发焦点事件）。
const _focusSeed = Promise.resolve(
  chrome.windows?.getLastFocused?.()?.then?.((win) => {
    if (_chromeWindowFocused === null) _chromeWindowFocused = win?.focused === true;
  })
).catch(() => {});
// 启动补水：SW 被任意事件唤醒后尽快把当前窗口的活跃 tab 放进镜像，
// 下一次按键即可走同步路径
// （SW 终止/重载竞态下 tabs.query 可能不可用：跳过本次镜像补水）
const _windowSeed = (async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id) return;
    _activeTabByWindow.set(tab.windowId, tab.id);
    if (_lastFocusedWindowId == null) _lastFocusedWindowId = tab.windowId;
  } catch {
    /* 静默降级 */
  }
})();
// 可见性判定所需的内存镜像补水完成信号（focus + focusedWindow/tab 两份都 settle 后 resolve）
const _visibilityMirrorsReady = Promise.all([_focusSeed, _windowSeed]).catch(() => {});

// 快捷键是否真的被绑定（被其它扩展占用时 Chrome 会静默不绑，表现为“按了没反应”）
chrome.commands?.getAll?.().then((commands) => {
  const cmd = commands.find((c) => c.name === TOGGLE_SIDEPANEL_COMMAND);
  if (!cmd) return;
  if (cmd.shortcut) logger.debug('[Background] sidePanel shortcut:', cmd.shortcut);
  else logger.warn('[Background] sidePanel shortcut is not bound, set it at chrome://extensions/shortcuts');
}).catch(() => {});

/**
 * 当前活跃 tab id（同步，读内存镜像）。SW 刚被唤醒、镜像还没补水时返回 null。
 * @returns {number|null}
 */
function getActiveTabId() {
  if (_lastFocusedWindowId == null) return null;
  return _activeTabByWindow.get(_lastFocusedWindowId) ?? null;
}

/**
 * 当前 tab 上侧边栏是否可见（同步，供快捷键 toggle 使用）。
 * @param {{id:number, windowId:number}} tab
 */
function isSidePanelOpenOnTab(tab) {
  const entry = _openPanelsByWindow.get(tab.windowId);
  if (entry !== undefined) {
    // null = 全局面板（窗口内所有 tab 可见）；数字 = tab 专属面板（仅该 tab 可见）
    return entry === null || entry === tab.id;
  }
  // 有事件能力但没有该窗口的记录 → 该窗口确实没打开面板
  return !_hasPanelOpenEvents && _legacyPanelOpen;
}

/**
 * 关闭 windowId 窗口上当前可见的侧边栏。
 * Chrome 141+ 用 sidePanel.close()：不需要跨上下文消息，也不会连带关掉别的窗口；
 * 旧版本退化为通知面板页 window.close()（会销毁面板实例，属兜底行为）。
 * @param {number} windowId
 * @param {number|null} tabId tab 专属面板才传；全局面板必须只传 windowId
 */
function closeSidePanelInWindow(windowId, tabId = null) {
  /** 最后兜底：通知面板页自己 window.close()（旧版 Chrome 或 close() 双路径都失败） */
  const notifySelfClose = (msg) => {
    logger.warn('[Background] close sidePanel failed, fallback to panel self-close:', msg);
    chrome.runtime.sendMessage({ type: 'CLOSE_SIDEPANEL' }).catch(() => {});
  };
  if (!chrome.sidePanel?.close) {
    chrome.runtime.sendMessage({ type: 'CLOSE_SIDEPANEL' }).catch((e) => {
      logger.warn('[Background] send CLOSE_SIDEPANEL failed:', e?.message);
    });
    return;
  }
  const options = typeof tabId === 'number' ? { tabId } : { windowId };
  chrome.sidePanel.close(options).then(() => {
    _openPanelsByWindow.delete(windowId);
  }).catch((e) => {
    if (typeof tabId !== 'number') return notifySelfClose(e?.message);
    // Chrome 141-144：该窗口当前只有全局面板时 close({tabId}) 会 reject，
    // 退回「按窗口关闭」——windowId 一定关得掉，否则就是只能开不能关
    chrome.sidePanel.close({ windowId }).then(() => {
      _openPanelsByWindow.delete(windowId);
    }).catch((e2) => notifySelfClose(e2?.message));
  });
}

/**
 * 按键后异步校准面板状态镜像。getContexts 只能回答「有没有面板开着」（其 windowId
 * 实测为 -1，无法归到具体窗口），所以：
 * - 没有任何面板 → 清空镜像（面板已被用户手动关掉等）
 * - 有面板 → 不动镜像（窗口归属以 onOpened/onClosed 与本次 open 的写值为准，
 *   清空重建反而会把正确记录冲掉，导致下次按键误判为「未打开」而关不掉）
 */
function refreshPanelState() {
  setTimeout(() => {
    chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] }).then((contexts) => {
      if (contexts.length === 0) _openPanelsByWindow.clear();
    }).catch(() => {});
  }, 300);
}

/**
 * 在当前 tab 上打开或关闭侧边栏（必须在手势的同步栈内调用）。
 * @param {{id:number, windowId:number}} tab
 */
function toggleSidePanelOnTab(tab) {
  // 全局模式一律用 windowId 开/关：此时 open({tabId}) 打开的其实是全局面板，
  // onOpened 可能不带 tabId，且 Chrome 141-144 对「仅有全局面板时 close({tabId})」
  // 会 reject —— 这正是「能开不能关」的原因。
  const byWindow = _sidePanelScope === 'global';
  if (isSidePanelOpenOnTab(tab)) {
    logger.debug('[Background] command: close sidePanel on tab', tab.id, tab.windowId);
    const entry = _openPanelsByWindow.get(tab.windowId);
    closeSidePanelInWindow(tab.windowId, byWindow || entry === null ? null : tab.id);
    return;
  }
  logger.debug('[Background] command: open sidePanel on tab', tab.id, tab.windowId);
  bindSidePanelToTab(tab.id);
  const options = byWindow ? { windowId: tab.windowId } : { tabId: tab.id };
  // 成功后同步镜像：不依赖 sidePanel.onOpened（Chrome <141 没有该事件），
  // 否则下一次按键会把「已打开」误判为「未打开」，表现为关不掉
  chrome.sidePanel?.open?.(options).then(() => {
    _openPanelsByWindow.set(tab.windowId, byWindow ? null : tab.id);
  }).catch((e) => {
    logger.warn('[Background] open sidePanel failed:', e?.message);
  });
}

/**
 * 冷启动兜底：SW 刚被快捷键唤醒，镜像还没补水，同步拿不到 tabId。
 * - 全局模式：可对「当前窗口」同步 open()（WINDOW_ID_CURRENT 由 Chrome 解析成具体
 *   窗口，已打开时是 no-op），手势不丢；再用启动快照把“本来就已打开”的情况异步关掉。
 * - 标签页绑定模式：open() 必须带 tabId 才是 tab 专属面板，只能异步取 tab —— 此时
 *   手势大概率已失效（open 会报 user gesture 错误），仅把 tab 记进镜像让下次按键生效。
 */
function toggleSidePanelColdStart() {
  if (_sidePanelScope === 'global') {
    logger.debug('[Background] command: cold start, open sidePanel on current window');
    chrome.sidePanel?.open?.({ windowId: chrome.windows.WINDOW_ID_CURRENT }).catch((e) => {
      logger.warn('[Background] open sidePanel failed:', e?.message);
    });
    // 用启动快照（表达 open() 之前的状态）判断本次按键是「开」还是「关」。
    // 快照的 windowId 是 -1，无法判断面板在哪个窗口，只能判断“有没有面板开着”：
    // 有 → 说明本来就已经打开（本次 open 是 no-op），用户意图是关闭当前窗口的面板。
    _startupPanelProbe.then((contexts) => {
      const wasOpen = contexts?.length > 0;
      chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => {
        if (!tab?.id) return;
        _activeTabByWindow.set(tab.windowId, tab.id);
        if (_lastFocusedWindowId == null) _lastFocusedWindowId = tab.windowId;
        if (wasOpen) {
          // 关闭不需要手势，可以放在异步里；开别的窗口的面板不动
          closeSidePanelInWindow(tab.windowId, null);
          return;
        }
        // 本来没打开 → 上面的同步 open() 已生效，把状态记进镜像，下次按键才能关
        _openPanelsByWindow.set(tab.windowId, null);
      }).catch(() => {});
    }).catch(() => {});
    return;
  }
  chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (!tab?.id) return;
    _activeTabByWindow.set(tab.windowId, tab.id);
    _lastFocusedWindowId = tab.windowId;
    toggleSidePanelOnTab(tab);
  });
}

/**
 * 点击通知后打开/聚焦侧边栏（chrome.notifications.onClicked 用户手势上下文内调用）。
 * 复用快捷键的同步镜像 + 同一条 open 路径：能做多少做多少，失败静默降级为仅聚焦窗口。
 */
function ensureSidePanelVisibleFromGesture() {
  const focusWindow = (windowId) => {
    if (typeof windowId !== 'number') return;
    chrome.windows?.update?.(windowId, { focused: true })?.catch?.(() => {});
  };
  const windowId = _lastFocusedWindowId;
  if (windowId == null) {
    // 冷启动（镜像未补水）：只能对“当前窗口”尽力 open；失败即静默降级
    chrome.sidePanel?.open?.({ windowId: chrome.windows.WINDOW_ID_CURRENT })?.catch?.(() => {});
    chrome.windows?.getLastFocused?.()?.then?.((w) => focusWindow(w?.id))?.catch?.(() => {});
    return;
  }
  const entry = _openPanelsByWindow.get(windowId);
  if (entry !== undefined) {
    // 镜像热：该窗口记录过面板 → 聚焦窗口；tab 专属面板还需激活其宿主 tab 让面板重新可见
    focusWindow(windowId);
    if (typeof entry === 'number' && entry !== _activeTabByWindow.get(windowId)) {
      chrome.tabs?.update?.(entry, { active: true })?.catch?.(() => {});
    }
    return;
  }
  // 该窗口没有面板记录：按当前作用域在同一条同步栈内 open（保留手势），失败仅聚焦
  const byWindow = _sidePanelScope === 'global';
  const activeTabId = _activeTabByWindow.get(windowId) ?? null;
  if (byWindow || activeTabId == null) {
    chrome.sidePanel?.open?.({ windowId })?.then?.(() => {
      _openPanelsByWindow.set(windowId, byWindow ? null : activeTabId);
    })?.catch?.(() => focusWindow(windowId));
    return;
  }
  bindSidePanelToTab(activeTabId, { group: false });
  chrome.sidePanel?.open?.({ tabId: activeTabId })?.then?.(() => {
    _openPanelsByWindow.set(windowId, activeTabId);
  })?.catch?.(() => focusWindow(windowId));
}

// ==================== 语音输入（页面焦点快捷键通道） ====================

/**
 * 页面焦点下按 Alt+V：
 * - 面板已开（镜像热）→ 直接转发 VOICE_TOGGLE，由面板自己 toggle（保留焦点与草稿上下文）；
 * - 面板未开 → 写一次性标记 pendingVoiceStart，再在同一同步栈内打开面板（保住用户手势），
 *   面板初始化时消费标记并自动开始录音。
 *
 * 注：这里刻意不用 chrome.action.click()（那会走 onClicked 的 toggle 语义，面板已开时反而关掉面板），
 * 而是复用 ensureSidePanelVisibleFromGesture 的「只开不关」路径。
 */
function handleVoiceToggleFromPage() {
  const mirrorOpen = _openPanelsByWindow.size > 0;
  if (mirrorOpen) {
    chrome.runtime.sendMessage({ type: 'VOICE_TOGGLE' }).catch(() => {});
    return;
  }
  // 先落标记（不 await，避免打断手势）；面板起来时自己读取，
  // 超过 15s（由面板判定）的陈旧标记会被忽略，避免下次开面板无故开录
  try {
    chrome.storage.session?.set?.({ pendingVoiceStart: Date.now() })?.catch?.(() => {});
  } catch { /* 旧版 Chrome 无 storage.session：退化为仅打开面板 */ }
  ensureSidePanelVisibleFromGesture();
}

// ==================== 语音输入（流式会话 port） ====================
//
// 面板 ↔ background 协议（port 名固定为 'asr'）：
//   start  面板→bg {type:'start', language}             → 开 WS 并转发 ready
//          面板→bg {type:'audio', data: base64(PCM16)}  → 转二进制帧下发
//          面板→bg {type:'stop'|'cancel'}
//   bg→面板  {type:'ready'|'partial'|'endpoint'|'final'|'error'|'closed'}
//
// 为什么绕一层：token 只存在 background；面板拿不到，也不应该拿。
function attachAsrPort(port) {
  let session = null;
  let disposed = false;

  const post = (msg) => {
    if (disposed) return;
    try { port.postMessage(msg); } catch { /* 面板已关：忽略 */ }
  };

  port.onDisconnect.addListener(() => {
    disposed = true;
    // 未走 stop 就断开（关面板/切标签页）→ cancel，代理端会释放会话
    try { session?.cancel(); } catch { /* 忽略 */ }
    session = null;
  });

  port.onMessage.addListener(async (msg) => {
    if (disposed || !msg || typeof msg.type !== 'string') return;

    if (msg.type === 'start') {
      if (session) {
        post({ type: 'error', code: 'busy', error: 'voice session already started' });
        return;
      }
      try {
        session = await openAsrSession({
          language: msg.language || 'auto',
          onEvent: (evt) => {
            post(evt);
            if (evt && (evt.type === 'final' || evt.type === 'closed' || evt.type === 'error')) {
              session = null;
            }
          },
        });
        if (disposed) { session.cancel(); session = null; return; }
        session.sendStart();
      } catch (err) {
        session = null;
        post({ type: 'error', code: 'connect_failed', error: err?.message || String(err) });
      }
      return;
    }

    if (msg.type === 'audio') {
      if (!session || typeof msg.data !== 'string') return;
      try { session.sendPcm(base64ToUint8(msg.data)); } catch { /* 忽略坏帧 */ }
      return;
    }

    if (msg.type === 'stop') {
      try { session?.stop(); } catch { /* 忽略 */ }
      return;
    }

    if (msg.type === 'cancel') {
      try { session?.cancel(); } catch { /* 忽略 */ }
      session = null;
    }
  });
}

chrome.runtime?.onConnect?.addListener?.((port) => {
  if (port?.name === 'asr') attachAsrPort(port);
});

// 桌面通知接线：可见性判定（按发起实例身份）+ 通知中心（创建 / 点击 / 清理）
initPanelVisibility({
  // 三态焦点：null（未知）按未聚焦处理 → 可见性判定保守弹通知（宁可多弹不漏弹）
  isBrowserFocused: () => _chromeWindowFocused === true,
  getFocusedWindowId: () => _lastFocusedWindowId,
  getActiveTabId: (windowId) => _activeTabByWindow.get(windowId) ?? null,
  getScope: () => _sidePanelScope,
});
initNotifier({
  // 冷启动竞态修复：判定前 await 一次启动补水完成，让首次安装后的第一个任务也能读到
  // 真实焦点态（而非尚未补水、被同步读到 null 而保守误判“不可见”→明明看着面板仍弹通知）。
  // 补水后仍是 null（真·失焦 / 无聚焦窗口）时才按不可见处理，保留“宁可多弹不漏弹”语义。
  isPanelVisible: async (sessionId, snapshot) => {
    await _visibilityMirrorsReady;
    return isPanelVisibleToUser(sessionId, snapshot);
  },
  revealPanel: ensureSidePanelVisibleFromGesture,
});

chrome.commands?.onCommand?.addListener((command) => {
  if (command !== TOGGLE_SIDEPANEL_COMMAND) return;
  try {
    // 脱离窗口存在时，快捷键聚焦到脱离窗口而非操作侧边栏
    if (_detachWindowId) {
      try {
        chrome.windows.update(_detachWindowId, { focused: true }).catch(() => {
          _detachWindowId = null;
          chrome.storage.local.remove('_detachWindowId').catch(() => {});
        });
      } catch {
        _detachWindowId = null;
        chrome.storage.local.remove('_detachWindowId').catch(() => {});
      }
      return;
    }
    // 同步路径：镜像里有目标 tab，判断与 open()/close() 全在手势栈内完成
    const tabId = getActiveTabId();
    logger.debug('[Background] toggle: scope=%s focusedWindow=%s tab=%s panels=%s events=%s close=%s',
      _sidePanelScope, _lastFocusedWindowId, tabId, JSON.stringify([..._openPanelsByWindow]),
      _hasPanelOpenEvents, !!chrome.sidePanel?.close);
    if (tabId != null) {
      toggleSidePanelOnTab({ id: tabId, windowId: _lastFocusedWindowId });
    } else {
      toggleSidePanelColdStart();
    }
    refreshPanelState();
  } catch (e) {
    logger.warn('[Background] toggle sidePanel exception:', e?.message);
  }
});

// ==================== 消息路由表 ====================
//
// 所有消息类型通过 if-chain 分发（非 switch），按频率排序：
//
// | 消息类型                      | 来源        | 用途                       | 异步 |
// |-------------------------------|-------------|---------------------------|------|
// | CANCEL_REACT                  | side_panel  | 取消 ReAct 循环             | 否   |
// | TERMINATE_COMMAND             | side_panel  | 终止命令（不取消 ReAct）     | 否   |
// | RELOAD_MCP_TOOLS              | side_panel  | 强制重载 MCP 工具列表        | 是   |
// | RELOAD_RAG_TOOLS              | options     | 强制重载 RAG 知识库工具      | 是   |
// | RAG_LIST_COLLECTIONS          | side_panel  | 获取知识库列表（@选择器）    | 是   |
// | RAG_SEARCH                    | side_panel  | 知识库检索（@引用发送）      | 是   |
// | GET_MCP_TOOLS                 | side_panel  | 获取 MCP 工具（30s 缓存）    | 是   |
// | GET_AGENT_SKILL_PROMPTS       | side_panel  | 获取 Skill Prompt（60s 缓存）| 是   |
// | GET_SKILL_LIST                | side_panel  | 获取 Skill 列表             | 是   |
// | GET_PROJECT_CONTEXT           | side_panel  | 项目级资产上下文（会话工作目录）| 是   |
// | GET_PROJECT_TEMPLATE          | side_panel  | 新建项目资产模板             | 是   |
// | PROJECT_INIT                  | side_panel  | 初始化 .ai-helper 模板目录    | 是   |
// | PROJECT_ASSET_SAVE            | side_panel  | 保存项目资产                 | 是   |
// | PROJECT_ASSET_DUPLICATE       | side_panel  | 复制项目资产（技能连目录）    | 是   |
// | PROJECT_ASSET_DELETE          | side_panel  | 删除项目资产                 | 是   |
// | PROJECT_ASSET_TOGGLE          | side_panel  | 启用/停用项目资产            | 是   |
// | PROJECT_RELOAD                | side_panel  | 清空项目资产缓存             | 是   |
// | PROJECT_SKILL_COPY            | side_panel  | 全局技能复制为项目技能       | 是   |
// | PROJECT_SKILL_IMPORT          | side_panel  | 本地 Zip 导入为项目技能      | 是   |
// | GET_PROJECT_COMMIT_PROMPT     | side_panel  | 项目级提交信息规则（会话工作目录）| 是 |
// | PROJECT_COMMIT_PROMPT_SAVE    | side_panel  | 保存项目级提交信息规则       | 是   |
// | PROJECT_COMMIT_PROMPT_CLEAR   | side_panel  | 清除项目级提交信息规则       | 是   |
// | CAPTURE_TAB                   | side_panel  | 截取可见标签页              | 是   |
// | CAPTURE_TAB_FROM_PAGE         | content     | 页面快捷键触发全屏截图       | 是   |
// | CAPTURE_REGION_FROM_PAGE      | content     | 页面快捷键触发区域截图       | 是   |
// | CALL_API                      | side_panel  | 主 API 调用入口             | 否   |
// | GET_SESSION                   | side_panel  | 获取当前模型配置            | 是   |
// | GET_CHAT_CONFIG               | side_panel  | 获取聊天完整配置            | 是   |
// | OPEN_OPTIONS_PAGE             | side_panel  | 打开配置页面                | 否   |
// | DETACH_SIDEPANEL              | side_panel  | 脱离为独立窗口              | 是   |
// | ATTACH_SIDEPANEL              | side_panel  | 回归侧边栏                  | 是   |
// | SELECTION_TOOLBAR_ACTION      | content     | 划词工具栏操作（ai-search/explain/translate/summary）| 否 |
// | SIDEPANEL_POPUP_ASK           | side_panel  | 划词浮层解答（单次轻量调用，不进会话）        | 否 |
// | SIDEPANEL_POPUP_TOOL_ASK      | side_panel  | 划词浮层问答（带工具 ReAct）               | 否   |
// | FILL_SIDEPANEL_INPUT          | content     | 追问：填充输入框             | 否   |
// | ADD_SELECTION_TO_CONVERSATION | content     | 划词「添加到对话」：挂到输入框引用（不发送）| 否 |
// | DIRECT_SEND                   | content     | 追问：直接发送文本           | 否   |
// | GENERATE_PDF                  | content     | CDP 生成 PDF               | 是   |
// | TRIGGER_AGENT_HEALTH_CHECK    | side_panel  | 手动触发 Agent 健康检查      | 否   |
// | AGENT_CONNECTION_CHANGED      | options     | Agent 配对状态变更通知       | 否   |
// | OPTIONS_PAGE_OPEN             | options     | 配置页面已打开，触发全量心跳  | 否   |
// | OPTIONS_PAGE_CLOSED           | options     | 配置页面已关闭，仅维护活跃代理 | 否   |
// | OPEN_LOCAL_PROTOTYPE          | side_panel  | 本地浏览器打开原型文件        | 是   |
// | DELETE_LOCAL_PROTOTYPE        | side_panel  | 删除本地原型文件             | 是   |
// | COMPACT_CONTEXT_SUMMARY       | side_panel  | 手动压缩上下文摘要生成       | 是   |
// | INJECT_MESSAGE                | side_panel  | 见缝插针：插话并入运行中任务 | 否   |
// | ASR_GET_STATUS                | side_panel  | 语音识别状态（10s 缓存）     | 是   |
// | ASR_TRANSCRIBE                | side_panel  | 整段录音转写（WAV base64）   | 是   |
// | ASR_RESET_STATUS              | options     | 清空语音状态缓存（装完/改配置）| 否   |
// | VOICE_TOGGLE_FROM_PAGE        | content     | 页面快捷键触发语音输入       | 否   |
//
// ==================== 消息监听 ====================

/**
 * 汇总 executionLog 中各次 API 调用的 token 消耗，供浮层单轮展示
 * 返回与 API usage 同口径的对象，前端统一归一化
 * @param {Array} executionLog
 * @returns {{ prompt_tokens: number, completion_tokens: number, total_tokens: number } | null}
 */
function summarizeExecutionLogTokenUsage(executionLog) {
  if (!Array.isArray(executionLog) || executionLog.length === 0) return null;
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let hasData = false;
  for (const entry of executionLog) {
    const usage = entry?.apiResponse?.tokenUsage;
    if (!usage) continue;
    hasData = true;
    promptTokens += usage.prompt_tokens || 0;
    completionTokens += usage.completion_tokens || 0;
    totalTokens += usage.total_tokens || ((usage.prompt_tokens || 0) + (usage.completion_tokens || 0));
  }
  return hasData ? { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: totalTokens } : null;
}

chrome.runtime?.onMessage?.addListener?.((message, sender, sendResponse) => {
  if (message.type === 'IFRAME_SELECTION') {
    const tabId = sender.tab?.id;
    if (tabId) {
      chrome.tabs.sendMessage(tabId, {
        type: 'IFRAME_SELECTION',
        text: message.text,
        x: message.x,
        y: message.y
      }, { frameId: 0 }).catch(() => {});
    }
    return false;
  }

  if (message.type === 'IFRAME_CLICK_DISMISS') {
    const tabId = sender.tab?.id;
    if (tabId) {
      chrome.tabs.sendMessage(tabId, { type: 'IFRAME_CLICK_DISMISS' }).catch(() => {});
    }
    return false;
  }

  if (message.type === 'IFRAME_SELECTION_CLEAR') {
    const tabId = sender.tab?.id;
    if (tabId) {
      chrome.tabs.sendMessage(tabId, { type: 'IFRAME_SELECTION_CLEAR' }).catch(() => {});
    }
    return false;
  }

  if (message.type === 'CANCEL_REACT') {
    const { tabId, sessionId } = message;
    // 优先使用 sessionId，兼容旧版 tabId
    if (sessionId) {
      cancelReactLoop(sessionId);
      cancelRunningAgentCommands(sessionId);  // 关闭正在运行的命令 WebSocket + 杀进程
    } else {
      cancelReactLoop(tabId);
    }
    return false;
  }

  // 生成会话上下文压缩摘要（用户手动触发或发送前阈值自动触发），成功后按需沉淀长期记忆
  if (message.type === 'COMPACT_CONTEXT_SUMMARY') {
    const { material, model, sessionId, persistSummaryToMemory, memoryId, compressedCount, revision, timeoutMs, maxAttempts } = message;
    generateCompactionSummary({ material, model, sessionId, timeoutMs, maxAttempts })
      .then(async result => {
        if (result.success && persistSummaryToMemory !== false) {
          // 沉淀失败不影响已生成的摘要（persistCompactionSummary 内部已吞异常）
          const persisted = await persistCompactionSummary({
            summary: result.summary,
            sessionId,
            memoryId: memoryId || null,
            compressedCount,
            revision,
          });
          result.memoryId = persisted.memoryId;
        }
        sendResponse(result);
      })
      .catch(err => {
        logger.warn('[Background] COMPACT_CONTEXT_SUMMARY failed:', err);
        sendResponse({ success: false, error: err?.message || 'unknown' });
      });
    return true;  // 异步响应
  }

  // 查询指定会话是否存在可恢复的 ReAct checkpoint
  // 前端加载会话时调用，用于决定是否展示"继续执行"按钮
  if (message.type === 'GET_CHECKPOINT') {
    const { sessionId } = message;
    if (!sessionId) {
      sendResponse({ exists: false, running: false });
      return false;
    }
    // running=true 表示会话此刻真在跑（面板发起的调用 / 自动续跑 / 定时任务）。
    // 面板自己只认本地发起的调用，后台/别的实例发起的只能由后台统一判定，
    // 否则执行期间打开会话会被误判成「任务被中断」并弹出「继续执行」卡片。
    // existsOnly：调用方只问「在不在」（如每条 resumable 消息的按钮校验），
    // 不能为一句布尔值把 MB 级现场读进内存 —— 长任务期间反复切会话会把 SW 顶爆
    if (message.existsOnly === true) {
      checkReactCheckpointExists(sessionId).then((exists) => {
        sendResponse({ exists, running: false });
      }).catch(() => {
        sendResponse({ exists: false, running: false });
      });
      return true;  // 异步 sendResponse：必须返回 true 保持消息通道
    }
    isScheduledSessionRunning(sessionId).then(async (scheduledRunning) => {
      const running = scheduledRunning
        || activeReactLoops.has(sessionId)
        || !!getActiveCallMap()[sessionId];
      const cp = await getReactCheckpoint(sessionId);
      if (!cp) {
        sendResponse({ exists: false, running });
        return;
      }
      sendResponse({
        exists: true,
        running,
        checkpoint: {
          iteration: cp.iteration,
          interruptedReason: cp.interruptedReason,
          updatedAt: cp.updatedAt,
          messageCount: cp.currentMessages?.length || 0,
          subtaskPlan: cp.subtaskPlan ? { subtaskCount: cp.subtaskPlan.subtasks?.length || 0 } : null,
        }
      });
    }).catch(err => {
      logger.warn('[Background] GET_CHECKPOINT query failed:', err);
      sendResponse({ exists: false, running: false });
    });
    return true;  // 异步响应
  }

  // 删除指定会话的 checkpoint（用户主动放弃恢复时调用）
  if (message.type === 'DELETE_CHECKPOINT') {
    const { sessionId } = message;
    if (sessionId) {
      deleteReactCheckpoint(sessionId).then(ok => {
        sendResponse({ success: ok });
      }).catch(err => {
        logger.warn('[Background] DELETE_CHECKPOINT failed:', err);
        sendResponse({ success: false });
      });
    } else {
      sendResponse({ success: false });
    }
    return true;
  }

  // 查询指定会话是否有正在运行的 ReAct 循环
  // 面板侧用它决定两件事：① 能否把手动插话投递给当前任务；② 启动时能不能安全地接力排队任务
  // （面板刚打开时自身的 generatingSessionIds 是空的，与后台真实状态可能不一致，必须以后台为准）
  if (message.type === 'QUERY_SESSION_RUNNING') {
    const { sessionId } = message;
    // 会话 → 当前活跃 callId：面板 reattach 用它在正确的 callId 上重新挂监听，
    // 否则 STREAM_* 会被 myCallId 过滤丢弃（任务在后台跑、会话区却无输出）
    const activeCallIds = getActiveCallMap();
    sendResponse({
      // running 要覆盖「没有 tool 的 callApiNonStream 调用」（只有 call 登记、没有 ReAct 循环），
      // 否则面板/队列会以为会话空闲，撞上后台正在跑的任务
      running: !!(sessionId && (activeReactLoops.has(sessionId) || activeCallIds[sessionId])),
      activeSessionIds: Array.from(activeReactLoops),
      activeCallIds,
    });
    return false;
  }

  // ===== 目标模式（Goal）：会话级状态通道 =====
  // 面板只表达意图，状态迁移全部由后台执行（引擎是权威）——
  // 否则多个面板实例各自维护一份，最终会和引擎里的 goalState 走样。
  if (message.type === 'GET_GOAL') {
    const { sessionId } = message;
    if (!sessionId) {
      sendResponse({ goal: null });
      return false;
    }
    getGoal(sessionId).then(goal => {
      sendResponse({ goal });
    }).catch(err => {
      logger.warn('[Background] GET_GOAL failed:', err?.message);
      sendResponse({ goal: null });
    });
    return true;
  }

  // 目标指令：set / constraint / pause / resume / clear
  // goal 模式关闭时一律拒绝——避免「开关说关了但后台还能建目标」的谎话
  if (message.type === 'SET_GOAL') {
    const { sessionId, action } = message;
    if (!sessionId) {
      sendResponse({ success: false, goal: null });
      return false;
    }
    // 只回包一次：早期的写法在 disabled 分支里先 sendResponse 再 return null，
    // 链上下一个 then 会拿 null 再发一次（action 丢失 + 每次都刷 message port closed）。
    getStoredConfig().then(async (cfg) => {
      if (cfg?.reactConfig?.goal?.enabled === false) return { disabled: true };
      // 设置页的预算只作为「新建目标时的快照」注入：面板不需要知道这两个键，
      // 也不让一次改设置把正在跑的目标预算换掉（累加语义只增约束，不动预算）
      const goalCfg = cfg?.reactConfig?.goal || {};
      const cmd = { ...message };
      if (cmd.turnBudget === undefined && Number.isFinite(goalCfg.turnBudget)) {
        cmd.turnBudget = goalCfg.turnBudget;
      }
      if (cmd.timeBudgetMs === undefined && Number.isFinite(goalCfg.timeBudgetMs)) {
        cmd.timeBudgetMs = goalCfg.timeBudgetMs;
      }
      const goal = await applyGoalCommand(sessionId, cmd);
      // 目标一旦不再自动推进，就当场收回本次运行的放行授权。
      // 撤销若只写在引擎的 finally 里，一次 run 可能还要跑几十分钟——
      // 用户点了「暂停 / 清除 / 撤销放行」之后，agent_exec 灰名单命令仍会静默 auto-pass。
      if (goal && !goalIsRunning(goal)) revokeTaskLoopApproval(sessionId);
      return { goal };
    }).then((res) => {
      if (res?.disabled) {
        sendResponse({ success: false, goal: null, disabled: true, action: action || 'set' });
        return;
      }
      sendResponse({ success: !!res?.goal, goal: res?.goal || null, action: action || 'set' });
    }).catch(err => {
      logger.warn('[Background] SET_GOAL failed:', err?.message);
      sendResponse({ success: false, goal: null });
    });
    return true;
  }

  // 会话被删除：清掉它的目标镜像。面板只删 IndexedDB 里的会话，而 goal 的权威在这层——
  // 不接这一手，sessionGoals 里会按已经查不到的 sessionId 永久留着孤儿条目。
  if (message.type === 'DROP_GOAL') {
    const { sessionId } = message;
    if (!sessionId) {
      sendResponse({ success: false });
      return false;
    }
    removeGoal(sessionId).then(() => {
      sendResponse({ success: true });
    }).catch(err => {
      logger.warn('[Background] DROP_GOAL failed:', err?.message);
      sendResponse({ success: false });
    });
    return true;
  }

  // ==================== 语音输入（本地 STT） ====================

  // 语音识别状态：侧边栏用它决定 🎤 按钮是否出现（依赖 × 模型 × 用户开关三分离）
  if (message.type === 'ASR_GET_STATUS') {
    getAsrStatus({ force: message.force === true })
      .then((status) => sendResponse({ success: true, status }))
      .catch((err) => sendResponse({ success: false, error: err?.message || String(err) }));
    return true;
  }

  // 整段转写（M1 闭环）：面板传 WAV base64 → 代理端 VAD 切段 + SenseVoice 定稿
  if (message.type === 'ASR_TRANSCRIBE') {
    transcribeWavBase64(message.audio, { language: message.language, timeoutMs: message.timeoutMs })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ success: false, error: err?.message || String(err) }));
    return true;
  }

  // 状态缓存失效：配置页改完配置/装完依赖后调用，保证面板下次拉取是最新值
  if (message.type === 'ASR_RESET_STATUS') {
    clearAsrStatusCache();
    // 光清缓存不够：侧边栏开着时它不会重新拉，配完依赖 / 开完总开关回去 🎤 还是不出现
    // （面板里那条 ASR_STATUS_CHANGED 监听否则永远等不到消息）。
    try {
      chrome.runtime.sendMessage({ type: 'ASR_STATUS_CHANGED' }).catch?.(() => {});
    } catch { /* 没有接收方：忽略 */ }
    sendResponse({ success: true });
    return false;
  }

  // 页面焦点下的语音快捷键：面板已开 → 直接转发 toggle；未开 → 写一次性标记并打开面板
  if (message.type === 'VOICE_TOGGLE_FROM_PAGE') {
    handleVoiceToggleFromPage();
    sendResponse({ success: true });
    return false;
  }

  // 见缝插针（steer）：把排队条目并入**正在运行**的任务。
  // 两段式提交的第一段 —— accepted 只表示“已收进缓冲”，不代表已注入；
  // 真正的凭据是 react-loop 在迭代边界回的 INJECT_ABSORBED。
  // 没有运行中的循环必须当场拒绝，否则条目会挂在 injecting 上白等 15s 才回退。
  if (message.type === 'INJECT_MESSAGE') {
    const { sessionId, itemId, text } = message;
    if (!sessionId || !itemId) {
      sendResponse({ accepted: false, reason: 'missing_fields' });
      return false;
    }
    if (!activeReactLoops.has(sessionId)) {
      sendResponse({ accepted: false, reason: 'no_running_task' });
      return false;
    }
    const res = enqueueInjection(sessionId, { itemId, text });
    sendResponse(res.ok
      ? { accepted: true, pending: res.pending, duplicate: !!res.duplicate }
      : { accepted: false, reason: res.error });
    return false;
  }

  // 从 checkpoint 恢复 ReAct 循环
  // 与 CALL_API 类似的消息流，但使用 checkpoint 中的 currentMessages 作为初始消息
  if (message.type === 'RESUME_REACT') {
    const { sessionId, callId: resumeCallId, userGuidance = '' } = message;
    if (!sessionId) {
      sendResponse({ error: t('bg.missingSessionId') });
      return false;
    }

    logger.debug('[Background] recei to  RESUME_REACT,sessionId:', sessionId, 'userGuidance:', userGuidance ? `"${userGuidance.substring(0, 50)}..."` : '( no )');

    // 如果旧任务仍在运行（页面刷新后 SW 中的 reactLoop 可能还在），
    // 先取消旧任务，避免两个 reactLoop 同时运行导致状态冲突
    const cancelOldTask = activeReactLoops.has(sessionId);

    const doResume = () => {
      // 重置 API 调用计数器（恢复视为新的一轮 API 调用起点）
      resetDialogApiCallCount(sessionId);

      // 立即发送初始状态
      const initialStatus = {
        type: 'EXECUTION_STATUS_UPDATE',
        nodeName: t('bg.resumingFromCheckpoint'),
        status: 'processing',
        executionLog: [],
        sessionId,
      };
      if (resumeCallId) {
        initialStatus.callId = resumeCallId;
      }
      chrome.runtime.sendMessage(initialStatus).catch(() => {});

      // 关键：将 resumeCallId 传递给 resumeReactLoopFromCheckpoint，
      // 确保 reactLoop 内部的 StreamController 使用新的 callId 发送 STREAM_* 消息，
      // 与前端 listener 的 myCallId 匹配，否则流式消息会被过滤掉
      resumeReactLoopFromCheckpoint(sessionId, userGuidance, resumeCallId)
        .then(async result => {
        // checkpoint 不存在或恢复失败返回 null
        if (!result) {
          logger.warn('[Background] RESUME_REACT: not found checkpoint  or restore failed');
          // 收集诊断信息，帮助定位问题
          getReactCheckpoint(sessionId).then(cp => {
            logger.warn('[Background] RESUME_REACT: re-query checkpoint result:', cp ? 'exists' : 'not found');
          }).catch(() => {});
          sendStreamMessage(sessionId, {
            type: 'API_ERROR',
            sessionId,
            callId: resumeCallId,
            error: t('bg.checkpointNotFound'),
            executionLog: [],
            resumed: true,
          });
          return;
        }
        logger.debug('[Background] RESUME_REACT complete,content length:', result.content?.length);
        const truncatedLog = truncateLogForMessage(result.executionLog);
        // 面板不在场（SW 重启后续跑，广播无人接收）→ 由后台写回；面板在场时门控直接跳过
        await persistCompletionWithoutPanel({
          sessionId,
          callId: resumeCallId,
          content: result.content || '',
          executionLog: truncatedLog,
          reflectionScore: result.reflectionScore,
          reasoningContent: result.reasoningContent || null,
          wasRevised: result.wasRevised || false,
          budgetEnded: result.budgetEnded === true,
        });
        sendStreamMessage(sessionId, {
          type: 'API_COMPLETE',
          sessionId,
          callId: resumeCallId,
          content: result.content || '',
          executionLog: truncatedLog,
          reflectionScore: result.reflectionScore,
          reasoningContent: result.reasoningContent || null,
          wasRevised: result.wasRevised || false,
          resumed: true,  // 标记为恢复的任务
          // 续跑后再次撞线同样软着陆：透传终态标记供面板维持「可续跑」入口
          budgetEnded: result.budgetEnded === true,
          exhaustedBy: result.exhaustedBy || null
        });
      })
      .catch(async error => {
        const isAborted = error.name === 'AbortError' || error.message === t('bg.requestCancelled') || error.message === t('bg.reactCancelled');
        logger.debug('[Background] RESUME_REACT failed:', isAborted ? '(usercancel)' : error.message);
        const errLog = error.executionLog || [];
        const truncatedErrLog = truncateLogForMessage(errLog);
        // 失败终态同样兜底（面板不在场时错误必须入会话，否则用户回来只见“什么都没发生”）
        await persistCompletionWithoutPanel({
          sessionId,
          callId: resumeCallId,
          error: error.message || t('bg.resumeFailed'),
          executionLog: truncatedErrLog,
        });
        sendStreamMessage(sessionId, {
          type: 'API_ERROR',
          sessionId,
          callId: resumeCallId,
          error: error.message || t('bg.resumeFailed'),
          executionLog: truncatedErrLog,
          resumed: true,
        });
      });
    };  // doResume 函数结束

    if (cancelOldTask) {
      logger.debug('[Background] RESUME_REACT: detectedoldtaskstill running , first cancel');
      cancelReactLoop(sessionId);
      cancelRunningAgentCommands(sessionId);
      // 给旧任务一点时间清理后再恢复
      setTimeout(doResume, 300);
    } else {
      doResume();
    }

    return false;  // 异步通过 sendMessage 回传结果
  }

  if (message.type === 'TERMINATE_COMMAND') {
    const { sessionId, mode } = message;
    // 终止当前会话正在运行的命令（不取消 ReAct 循环）
    if (sessionId) {
      cancelRunningAgentCommands(sessionId, mode || 'kill');
    }
    return false;
  }

  if (message.type === 'ABORT_CURRENT_TOOL') {
    const { sessionId } = message;
    // 终止当前工具的执行等待（不取消 ReAct 循环，不杀进程）
    const aborted = abortCurrentTool(sessionId);
    sendResponse({ success: aborted });
    return false;
  }

  if (message.type === 'RELOAD_MCP_TOOLS') {
    mcpToolsCache = null; // 强制刷新缓存
    loadMcpTools().then(count => {
      sendResponse({ success: true, count });
    }).catch(err => {
      sendResponse({ success: false, error: err.message });
    });
    return true;
  }

  if (message.type === 'RELOAD_RAG_TOOLS') {
    loadRagTools().then(count => {
      sendResponse({ success: true, count });
    }).catch(err => {
      sendResponse({ success: false, error: err.message });
    });
    return true;
  }

  if (message.type === 'RAG_LIST_COLLECTIONS') {
    // 侧边栏 @ 知识库选择器：获取知识库列表（含 documentCount/chunkCount 统计）
    AgentClient.ragListCollections().then(res => {
      if (res && res.success) {
        sendResponse({ success: true, collections: res.collections || [] });
      } else {
        sendResponse({ success: false, error: (res && res.error) || 'rag unavailable' });
      }
    }).catch(err => {
      sendResponse({ success: false, error: err.message });
    });
    return true;
  }

  if (message.type === 'RAG_SEARCH') {
    // 侧边栏 @ 知识库引用：发送消息前检索知识库
    AgentClient.ragSearch(message.params || {}).then(res => {
      if (res && res.success) {
        sendResponse({ success: true, results: res.results || [], hasContext: !!res.hasContext });
      } else {
        sendResponse({ success: false, error: (res && res.error) || 'rag unavailable' });
      }
    }).catch(err => {
      sendResponse({ success: false, error: err.message });
    });
    return true;
  }

  if (message.type === 'GET_MCP_TOOLS') {
    // 侧边栏加载动态工具时顺带刷新 RAG 工具（无需等待，失败静默）
    loadRagTools().catch(() => {});
    // 带缓存的重载：30 秒内复用上次结果，避免每次查询都向 Agent 发网络请求
    const now = Date.now();
    if (mcpToolsCache && (now - mcpToolsCache.loadedAt) < 30000) {
      logger.debug(`[Background] GET_MCP_TOOLS usingcache (${mcpToolsCache.tools.length} tool,${Math.round((now - mcpToolsCache.loadedAt) / 1000)}s  before )`);
      sendResponse({ success: true, tools: mcpToolsCache.tools });
      return true;
    }
    loadMcpTools().then(count => {
      const mcpTools = RAW_TOOLS
        .filter(t => t.id.startsWith('mcp_'))
        .map(t => {
          const meta = getMcpToolMetaById(t.id);
          return {
            id: t.id,
            name: meta?.toolName || t.function?.name || t.id,
            description: t.function?.description || '',
            category: t.category || 'mcp',
            execution: t.execution || 'background',
            parallelizable: t.parallelizable !== false,
            requiresConfirmation: t.requiresConfirmation || false,
            enabled: true,
            serverId: meta?.serverId || '',
            serverName: meta?.serverName || ''
          };
        });
      mcpToolsCache = { tools: mcpTools, loadedAt: Date.now() };
      logger.debug(`[Background] GET_MCP_TOOLS return ${mcpTools.length} tool ( reloads ${count} )`);
      sendResponse({ success: true, tools: mcpTools });
    }).catch(err => {
      sendResponse({ success: false, error: err.message });
    });
    return true;
  }

  if (message.type === 'GET_AGENT_SKILL_PROMPTS') {
    // 带缓存：60 秒内复用上次结果（未指定 skillNames 时）
    const now = Date.now();
    const skillNames = message.skillNames || null;
    // 如果指定了 skillNames，不使用缓存（因为过滤条件不同）
    if (!skillNames && skillPromptsCache && (now - skillPromptsCache.loadedAt) < 60000) {
      sendResponse({ success: true, prompts: skillPromptsCache.prompts });
      return true;
    }
    
    const fetchPrompts = skillNames && skillNames.length > 0
      ? AgentClient.getAgentSkillPromptsFiltered(skillNames, message.sessionId || null)
      : AgentClient.getAgentSkillPrompts();
    
    fetchPrompts.then(result => {
      const prompts = result.success ? (result.prompts || '') : '';
      // 仅全量请求时缓存（过滤请求不缓存）
      if (!skillNames) {
        skillPromptsCache = { prompts, loadedAt: Date.now() };
      }
      sendResponse({ success: true, prompts });
    }).catch(err => {
      sendResponse({ success: false, error: err.message });
    });
    return true;
  }

  if (message.type === 'GET_AGENT_SKILL_PROMPT') {
    // 获取单个 Agent Skill 的完整 Prompt 内容（供 side_panel 选择技能后直接注入用户消息）
    const name = message.name;
    if (!name) {
      sendResponse({ success: false, error: t('bg.missingSkillName') });
      return true;
    }
    AgentClient.getAgentSkillPrompt(name, message.sessionId).then(result => {
      sendResponse(result);
    }).catch(err => {
      sendResponse({ success: false, error: err.message });
    });
    return true;
  }

  if (message.type === 'GET_PROJECT_CONTEXT') {
    // 项目级资产：按会话解析工作目录，代理端优先返回 <workdir>/.ai-helper 下的内容
    // 不在后台做时间缓存：会话内切换工作目录后必须立即读到新项目的上下文，
    // 雷同请求的去重交给代理端基于 mtime 的缓存
    const sessionId = message.sessionId || null;
    AgentClient.getProjectContext(sessionId).then(result => {
      if (result?.success) {
        const data = { ...result };
        delete data.success;
        sendResponse({ success: true, ...data });
      } else {
        sendResponse({
          success: false,
          error: result?.error || t('bg.fetchFailed'),
          httpStatus: result?.httpStatus,
        });
      }
    }).catch(err => {
      sendResponse({ success: false, error: err.message });
    });
    return true;
  }

  if (message.type === 'GET_PROJECT_COMMIT_PROMPT') {
    // 项目级提交信息规则：按会话解析工作目录读取 .ai-helper/commit-message.md，
    // 文件不存在属于正常情况（跟随全局），不当作错误上报
    const sessionId = message.sessionId || null;
    AgentClient.getProjectCommitPrompt(sessionId).then(result => {
      if (result?.success) {
        const data = { ...result };
        delete data.success;
        sendResponse({ success: true, ...data });
      } else {
        sendResponse({
          success: false,
          error: result?.error || t('bg.fetchFailed'),
          httpStatus: result?.httpStatus,
        });
      }
    }).catch(err => {
      sendResponse({ success: false, error: err.message });
    });
    return true;
  }

  // 项目级资产写操作：直接返回代理端结果
  const projectMutationMap = {
    PROJECT_INIT: () => AgentClient.initProject(message.sessionId),
    PROJECT_ASSET_SAVE: () => AgentClient.saveProjectAsset(message.payload || {}, message.sessionId),
    PROJECT_ASSET_DUPLICATE: () => AgentClient.duplicateProjectAsset(message.payload || {}, message.sessionId),
    PROJECT_ASSET_DELETE: () => AgentClient.deleteProjectAsset(message.id, message.sessionId),
    PROJECT_ASSET_TOGGLE: () => AgentClient.toggleProjectAsset(message.id, message.enabled !== false, message.sessionId),
    PROJECT_RELOAD: () => AgentClient.reloadProjectAssets(message.sessionId),
    PROJECT_SKILL_COPY: () => AgentClient.copyGlobalSkillToProject(message.name, message.sessionId),
    PROJECT_SKILL_IMPORT: () => AgentClient.importProjectSkillFromZip(message.zipData, message.sessionId),
    PROJECT_COMMIT_PROMPT_SAVE: () => AgentClient.saveProjectCommitPrompt(message.content, message.sessionId),
    PROJECT_COMMIT_PROMPT_CLEAR: () => AgentClient.clearProjectCommitPrompt(message.sessionId),
  };
  if (projectMutationMap[message.type]) {
    projectMutationMap[message.type]().then(result => {
      // 项目技能可能被增删改：统一失效技能加载缓存（代理端每次读文件，清缓存后即生效）
      clearSkillLoadCache();
      sendResponse(result || { success: false, error: t('bg.fetchFailed') });
    }).catch(err => {
      sendResponse({ success: false, error: err.message });
    });
    return true;
  }

  if (message.type === 'GET_PROJECT_TEMPLATE') {
    AgentClient.getProjectTemplate(message.kind, message.slug, message.sessionId).then(result => {
      sendResponse(result || { success: false, error: t('bg.fetchFailed') });
    }).catch(err => {
      sendResponse({ success: false, error: err.message });
    });
    return true;
  }

  if (message.type === 'GET_SKILL_LIST') {
    // 获取技能列表（供 side_panel 技能选择器使用）
    AgentClient.getSkillList().then(result => {
      if (result?.success) {
        sendResponse({ success: true, skills: result.skills || [] });
      } else {
        sendResponse({ success: false, skills: [], error: result?.error || t('bg.fetchFailed') });
      }
    }).catch(err => {
      sendResponse({ success: false, skills: [], error: err.message });
    });
    return true;
  }
  
  if (message.type === 'CAPTURE_TAB') {
    chrome.tabs.captureVisibleTab(null, { format: 'jpeg', quality: 100 }, (dataUrl) => {
      if (chrome.runtime.lastError) {
        logger.error('[Background] screenshot failed:', chrome.runtime.lastError.message);
        sendResponse({ error: chrome.runtime.lastError.message });
      } else {
        sendResponse({ dataUrl });
      }
    });
    return true; // 异步响应
  }

  if (message.type === 'CAPTURE_TAB_FROM_PAGE') {
    chrome.tabs.captureVisibleTab(null, { format: 'jpeg', quality: 100 }, (dataUrl) => {
      if (chrome.runtime.lastError) {
        logger.error('[Background] pageshortcutscreenshot failed:', chrome.runtime.lastError.message);
      } else {
        chrome.runtime.sendMessage({ type: 'SCREENSHOT_RESULT', dataUrl, mode: 'full' }).catch(() => {});
      }
    });
    return true;
  }

  if (message.type === 'CAPTURE_REGION_FROM_PAGE') {
    const tabId = sender.tab?.id;
    if (!tabId) {
      return false;
    }
    chrome.tabs.sendMessage(tabId, { type: 'START_REGION_SELECTION' }, (rect) => {
      if (!rect) {
        return;
      }
      chrome.tabs.captureVisibleTab(null, { format: 'png' }, (dataUrl) => {
        if (chrome.runtime.lastError) {
          logger.error('[Background] region screenshot failed:', chrome.runtime.lastError.message);
        } else {
          chrome.runtime.sendMessage({ type: 'SCREENSHOT_RESULT', dataUrl, mode: 'region', rect }).catch(() => {});
        }
      });
    });
    return true;
  }
  
  if (message.type === 'CALL_API') {
    const { messages, model, useTools, tabId, apiParams, sessionId, imageApiBase, imageApiKey, agentId, agentToolIds, agentSkillIds, callId, forcedMcpServerIds, agentMcpExcludedServerIds } = message;

    // 记录本会话强制下发的 MCP 服务（/ 触发器手动指定），
    // 供澄清重筛、会话恢复等后续环节读取，避免强制工具被预筛选丢弃
    setSessionForcedMcpServers(sessionId, forcedMcpServerIds);

    // 将图片识别独立配置合并到 apiParams 中
    if (imageApiBase) {
      apiParams.imageApiBase = imageApiBase;
    }
    if (imageApiKey) {
      apiParams.imageApiKey = imageApiKey;
    }

    // 重置当前会话的 API 调用计数器
    resetDialogApiCallCount(sessionId);

    // 注意：不再在此处删除旧 checkpoint。
    // 原因：deleteReactCheckpoint 是异步的，可能与 reactLoop 内部的 saveCheckpointNow 产生竞态条件
    // （delete 在 save 之后执行，导致新保存的 checkpoint 被误删）。
    // saveCheckpointNow 使用 store.put()（覆盖写），会自动替换旧 checkpoint，无需预先删除。
    
    // 立即发送初始状态更新，避免用户在工具预筛选等前置步骤期间看不到任何反馈
    const initialStatus = {
      type: 'EXECUTION_STATUS_UPDATE',
      nodeName: t('bg.preparing'),
      status: 'processing',
      executionLog: []
    };
    if (sessionId) {
      initialStatus.sessionId = sessionId;
    }
    if (callId) {
      initialStatus.callId = callId;
    }
    chrome.runtime.sendMessage(initialStatus).catch(() => {});
    
    logger.debug('[Background] recei to  CALL_API message,sessionId:', sessionId, 'useTools:', useTools, 'tabId:', tabId, 'apiParams:', apiParams);
    
    const apiCall = useTools 
      ? (async () => {
          const tools = await getTools(agentToolIds, agentId, agentSkillIds, forcedMcpServerIds, agentMcpExcludedServerIds);

          // 工具开关打开但实际没有可用工具，跳过预筛选，直接普通对话
          if (tools.length === 0) {
            logger.debug('[Background] no available tools, skip pre-filter, direct normal conversation');
            return callApiNonStream(messages, model, apiParams, sessionId, {}, callId);
          }

          logger.debug(`[Background] get to  ${tools.length} tool`);

          // 检查工具预筛选开关
          const config = await getStoredConfig();
          const enableToolPreselect = config.reactConfig.enableToolPreselect;

          // 预筛选工具：通过前置规划调用减少不必要的工具传递
          let preselection;
          if (enableToolPreselect) {
            preselection = await preselectTools(messages, model, tools, apiParams, 1, null, sessionId || null);
          } else {
            logger.debug('[Background] toolpre-filterclosed,using alltool');
            preselection = {
              type: 'tools',
              tools,
              executionLog: []
            };
          }

          // 发送预筛选完成状态，让实时日志面板也能看到这个步骤
          if (preselection.executionLog.length > 0) {
            const statusUpdate = {
              type: 'EXECUTION_STATUS_UPDATE',
              nodeName: t('bg.toolPreselect'),
              status: 'success',
              executionLog: preselection.executionLog
            };
            if (sessionId) {
              statusUpdate.sessionId = sessionId;
            }
            if (callId) {
              statusUpdate.callId = callId;
            }
            logger.debug('[Background] sendpre-filterstateupdate:', statusUpdate);
            chrome.runtime.sendMessage(statusUpdate).then(() => {
              logger.debug('[Background] pre-filterstateupdatesend successful');
            }).catch(err => {
              logger.error('[Background] pre-filterstateupdatesend failed:', err);
            });
          }

          // 模型直接回答了，无需再调主力模型
          if (preselection.type === 'answer') {
            logger.debug('[Background] pre-filtermodeldirect answer,skip mainmodelcall with ');
            return { content: preselection.content, executionLog: preselection.executionLog };
          }

          const { tools: selectedToolsRaw, executionLog: preselectLog } = preselection;
          // 手动指定（/ 触发器）的 MCP 服务工具补回：预筛选可能将其丢弃
          const selectedTools = mergeForcedMcpTools(selectedToolsRaw, tools, forcedMcpServerIds);
          logger.debug(`[Background] after pre-filter ${selectedTools.length} tool`);
          logger.debug('[Background] pre-filter executionlog:', JSON.stringify(preselectLog).substring(0, 500));

          // 发送预筛选日志到 Side Panel，使其在流式输出过程中也能看到
          if (preselectLog.length > 0) {
            chrome.runtime.sendMessage({
              type: 'STREAM_PRESELECT',
              sessionId: sessionId,
              callId: callId,
              preselectLog: preselectLog
            }).catch(() => {});
          }

          // 自动预加载长期记忆：检查 messages 中是否已有记忆内容，避免重复注入
          const reactResult = await reactLoop(messages, model, selectedTools, tabId, apiParams, sessionId, null, null, { value: 1 }, preselectLog, callId);
          logger.debug('[Background] ReAct complete,executionLog total:', reactResult.executionLog?.length);
          return {
            content: reactResult.content !== undefined ? reactResult.content : reactResult,
            executionLog: reactResult.executionLog || preselectLog,
            reflectionScore: reactResult.reflectionScore,
            wasRevised: reactResult.wasRevised || false,
            reasoningContent: reactResult.reasoningContent || null,
            // 预算撞线软着陆：成功路径携带终态标记，面板据此把本条回复标成可续跑
            budgetEnded: reactResult.budgetEnded || false,
            exhaustedBy: reactResult.exhaustedBy || null
          };
        })()
      : callApiNonStream(messages, model, apiParams, sessionId, {}, callId);
    
    apiCall
      .then(async result => {
        // 兼容两种返回格式：{ content, executionLog } 或 { content, usage }
        const content = result.content !== undefined ? result.content : result;
        let executionLog = result.executionLog || [];
        const reflectionScore = result.reflectionScore;
        const wasRevised = result.wasRevised || false;
        const reasoningContent = result.reasoningContent || null;
        const budgetEnded = result.budgetEnded === true;

        // 记录非 ReAct 模式的 token 使用统计
        if (result.usage) {
          recordTokenUsage({
            sessionId,
            model: model || '',
            usage: result.usage,
            callType: 'non_stream'
          }).catch(() => {});

          // 非 ReAct 模式下，将 usage 包装为 executionLog 条目，确保前端能展示 Token 消耗标签
          if (executionLog.length === 0) {
            executionLog = [{
              nodeType: 'api_call',
              nodeName: 'API Call',
              status: 'success',
              timestamp: new Date().toISOString(),
              apiResponse: { tokenUsage: result.usage }
            }];
          }
        }
        
        logger.debug('[Background] API call complete,content length:', content.length, 'execution logcount:', executionLog.length);
        console.log('[Background API_COMPLETE] useTools:', useTools, '| executionLog entries:', executionLog.length, '| agent_file entries:', executionLog.filter(e => e.nodeType === 'tool_exec' && e.action?.name === 'agent_file').length, '| first few types:', executionLog.slice(0, 5).map(e => `${e.nodeType}${e.action ? `(${e.action.name})` : ''}`));
        // 安全截断：防止 executionLog 超过 chrome.runtime.sendMessage 的 64MiB 限制
        const truncatedLog = truncateLogForMessage(executionLog);
        // 面板不在场（任务进行中面板被杀/关闭，SW 继续跑完）→ 由后台写回结果；
        // 面板在场时门控直接跳过（正常流程行为零变化）
        await persistCompletionWithoutPanel({
          sessionId,
          callId,
          content: content || '',
          executionLog: truncatedLog,
          reflectionScore,
          reasoningContent,
          wasRevised,
          budgetEnded,
        });
        sendStreamMessage(sessionId, {
          type: 'API_COMPLETE',
          sessionId: sessionId,
          callId: callId,
          content: content,
          executionLog: truncatedLog,
          reflectionScore: reflectionScore,
          reasoningContent: reasoningContent,
          wasRevised: wasRevised,
          budgetEnded: budgetEnded,
          exhaustedBy: result.exhaustedBy || null
        });
      })
      .catch(async error => {
        const isAborted = error.name === 'AbortError' || error.message === t('bg.requestCancelled') || error.message === t('bg.reactCancelled');
        if (isAborted) {
          logger.debug('[Background] API call with by usercancel');
        } else {
          logger.error('[Background] API call with failed:', error.message || error);
        }
        // 获取 executionLog（如果可用），安全截断防止 64MiB 限制
        const errExecutionLog = error.executionLog || [];
        const truncatedErrLog = truncateLogForMessage(errExecutionLog);
        // 失败终态兜底：面板不在场时错误入会话
        await persistCompletionWithoutPanel({
          sessionId,
          callId,
          error: error.message || t('bg.apiCallFailed'),
          executionLog: truncatedErrLog,
        });
        sendStreamMessage(sessionId, {
          type: 'API_ERROR',
          sessionId: sessionId,
          callId: callId,
          error: error.message || t('bg.apiCallFailed'),
          executionLog: truncatedErrLog
        });
      });
    
    return false;
  }
  
  if (message.type === 'GET_SESSION') {
    getStoredConfig().then((config) => {
      sendResponse({
        modelName: config.modelName
      });
    });
    return true;
  }
  
  if (message.type === 'GET_CHAT_CONFIG') {
    getChatConfig().then((config) => {
      sendResponse(config);
    });
    return true;
  }

  // 获取永久记忆（注意事项），用于注入系统提示词
  // 分级筛选逻辑在 agent 端（/api/memory/inject），本处只转发并整形
  if (message.type === 'GET_PERMANENT_NOTES') {
    AgentClient.agentRequest('/api/memory/inject', {}, 'POST', 15000)
      .then((resp) => {
        if (!resp || !resp.success) {
          sendResponse({ success: false, facts: [], remainingCount: 0, remainingTags: [], error: resp?.error });
          return;
        }
        sendResponse({
          success: true,
          facts: resp.injected || [],
          remainingCount: resp.remainingCount || 0,
          remainingTags: resp.remainingTags || [],
        });
      })
      .catch((err) => {
        sendResponse({ success: false, facts: [], remainingCount: 0, remainingTags: [], error: err.message });
      });
    return true;
  }
  
  // 打开配置页面
  if (message.type === 'OPEN_OPTIONS_PAGE') {
    const targetHash = message.hash || '';
    chrome.runtime.openOptionsPage(() => {
      if (targetHash) {
        // 找到 options 页面并设置 hash
        chrome.tabs.query({ url: chrome.runtime.getURL('options.html') + '*' }, (tabs) => {
          if (tabs.length > 0) {
            chrome.tabs.update(tabs[0].id, { url: chrome.runtime.getURL('options.html') + '#' + targetHash });
          }
        });
      }
    });
    return false;
  }

  // 脱离侧边栏为独立窗口
  if (message.type === 'DETACH_SIDEPANEL') {
    // 弹窗宽度参考侧边栏当前宽度（由侧边栏页面传入），clamp 到合理范围
    const popupWidth = Math.min(Math.max(message.width || 480, 320), 900);
    const popupHeight = 720;
    // 记下宿主 tab：弹窗窗口自身没有 tab 归属，回归时再问「当前活跃 tab」会拿到
    // 正在销毁的弹窗 tab 或别的窗口，只能靠这里落库的宿主 tab 回到原处
    const originTabId = sender.tab?.id ?? null;
    (async () => {
      try {
        // 以当前浏览器窗口为基准计算居中位置
        let win = null;
        if (sender.tab?.windowId) {
          try { win = await chrome.windows.get(sender.tab.windowId); } catch (e) { /* 忽略 */ }
        }
        if (!win) {
          try { win = await chrome.windows.getLastFocused(); } catch (e) { /* 忽略 */ }
        }
        const left = win ? Math.max(win.left, Math.round(win.left + (win.width - popupWidth) / 2)) : undefined;
        const top = win ? Math.max(win.top, Math.round(win.top + (win.height - popupHeight) / 2)) : undefined;
        const newWin = await chrome.windows.create({
          url: chrome.runtime.getURL('side_panel.html') + '?popup=1',
          type: 'popup',
          focused: true,
          width: popupWidth,
          height: popupHeight,
          left,
          top,
        });
        // 新窗口创建后不一定置顶（macOS 上实测会落在浏览器窗口下面，用户要手动切窗口
        // 才能看到）：显式再聚焦一次
        await chrome.windows.update(newWin.id, { focused: true }).catch(() => {});
        // 记录弹窗 windowId + 宿主 tab，供后续回归使用（全局变量 + storage 双写）
        _detachWindowId = newWin.id;
        await chrome.storage.local.set({ _detachWindowId: newWin.id, _detachOriginTabId: originTabId }).catch(() => {});
        logger.debug('[Background] sidePanel detached, windowId:', newWin.id);
        sendResponse({ success: true, windowId: newWin.id });
        // 顺序坑：侧边栏页收到 success 后才 window.close()，侧边栏关闭这个动作会把宿主
        // 浏览器窗口重新提回前台，把刚建好的弹窗盖住（用户看到的就是弹窗“嗖”一下被挡）。
        // 关闭动作在响应之后才发生，所以这里在响应后补两次聚焦，让弹窗最终停在最前。
        for (const delay of [250, 900]) {
          setTimeout(() => {
            chrome.windows.update(newWin.id, { focused: true }).catch(() => { /* 弹窗已关闭 */ });
          }, delay);
        }
      } catch (e) {
        logger.warn('[Background] detach sidePanel failed:', e?.message);
        sendResponse({ success: false, error: e?.message });
      }
    })();
    return true; // 异步响应
  }

  // 回归侧边栏
  if (message.type === 'ATTACH_SIDEPANEL') {
    const popupWindowId = message.windowId ?? null;
    // 目标 tab 由弹窗页先解析好（宿主 tab 优先）后随消息带过来：本处必须同步 open()，
    // 一旦在这里 await（如 chrome.tabs.query 回调）就丢了用户手势，sidePanel.open()
    // 会以 "may only be called in response to a user gesture" 被拒 → 点了没反应
    const targetTabId = typeof message.tabId === 'number' ? message.tabId : null;
    if (targetTabId == null) {
      sendResponse({ success: false, error: 'no-target-tab' });
      return false;
    }
    if (!chrome.sidePanel?.open) {
      sendResponse({ success: false, error: 'sidePanel.open unavailable' });
      return false;
    }
    let openResult;
    try {
      bindSidePanelToTab(targetTabId);
      openResult = chrome.sidePanel.open({ tabId: targetTabId });
    } catch (e) {
      logger.warn('[Background] open sidePanel after attach failed:', e?.message);
      sendResponse({ success: false, error: e?.message });
      return false;
    }
    Promise.resolve(openResult).then(() => {
      // 只有侧边栏真的打开了才关弹窗、清状态：失败时保留独立窗口，避免两边都没有
      _detachWindowId = null;
      chrome.storage.local.remove(['_detachWindowId', '_detachOriginTabId']).catch(() => {});
      if (popupWindowId != null) chrome.windows.remove(popupWindowId).catch(() => {});
      sendResponse({ success: true });
    }).catch((err) => {
      logger.warn('[Background] open sidePanel after attach failed:', err?.message);
      sendResponse({ success: false, error: err?.message });
    });
    return true; // 异步响应
  }

  // 选中文本工具栏操作
  if (message.type === 'SELECTION_TOOLBAR_ACTION') {
    const { prompt, action, text, systemPrompt, pageContext } = message;
    const tabId = sender.tab?.id;
    const frameId = sender.frameId;
    
    logger.debug('[Background] received selected text toolbar operation:', action, 'tabId:', tabId);
    
    // AI搜索：打开侧边栏，在侧边栏中发起搜索
    if (action === 'ai-search') {
      // 检查脱离窗口是否存在，存在则不打开侧边栏（弹窗会接收消息）
      // 注：MV3 SW 中 chrome.extension.getViews 不可用，脱离窗口状态由 _detachWindowId 跟踪
      const hasDetachWindow = _detachWindowId != null;
      if (!hasDetachWindow && tabId) {
        bindSidePanelToTab(tabId);
        chrome.sidePanel.open({ tabId }).catch(err => {
          logger.warn('[Background] open Side Panel failed:', err?.message || err);
        });
      }
      handleSelectionSearch(prompt, text, tabId);
      return false;
    }
    
    // 其他操作（解释、翻译、总结、自定义工具）：直接调用 API
    resetDialogApiCallCount();
    
    getStoredConfig().then(async (config) => {
      try {
        // 等待语言偏好加载完成，避免 SW 冷启动时提示词/合约回落到默认中文
        await i18nReady;
        
        const systemPrompts = {
          'explain': t('selectionPrompt.explain'),
          'translate': t('selectionPrompt.translate'),
          'summary': t('selectionPrompt.summary')
        };
        
        // 自定义工具使用传入的 systemPrompt，内置工具使用默认的
        let systemContent = systemPrompt || systemPrompts[action] || t('selectionPrompt.default');
        let userContent = prompt;
        
        // 用户勾选「结合网页上下文」时，前置上下文块；关闭时与原有行为完全一致
        const contextText = typeof pageContext?.text === 'string' ? pageContext.text.trim() : '';
        if (contextText) {
          // 标题/URL 由页面控制，去掉控制字符并清理伪造的 untrusted 标签，避免破坏消息结构
          const sanitizeHeader = (value) => sanitizeFakeTags(
            String(value || '').replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ')
          ).slice(0, 500);
          const header = `${t('selectionPrompt.contextHeader')}\n${t('selectionPrompt.contextTitle')}: ${sanitizeHeader(pageContext.title)}\n${t('selectionPrompt.contextUrl')}: ${sanitizeHeader(pageContext.url)}\n`;
          const wrapped = wrapUntrusted('page_content', contextText.slice(0, 8000), `selection_toolbar_${tabId ?? 'unknown'}`);
          userContent = `${header}${wrapped}\n\n${prompt}`;
          systemContent += `\n${t('selectionPrompt.contextHint')}`;
          // 直连 API 链路不经 ReAct 循环，需要在这里显式注入不可信内容合约
          systemContent = ensureUntrustedContract(systemContent, getContractText());
        }
        
        const messages = [
          { role: 'system', content: systemContent },
          { role: 'user', content: userContent }
        ];
        
        const useStream = config.streamConfig?.streamEnabled !== false;

        if (useStream && tabId) {
          // 流式模式：通过 StreamController 向 content script 发送实时消息
          const streamSessionId = `toolbar_${tabId}_${Date.now()}`;
          const result = await callApiNonStream(messages, config.modelName, {}, streamSessionId, {
            sendFn: (msg) => chrome.tabs.sendMessage(tabId, msg, { frameId }).catch(() => {}),
            typePrefix: 'SELECTION_TOOLBAR_'
          });
          const content = result.content !== undefined ? result.content : result;

          // 记录 token 使用统计
          if (result.usage) {
            recordTokenUsage({
              sessionId: 'selection_toolbar',
              model: config.modelName,
              usage: result.usage,
              callType: 'stream'
            }).catch(() => {});
          }

          logger.debug('[Background] selected texttoolbarstreaming API complete,content length:', content.length);
        } else {
          // 非流式模式：等待完整结果后一次性返回
          const result = await callApiNonStream(messages, config.modelName, {});
          const content = result.content !== undefined ? result.content : result;

          // 记录 token 使用统计
          if (result.usage) {
            recordTokenUsage({
              sessionId: 'selection_toolbar',
              model: config.modelName,
              usage: result.usage,
              callType: 'non_stream'
            }).catch(() => {});
          }

          logger.debug('[Background] selected texttoolbar API complete,content length:', content.length);

          if (tabId) {
            chrome.tabs.sendMessage(tabId, {
              type: 'SELECTION_TOOLBAR_RESULT',
              content: content,
              usage: result.usage || null
            }, { frameId }).catch(() => {
              logger.warn('[Background] send SELECTION_TOOLBAR_RESULT  to  tab failed');
            });
          }
        }
      } catch (error) {
        logger.error('[Background] selected texttoolbar API failed:', error);
        
        if (tabId) {
          chrome.tabs.sendMessage(tabId, {
            type: 'SELECTION_TOOLBAR_RESULT',
            error: error.message || t('bg.apiCallFailed')
          }, { frameId }).catch(() => {});
        }
      }
    });
    
    return false;
  }
  
  // 侧边栏划词浮层解答：单次轻量调用，不写入会话历史、不占对话流状态。
  // 流式消息经 StreamController 以 SIDEPANEL_POPUP_ 前缀广播回侧边栏浮层监听。
  if (message.type === 'SIDEPANEL_POPUP_ASK') {
    const { sessionId, messages: popupMessages, model, apiParams: rawApiParams, imageApiBase, imageApiKey } = message;
    if (!sessionId || !Array.isArray(popupMessages) || popupMessages.length === 0) {
      return false;
    }

    resetDialogApiCallCount();

    getStoredConfig().then(async (config) => {
      // 浮层在请求真正发出前已被中断：直接结束，避免后台继续发起无消费者的请求
      if (isCancelled(sessionId)) return;
      try {
        const useStream = config.streamConfig?.streamEnabled !== false;
        const popupModel = model || config.modelName;
        // 图片识别独立配置合并进 apiParams（与 CALL_API 同口径）
        const apiParams = { ...(rawApiParams || {}) };
        if (imageApiBase) apiParams.imageApiBase = imageApiBase;
        if (imageApiKey) apiParams.imageApiKey = imageApiKey;
        const result = await callApiNonStream(
          popupMessages,
          popupModel,
          apiParams,
          sessionId,
          useStream ? { typePrefix: 'SIDEPANEL_POPUP_' } : {}
        );
        const content = result.content !== undefined ? result.content : result;

        if (result.usage) {
          recordTokenUsage({
            sessionId: 'selection_popup',
            model: popupModel,
            usage: result.usage,
            callType: useStream ? 'stream' : 'non_stream'
          }).catch(() => {});
        }

        // 非流式模式：StreamController 不会发 DONE，一次性补发（携带 sessionId 供浮层匹配）
        if (!useStream) {
          chrome.runtime.sendMessage({
            type: 'SIDEPANEL_POPUP_STREAM_DONE',
            sessionId,
            finalContent: content,
            usage: result.usage || null,
            reasoningContent: result.reasoningContent || null
          }).catch(() => {});
        }

        logger.debug('[Background] sidepanel popup API complete, content length:', String(content).length);
      } catch (error) {
        // 用户关闭浮层/重新生成的主动取消不需要报错
        if (error?.name === 'AbortError') return;
        logger.error('[Background] sidepanel popup API failed:', error);
        chrome.runtime.sendMessage({
          type: 'SIDEPANEL_POPUP_STREAM_ERROR',
          sessionId,
          error: error.message || t('bg.apiCallFailed')
        }).catch(() => {});
      }
    }).finally(() => {
      // 释放临时会话的取消标志与 AbortController，避免每次浮层提问都残留登记
      releaseEphemeralSessionState(sessionId);
    });

    return false;
  }

  // 侧边栏划词浮层问答（带工具）：ReAct 执行期间不推工具细节，
  // 结束后只回补一条浮层专用终态，浮层保持「执行中」直到结果返回。
  if (message.type === 'SIDEPANEL_POPUP_TOOL_ASK') {
    const {
      sessionId,
      parentSessionId,
      messages: popupMessages,
      model,
      tabId,
      apiParams,
      imageApiBase,
      imageApiKey,
      agentId,
      agentToolIds,
      agentSkillIds,
      agentMcpExcludedServerIds,
      forcedMcpServerIds
    } = message;
    if (!sessionId || !Array.isArray(popupMessages) || popupMessages.length === 0) {
      return false;
    }

    resetDialogApiCallCount(sessionId);

    getStoredConfig().then(async (config) => {
      const popupModel = model || config.modelName;
      const useStream = config.streamConfig?.streamEnabled !== false;
      const popupApiParams = { ...(apiParams || {}) };
      if (imageApiBase) popupApiParams.imageApiBase = imageApiBase;
      if (imageApiKey) popupApiParams.imageApiKey = imageApiKey;
      const sendDone = (content, usage = null, reasoningContent = null, executionLog = null) => {
        chrome.runtime.sendMessage({
          type: 'SIDEPANEL_POPUP_STREAM_DONE',
          sessionId,
          finalContent: content,
          usage,
          reasoningContent,
          // 仅用于浮层提取文件产物（与主会话同口径），不带执行日志明细 UI
          executionLog
        }).catch(() => {});
      };

      try {
        // 浮层临时会话继承来源会话的代理端身份：目录注册表只认真实会话 id，
        // 不换的话代理端找不到绑定会回落默认目录并拒绝访问来源会话的工作目录
        if (parentSessionId) setAgentSessionAlias(sessionId, parentSessionId);
        const tools = await getTools(agentToolIds, agentId, agentSkillIds, forcedMcpServerIds || null, agentMcpExcludedServerIds);
        // 工具准备期间用户可能已中断：此时直接退出，避免进入 reactLoop 后重置取消标志导致任务继续执行
        if (isCancelled(sessionId)) return;

        // 没有可用工具：降级为普通轻量问答，用户仍能拿到答案
        if (tools.length === 0) {
          const result = await callApiNonStream(
            popupMessages,
            popupModel,
            popupApiParams,
            sessionId,
            useStream ? { typePrefix: 'SIDEPANEL_POPUP_' } : {}
          );
          const content = result.content !== undefined ? result.content : result;
          if (result.usage) {
            recordTokenUsage({
              sessionId: 'selection_popup',
              model: popupModel,
              usage: result.usage,
              callType: useStream ? 'stream' : 'non_stream'
            }).catch(() => {});
          }
          if (!useStream) sendDone(content, result.usage || null, result.reasoningContent || null);
          return;
        }

        // 浮层工具执行沿用来源会话的工作目录：临时 sessionId 本身没有目录绑定，
        // 不冻结的话会落到代理默认目录，与系统提示词里展示的目录不一致。
        if (parentSessionId) {
          try {
            const { workdir } = await resolveWorkdirForSession(parentSessionId);
            if (isCancelled(sessionId)) return;
            if (workdir) await beginSessionRun(sessionId, workdir);
          } catch (err) {
            logger.warn('[Background] resolve popup workdir failed:', err?.message || err);
          }
        }

        const result = await reactLoop(
          popupMessages,
          popupModel,
          tools,
          tabId,
          popupApiParams,
          sessionId,
          null,
          null,
          { value: 1 },
          [],
          null,
          null,
          {
            // 只向浮层推送“当前步骤”轻量文本来源，不推完整执行日志/工具细节
            onStep: (step) => {
              if (!step?.kind) return;
              chrome.runtime.sendMessage({
                type: 'SIDEPANEL_POPUP_STREAM_STEP',
                sessionId,
                kind: step.kind,
                toolName: step.toolName || '',
                toolArgs: step.toolArgs || null
              }).catch(() => {});
            }
          }
        );
        // reactLoop 的流式消息走 STREAM_* 广播，浮层不消费；这里补发浮层专用终态
        sendDone(
          result && result.content !== undefined ? result.content : result,
          summarizeExecutionLogTokenUsage(result?.executionLog),
          result?.reasoningContent || null,
          truncateLogForMessage(result?.executionLog || [])
        );
      } catch (error) {
        // 用户关闭浮层/重新生成的主动取消不需要报错
        if (error?.name === 'AbortError' || isCancelled(sessionId)) return;
        logger.error('[Background] sidepanel popup with tools failed:', error);
        chrome.runtime.sendMessage({
          type: 'SIDEPANEL_POPUP_STREAM_ERROR',
          sessionId,
          error: error.message || t('bg.apiCallFailed')
        }).catch(() => {});
      } finally {
        // 浮层任务没有可续跑的面板：清掉取消/失败时落盘的 checkpoint，
        // 避免 SW 重启后被自动续跑成没人接收的幽灵任务；临时会话的运行期登记也一并释放
        deleteReactCheckpoint(sessionId).catch(() => {});
        releaseEphemeralSessionState(sessionId);
        clearAgentSessionAlias(sessionId);
        // 与前面为浮层显式冻结的目录成对释放（reactLoop 内部的冻结已自行释放）
        endSessionRun(sessionId);
      }
    });

    return false;
  }

  // 选中文本工具栏追问：填充侧边栏输入框
  if (message.type === 'FILL_SIDEPANEL_INPUT') {
    const tabId = sender.tab?.id;
    const text = message.text;
    logger.debug('[Background] received follow-upfillrequested :', text?.substring(0, 50));
    
    // 打开侧边栏
    if (tabId) {
      bindSidePanelToTab(tabId);
      chrome.sidePanel.open({ tabId }).catch(err => {
        logger.warn('[Background] open Side Panel failed:', err?.message || err);
      });
    }
    
    // 存储待填充的文本到 session storage（防止侧边栏未打开时丢失）
    chrome.storage.session.set({
      pendingFillInput: {
        text: text,
        timestamp: Date.now()
      }
    }).catch(() => {});
    
    // 发送消息给 Side Panel
    chrome.runtime.sendMessage({
      type: 'FILL_SIDEPANEL_INPUT',
      text: text
    }).catch(() => {
      logger.debug('[Background] Side Panel  not open,fillcontentstorage,waiting Side Panel load');
    });
    
    return false;
  }
  
  // 网页划词工具栏「添加到对话」：把选中内容挂到侧边栏输入框上方做引用（不发送）
  if (message.type === 'ADD_SELECTION_TO_CONVERSATION') {
    const tabId = sender.tab?.id;
    const text = message.text;
    if (!text) return false;
    logger.debug('[Background] received add-to-conversation requested:', text?.substring(0, 50));

    // 打开侧边栏
    if (tabId) {
      bindSidePanelToTab(tabId);
      chrome.sidePanel.open({ tabId }).catch(err => {
        logger.warn('[Background] open Side Panel failed:', err?.message || err);
      });
    }

    // 侧边栏尚未打开时先落恢复副本；Side Panel 收到实时消息后会清除
    chrome.storage.session.set({
      pendingSelectionAttach: {
        text: text,
        timestamp: Date.now()
      }
    }).catch(() => {});

    chrome.runtime.sendMessage({
      type: 'ADD_SELECTION_TO_CONVERSATION',
      text: text
    }).catch(() => {
      logger.debug('[Background] Side Panel not open, selection attach stored, waiting Side Panel load');
    });

    return false;
  }

  // 选中文本工具栏追问：直接发送到侧边栏
  if (message.type === 'DIRECT_SEND') {
    const tabId = sender.tab?.id;
    const text = message.text;
    const selectedText = message.selectedText || '';
    const requestId = message.requestId || `direct_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    logger.debug('[Background] received directsendrequested :', text?.substring(0, 50));
    
    // 打开侧边栏
    if (tabId) {
      bindSidePanelToTab(tabId);
      chrome.sidePanel.open({ tabId }).catch(err => {
        logger.warn('[Background] open Side Panel failed:', err?.message || err);
      });
    }
    
    // 实时投递与恢复副本共用 requestId，Side Panel 据此兜底去重。
    // 只有 Side Panel 未接收时才保留恢复副本。
    chrome.runtime.sendMessage({
      type: 'DIRECT_SEND',
      text: text,
      selectedText: selectedText,
      requestId: requestId
    }).catch(() => {
      logger.debug('[Background] Side Panel  not open,sendcontentstorage,waiting Side Panel load');
      chrome.storage.session.set({
        pendingDirectSend: {
          text: text,
          selectedText: selectedText,
          requestId: requestId,
          timestamp: Date.now()
        }
      }).catch(() => {});
    });
    
    return false;
  }
  if (message.type === 'TRIGGER_AGENT_HEALTH_CHECK') {
    // 重置状态标记，确保无论状态是否变化都会通知 Side Panel
    _agentLastStatus.clear();
    performAgentHealthCheck();
    return false;
  }
  if (message.type === 'OPTIONS_PAGE_OPEN') {
    _optionsPageOpen = true;
    _agentLastStatus.clear();
    performAgentHealthCheck(); // 立即触发全量心跳
    return false;
  }
  if (message.type === 'OPTIONS_PAGE_CLOSED') {
    _optionsPageOpen = false;
    return false;
  }
  if (message.type === 'AGENT_CONNECTION_CHANGED') {
    chrome.runtime.sendMessage({
      type: 'AGENT_CONNECTION_CHANGED',
      connected: message.connected,
      agentId: message.agentId
    }).catch(() => {});
    if (message.connected && message.agentId) {
      // 1. 清空所有 agent 特定缓存（Skills/MCP/Prompts）
      AgentClient.clearSkillsCache();
      skillPromptsCache = null;
      mcpToolsCache = null;
      clearSkillLoadCache();

      // 2. 清空健康检查历史 + 连通性缓存
      _agentLastStatus.clear();
      clearAgentConnectivityCache();

      // 3. 乐观标记新代理可达，停止所有旧重连
      AgentClient.setAgentReachable(message.agentId, true);
      _stopAllAutoReconnect();

      // 4. 加载新代理的 MCP 工具 + RAG 工具
      loadMcpTools().then(count => {
        if (count > 0) logger.debug(`[Background] switchagent after loaded: ${count}  MCP tool`);
      }).catch(() => {});
      loadRagTools().then(count => {
        if (count > 0) logger.debug(`[Background] switchagent after loaded: ${count}  RAG tool`);
      }).catch(() => {});

      // 5. 延迟验证连通性
      setTimeout(() => {
        performAgentHealthCheck();
      }, 3000);
    } else if (!message.connected) {
      // 断开时停止所有重连 + 清理缓存
      _stopAllAutoReconnect();
      mcpToolsCache = null;
      skillPromptsCache = null;
      clearSkillLoadCache();
      performAgentHealthCheck();
    }
    return false;
  }
  // 批量检查文件是否存在（产物删除标记用）
  // 安全策略：Agent 离线/请求失败时假设文件存在，避免误标记删除
  // 此时保留命令解析的快照状态作为兜底
  if (message.type === 'CHECK_FILES_EXIST') {
    const paths = message.paths || [];
    if (paths.length === 0) {
      sendResponse({ success: true, results: {} });
      return false;
    }
    (async () => {
      const results = await Promise.allSettled(
        // 产物路径属于会话工作目录：带会话头让代理端按该会话校验
        paths.map(p => AgentClient.statFile(p, message.sessionId || null))
      );
      const existenceMap = {};
      results.forEach((r, i) => {
        if (r.status === 'fulfilled' && r.value.success) {
          existenceMap[paths[i]] = r.value.exists;
        } else {
          // Agent 离线或请求失败 → 不标记，保留命令解析结果
          existenceMap[paths[i]] = true;
        }
      });
      sendResponse({ success: true, results: existenceMap });
    })();
    return true; // 异步 sendResponse
  }
  // 重启代理
  if (message.type === 'AGENT_RESTART') {
    (async () => {
      const result = await AgentClient.restartAgent();
      sendResponse(result);
    })();
    return true;
  }
  // 更新代理
  if (message.type === 'AGENT_UPDATE') {
    (async () => {
      const result = await AgentClient.updateAgent(message.target);
      sendResponse(result);
    })();
    return true;
  }

  if (message.type === 'AGENT_UPDATE_CHECK') {
    (async () => {
      const result = await AgentClient.checkAgentUpdate(message.target);
      sendResponse(result);
    })();
    return true;
  }
  // 停止代理
  if (message.type === 'AGENT_STOP') {
    (async () => {
      const result = await AgentClient.stopAgent();
      sendResponse(result);
    })();
    return true;
  }
  // 在本地浏览器打开原型文件
  if (message.type === 'OPEN_LOCAL_PROTOTYPE') {
    (async () => {
      const result = await AgentClient.openBrowser(message.path);
      sendResponse(result);
    })();
    return true; // 异步响应
  }
  // 删除本地原型文件
  if (message.type === 'DELETE_LOCAL_PROTOTYPE') {
    (async () => {
      try {
        const dirPath = message.path.replace(/[\\/][^\\/]+\.html$/, '');
        const result = await AgentClient.deleteFile(dirPath);
        if (result.success) {
          logger.debug('[Background] local prototypefile deleted:', dirPath);
        } else {
          logger.warn('[Background] local prototypefiledelete failed:', result.error);
        }
        sendResponse(result);
      } catch (err) {
        logger.warn('[Background] local prototypefiledelete failed:', err.message);
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }
  // 侧边栏实例上报的聊天任务完成/失败 → 桌面通知（唯一处理点：多实例只创建一次）
  if (message.type === 'TASK_FEEDBACK_NOTIFY') {
    notifyTaskFeedback({
      success: !!message.success,
      sessionId: message.sessionId || null,
      // 本次用户问题作为通知显示名（优先于会话标题）：一个会话可能多问题，须对应到刚完成的那个
      name: message.question || '',
      error: message.error || '',
      source: 'chat',
      // 可见性快照：面板发送时附带（快照存在时判定不再依赖 keepalive 身份存活）
      panelSnapshot: message.panel && typeof message.panel === 'object' ? message.panel : null,
    }).catch(() => {});
    return false;
  }
  // 定时任务 CRUD / 立即执行
  if (message.type?.startsWith('SCHEDULED_TASK_')) {
    return handleScheduledTaskCommand(message, sendResponse);
  }
  // 外部任务（第三方任务）：同步 / 执行 / 拒绝 / 密钥管理
  if (message.type?.startsWith('EXTERNAL_TASK')) {
    return handleExternalTaskCommand(message, sendResponse);
  }
  // 查询审计日志
  if (message.type === 'QUERY_AUDIT_LOGS') {
    AgentClient.queryAuditLogs({ category: message.category, limit: message.limit }).then(result => {
      sendResponse(result);
    }).catch(err => {
      sendResponse({ success: false, error: err.message });
    });
    return true;
  }
});

// 处理选中文本的 AI 搜索：存储搜索结果并通知 Side Panel
async function handleSelectionSearch(prompt, selectedText, tabId) {
  logger.debug('[Background] processselected text AI search:', prompt.substring(0, 50) + '...');
  
  // 存储待处理的搜索内容到 session storage
  await chrome.storage.session.set({
    pendingSelectionSearch: {
      prompt: prompt,
      selectedText: selectedText,
      timestamp: Date.now()
    }
  });
  
  // 发送消息给 Side Panel（Side Panel 已由 content script 在有用户手势时打开）
  chrome.runtime.sendMessage({
    type: 'SELECTION_AI_SEARCH',
    prompt: prompt,
    selectedText: selectedText
  }).catch(() => {
    logger.debug('[Background] Side Panel  not open,searchcontentstorage,waiting Side Panel load');
  });
}

// ==================== Agent 健康检查 ====================

let agentHealthCheckInterval = null;
let agentHeartbeatInterval = null;   // 活跃代理心跳定时器（带 token，维持 lastAuthTime）
let _optionsPageOpen = false;        // 配置页面是否打开（影响非活跃代理心跳）
const _agentLastStatus = new Map();  // agentId -> boolean（上次检查的状态）
const _autoReconnectTimers = new Map(); // agentId -> { timer, retries } — 自动重连

/**
 * 执行单次代理可达性检测（5秒超时 + 重试）
 */
async function checkSingleAgentReachable(agent) {
  let connected = false;
  const timeoutMs = 5000;

  // 首次检测
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const response = await fetch(`${agent.url}/api/status`, { signal: controller.signal, cache: 'no-cache' });
    clearTimeout(timeoutId);
    connected = response.ok;
  } catch {
    connected = false;
  }

  // 首次失败后重试一次（给远程代理连接建立时间）
  if (!connected) {
    await new Promise(r => setTimeout(r, 500));
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
      const response = await fetch(`${agent.url}/api/status`, { signal: controller.signal, cache: 'no-cache' });
      clearTimeout(timeoutId);
      connected = response.ok;
    } catch {
      connected = false;
    }
  }

  return connected;
}

/**
 * 执行 Agent 健康检查，遍历所有配对代理，状态变化时通知 Side Panel
 */
async function performAgentHealthCheck() {
  try {
    const allAgents = await AgentClient.getPairedAgents();

    if (allAgents.length === 0) {
      if (_agentLastStatus.size > 0) {
        _agentLastStatus.clear();
        clearAgentConnectivityCache();
        AgentClient.setAgentReachable('__global__', false);
        notifyAgentStatusChange(false, '未配对');
      }
      return;
    }

    const activeAgent = await AgentClient.getActiveAgent();

    // 过滤停用的代理
    const enabledAgents = allAgents.filter(a => !a.disabled);

    // 仅检查的代理范围：配置页面打开 → 全部启用代理；否则 → 仅活跃代理
    const agentsToCheck = _optionsPageOpen
      ? enabledAgents
      : (activeAgent && !activeAgent.disabled ? [activeAgent] : []);

    if (agentsToCheck.length === 0) return;

    const results = await Promise.allSettled(
      agentsToCheck.map(async (agent) => {
        const connected = await checkSingleAgentReachable(agent);

        const prev = _agentLastStatus.get(agent.id);
        if (prev !== connected) {
          _agentLastStatus.set(agent.id, connected);
          AgentClient.setAgentReachable(agent.id, connected);
          logger.debug(`[Background] agent ${agent.name} status change: ${connected ? 'online' : 'offline'}`);
          return { agentId: agent.id, name: agent.name, connected, changed: true };
        }
        return { agentId: agent.id, name: agent.name, connected, changed: false };
      })
    );

    const changedAgents = results
      .filter(r => r.status === 'fulfilled' && r.value.changed)
      .map(r => r.value);

    if (changedAgents.length > 0) {
      clearAgentConnectivityCache();

      const activeChanged = changedAgents.find(a => a.agentId === activeAgent?.id);

      if (activeChanged) {
        notifyAgentStatusChange(activeChanged.connected, activeChanged.connected ? '在线' : '离线', activeChanged.agentId);

        if (activeChanged.connected) {
          _stopAutoReconnect(activeChanged.agentId);
          loadMcpTools().then(count => {
            if (count > 0) logger.debug(`[Background] Agent after reconnect loaded: ${count}  MCP tool`);
          }).catch(() => {});
          loadRagTools().then(count => {
            if (count > 0) logger.debug(`[Background] Agent after reconnect loaded: ${count}  RAG tool`);
          }).catch(() => {});
        } else {
          await unloadMcpTools();
          await unloadRagTools();
          mcpToolsCache = null;
          logger.debug('[Background] Agent disconnect,cleaned MCP tool');
          // 启动自动重连
          _startAutoReconnect(activeAgent);
        }
      }
    }
  } catch (err) {
    logger.warn('[Background] agenthealth checkexception:', err.message);
  }
}

/**
 * 启动自动重连（每 15 秒重试，最多 20 次）
 */
function _startAutoReconnect(agent) {
  if (!agent || agent.disabled) return;

  const existing = _autoReconnectTimers.get(agent.id);
  if (existing) return; // 已在重连中

  const schedule = (retries) => {
    if (retries >= 20) {
      _autoReconnectTimers.delete(agent.id);
      logger.debug(`[Background] agent ${agent.name} auto reconnectabandoned (exceed maxretry times)`);
      return;
    }

    const timer = setTimeout(async () => {
      // 重试前检查：代理是否已被删除或停用
      const currentAgents = await AgentClient.getPairedAgents();
      const current = currentAgents.find(a => a.id === agent.id);
      if (!current || current.disabled) {
        _autoReconnectTimers.delete(agent.id);
        logger.debug(`[Background] agent ${agent.name} ${current?.disabled ? 'disable' : 'delete'},stopauto reconnect`);
        return;
      }

      logger.debug(`[Background] agent ${agent.name} auto reconnectattempt ${retries + 1}/20`);
      const connected = await checkSingleAgentReachable(agent);

      if (connected) {
        _autoReconnectTimers.delete(agent.id);
        _agentLastStatus.set(agent.id, true);
        AgentClient.setAgentReachable(agent.id, true);
        clearAgentConnectivityCache();

        notifyAgentStatusChange(true, '在线', agent.id);
        _refreshActiveAgentState(agent.id);

        loadMcpTools().then(count => {
          if (count > 0) logger.debug(`[Background] Agent ${agent.name} reconnect successful,loaded: ${count}  MCP tool`);
        }).catch(() => {});
        loadRagTools().then(count => {
          if (count > 0) logger.debug(`[Background] Agent ${agent.name} reconnect successful,loaded: ${count}  RAG tool`);
        }).catch(() => {});
        logger.debug(`[Background] agent ${agent.name} auto reconnect successful`);
      } else {
        // 继续重试
        schedule(retries + 1);
      }
    }, 15000);

    _autoReconnectTimers.set(agent.id, { timer, retries });
  };

  schedule(0);
}

/**
 * 停止自动重连
 */
function _stopAutoReconnect(agentId) {
  const entry = _autoReconnectTimers.get(agentId);
  if (entry) {
    clearTimeout(entry.timer);
    _autoReconnectTimers.delete(agentId);
  }
}

/**
 * 停止所有重连计时器
 */
function _stopAllAutoReconnect() {
  for (const [agentId, entry] of _autoReconnectTimers) {
    clearTimeout(entry.timer);
  }
  _autoReconnectTimers.clear();
}

/**
 * 重连成功后刷新活跃代理状态（MCP 工具等）
 */
async function _refreshActiveAgentState(agentId) {
  try {
    const activeAgent = await AgentClient.getActiveAgent();
    if (activeAgent && activeAgent.id === agentId) {
      loadMcpTools().then(count => {
        if (count > 0) logger.debug(`[Background] active agentafter reconnect loaded: ${count}  MCP tool`);
      }).catch(() => {});
      loadRagTools().then(count => {
        if (count > 0) logger.debug(`[Background] active agentafter reconnect loaded: ${count}  RAG tool`);
      }).catch(() => {});
    }
  } catch (e) {
    logger.warn('[Background] refreshactive agentstate failed:', e.message);
  }
}

/**
 * 通知 Side Panel 代理状态变化
 */
function notifyAgentStatusChange(connected, status, agentId) {
  chrome.runtime.sendMessage({
    type: 'AGENT_STATUS_CHANGE',
    connected,
    status,
    agentId
  }).catch(() => {
    // Side Panel 可能未打开，忽略错误
  });
}

/**
 * 启动 Agent 定期健康检查（30 秒间隔）
 */
function startAgentHealthCheck() {
  stopAgentHealthCheck();
  logger.debug('[Background] start Agent health check (30s interval)');
  
  // 立即执行一次
  performAgentHealthCheck();
  
  agentHealthCheckInterval = setInterval(performAgentHealthCheck, 30000);

  // 启动活跃代理心跳（带 token，60s 间隔，只对当前活跃代理发）
  startAgentHeartbeat();
}

/**
 * 停止 Agent 定期健康检查
 */
function stopAgentHealthCheck() {
  if (agentHealthCheckInterval) {
    clearInterval(agentHealthCheckInterval);
    agentHealthCheckInterval = null;
    _agentLastStatus.clear();
  }
  stopAgentHeartbeat();
}

/**
 * 活跃代理心跳：只对当前活跃代理发轻量心跳（GET /api/heartbeat，带 token）
 * - 作用：刷新代理端 lastAuthTime，使其感知"插件在线"，从而停止刷新配对码
 * - 只发当前活跃代理，配对但未激活的代理不发
 */
async function performAgentHeartbeat() {
  try {
    const activeAgent = await AgentClient.getActiveAgent();
    if (!activeAgent || activeAgent.disabled) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      await fetch(`${activeAgent.url}/api/heartbeat`, {
        headers: { 'Authorization': `Bearer ${activeAgent.token}` },
        signal: controller.signal,
        cache: 'no-cache'
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    // 心跳失败静默（连接状态由 performAgentHealthCheck 负责）
  }
}

function startAgentHeartbeat() {
  stopAgentHeartbeat();
  // 立即发一次，让代理端尽快感知插件在线
  performAgentHeartbeat();
  agentHeartbeatInterval = setInterval(performAgentHeartbeat, 60 * 1000);
}

function stopAgentHeartbeat() {
  if (agentHeartbeatInterval) {
    clearInterval(agentHeartbeatInterval);
    agentHeartbeatInterval = null;
  }
}

// SW 启动时自动开始健康检查
startAgentHealthCheck();

// 外部任务：挂上轮询闹钟并立刻同步一次（漏拍由 alarm 兜住）
initExternalTasks();
