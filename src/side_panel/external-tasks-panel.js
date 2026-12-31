// side_panel/external-tasks-panel.js - 外部任务（第三方任务）面板
//
// 产品模型：第三方系统或命令行通过代理端 Open API 提交任务 → 代理端只投递不执行 →
// 插件端收件箱展示，用户手动触发（新建会话 / 当前空闲会话）→ 后台执行并写回结果。
// 本面板只做三件事：看任务、触发执行/拒绝、管理开放 API 密钥。

import { escapeHtml, showToast, clampPanelToViewport, releasePanelClamp } from './utils.js';
import { bindFullscreenButton, createFullscreenButton, exitPanelFullscreen } from './panel-fullscreen.js';
import { getSideRailSlot } from './side-rail.js';
import { getFeedbackSnapshot } from './panel-context.js';
import { enablePanelFloat } from './panel-float.js';
import { switchToSession } from './session-manager.js';
import { getState as getProfilesState, normalizeModels, compareByName } from '../shared/model-profiles.js';
import { t, registerTranslations } from '../shared/i18n.js';
import { DOCS_URL } from './onboarding-core.js';
import state from './state.js';

/** 接入指引：文档站「本地代理服务 → 外部任务接入指南」（创建密钥 / curl / 命令行 / 触发） */
const GUIDE_URL = `${DOCS_URL}wiki/本地代理服务/外部任务接入指南/`;

// 「允许使用工具」开关偏好的持久化 key：记住上次勾选状态，下次执行时自动恢复
const STORAGE_EXEC_USE_TOOLS = 'externalTaskExecUseTools';

function openGuide() {
  const url = encodeURI(GUIDE_URL);
  if (globalThis.chrome?.tabs?.create) {
    globalThis.chrome.tabs.create({ url });
    return;
  }
  try { globalThis.open(url, '_blank', 'noopener'); } catch { /* 环境不支持时静默 */ }
}

registerTranslations('zh', {
  extTaskPanel: {
    toggleTitle: '外部任务',
    title: '外部任务',
    subtitle: '第三方系统或命令行提交 · 需你手动执行',
    guide: '如何接入',
    guideTitle: '查看接入指引：创建密钥、用 curl 或命令行提交、查询结果',
    emptyGuideHint: '外部任务由第三方系统或命令行提交，需先在「密钥」里创建开放 API 密钥',
    keys: '密钥',
    refresh: '立即同步',
    synced: '已同步（{count} 条任务）',
    syncFailed: '同步失败：{error}',
    searchPlaceholder: '搜索标题、正文或任务号',
    truncatedHint: '共 {total} 条，列表最多显示 {shown} 条（仅截断较早的已完成任务）',
    sortLabel: '排序',
    sortSubmittedDesc: '提交时间（新→旧）',
    sortSubmittedAsc: '提交时间（旧→新）',
    sortTitle: '标题',
    sortPriority: '优先级',
    close: '关闭',
    filterPending: '待处理',
    filterRunning: '执行中',
    filterFinished: '已完成',
    filterAll: '全部',
    empty: '暂无任务',
    emptyFiltered: '当前筛选下没有任务',
    back: '返回',
    run: '执行',
    retry: '重试',
    detail: '详情',
    progress: '查看进度',
    result: '查看结果',
    statePending: '待处理',
    stateRunning: '执行中',
    stateSucceeded: '成功',
    stateFailed: '失败',
    stateCanceled: '已拒绝',
    stateExpired: '已过期',
    taskId: '任务号',
    submittedAt: '提交时间',
    expiresAt: '过期时间',
    sourceAgent: '来源代理',
    sourceKey: '来源密钥',
    sourceKeyUnknown: '未知密钥',
    callback: '回调',
    callbackOn: '已配置，完成后自动回调',
    callbackOff: '未配置，提交方主动查询',
    session: '执行会话',
    question: '问题内容',
    runProgress: '执行进度',
    runResult: '执行结果',
    noResult: '暂无结果',
    reject: '拒绝',
    viewInSession: '在会话中查看',
    copyResult: '复制结果',
    executeTitle: '执行外部任务',
    modeNew: '新建会话执行',
    modeNewDesc: '创建一个专属会话，执行过程与结果都留在这里，便于回看与追溯。',
    modeCurrent: '在当前会话执行',
    modeCurrentDesc: '把任务放进当前会话继续对话，适合需要结合上下文的追问。',
    modeCurrentBusy: '当前会话正在生成回答，结束或停止后才能继续执行外部任务。',
    modelLabel: '执行模型',
    modelEmpty: '该厂商未配置模型',
    modelLoading: '加载中…',
    extraPromptLabel: '附加指令（可选）',
    extraPromptPlaceholder: '例如：只做只读分析，不要修改文件；结果用中文分点输出…',
    extraPromptDesc: '追加给模型，用于引导本次执行的方向与行为，不会修改任务原文。',
    toolsLabel: '允许使用工具',
    toolsDesc: '外部任务默认关闭工具，避免未经确认的文件读写与命令执行。',
    start: '开始执行',
    cancel: '取消',
    started: '任务已开始执行',
    rejectTitle: '拒绝这个外部任务？',
    rejectDesc: '拒绝后该任务不会再执行，原因会回传给提交方。',
    reasonLabel: '原因（可选）',
    reasonOutOfScope: '不符合当前使用范围',
    reasonNotEnoughInfo: '信息不足，无法执行',
    reasonSensitive: '涉及敏感内容',
    reasonLater: '暂不处理',
    confirmReject: '确认拒绝',
    rejected: '任务已拒绝',
    keysTitle: '开放 API',
    keysSubtitle: '密钥保存在代理端，并与本插件身份绑定',
    createKey: '创建密钥',
    identityLabel: '当前插件身份',
    connected: '已连接',
    disconnected: '未连接',
    keyActive: '生效中',
    keyRevoked: '已撤销',
    copyPrefix: '复制前缀',
    revoke: '撤销',
    revokeConfirmTitle: '撤销这个密钥？',
    revokeConfirmMsg: '撤销后使用该密钥的第三方系统或命令行将立即无法提交或查询任务。',
    keyCreatedTitle: '密钥已创建',
    keyCreatedHint: '密钥明文只显示这一次，请立即复制保存。',
    copy: '复制',
    saved: '我已保存',
    keyName: '名称',
    keyNamePlaceholder: '例如：订单系统',
    keyExpiry: '有效期',
    expiry30: '30 天',
    expiry90: '90 天',
    expiry365: '365 天',
    expiryNever: '永久（可随时撤销）',
    create: '创建',
    keyNameRequired: '请填写密钥名称',
    copied: '已复制',
    copyFailed: '复制失败',
    keyCreated: '密钥已创建',
    keyRevokedToast: '密钥已撤销',
    actionFailed: '操作失败：{error}',
    loadFailed: '加载失败：{error}',
    identityUnavailable: '当前代理端不支持开放 API，请升级代理端',
    noKeys: '还没有密钥',
    metaCallback: '有回调',
    untitled: '未命名任务',
  },
});
registerTranslations('en', {
  extTaskPanel: {
    toggleTitle: 'External tasks',
    title: 'External tasks',
    subtitle: 'Submitted by external systems or CLI · run manually',
    guide: 'How to integrate',
    guideTitle: 'Open the integration guide: create a key, submit with curl or CLI, fetch results',
    emptyGuideHint: 'External tasks are submitted by external systems or CLI; create an Open API key under "Keys" first',
    keys: 'Keys',
    refresh: 'Sync now',
    synced: 'Synced ({count} tasks)',
    syncFailed: 'Sync failed: {error}',
    searchPlaceholder: 'Search title, text or task id',
    truncatedHint: '{total} total, showing at most {shown} (only older finished tasks are cut)',
    sortLabel: 'Sort',
    sortSubmittedDesc: 'Submitted (newest)',
    sortSubmittedAsc: 'Submitted (oldest)',
    sortTitle: 'Title',
    sortPriority: 'Priority',
    close: 'Close',
    filterPending: 'Pending',
    filterRunning: 'Running',
    filterFinished: 'Finished',
    filterAll: 'All',
    empty: 'No tasks',
    emptyFiltered: 'No tasks under this filter',
    back: 'Back',
    run: 'Run',
    retry: 'Retry',
    detail: 'Details',
    progress: 'View progress',
    result: 'View result',
    statePending: 'Pending',
    stateRunning: 'Running',
    stateSucceeded: 'Succeeded',
    stateFailed: 'Failed',
    stateCanceled: 'Rejected',
    stateExpired: 'Expired',
    taskId: 'Task ID',
    submittedAt: 'Submitted',
    expiresAt: 'Expires',
    sourceAgent: 'Agent',
    sourceKey: 'Key',
    sourceKeyUnknown: 'Unknown key',
    callback: 'Callback',
    callbackOn: 'Configured, will be called on completion',
    callbackOff: 'Not configured, submitter polls for the result',
    session: 'Session',
    question: 'Question',
    runProgress: 'Progress',
    runResult: 'Result',
    noResult: 'No result yet',
    reject: 'Reject',
    viewInSession: 'View in session',
    copyResult: 'Copy result',
    executeTitle: 'Run external task',
    modeNew: 'Run in a new session',
    modeNewDesc: 'Creates a dedicated session so the process and result stay reviewable.',
    modeCurrent: 'Run in current session',
    modeCurrentDesc: 'Continues in the current session; useful when context matters.',
    modeCurrentBusy: 'The current session is still generating; finish or stop it first.',
    modelLabel: 'Model',
    modelEmpty: 'No models configured for this vendor',
    modelLoading: 'Loading…',
    extraPromptLabel: 'Additional instructions (optional)',
    extraPromptPlaceholder: 'e.g. Read-only analysis, do not modify files; answer in bullet points…',
    extraPromptDesc: 'Appended to the prompt to guide how this run behaves; the original task text is unchanged.',
    toolsLabel: 'Allow tools',
    toolsDesc: 'Tools are off by default for external tasks to avoid unconfirmed file or command operations.',
    start: 'Start',
    cancel: 'Cancel',
    started: 'Task started',
    rejectTitle: 'Reject this external task?',
    rejectDesc: 'The task will not run and the reason is returned to the submitter.',
    reasonLabel: 'Reason (optional)',
    reasonOutOfScope: 'Out of scope',
    reasonNotEnoughInfo: 'Not enough information',
    reasonSensitive: 'Sensitive content',
    reasonLater: 'Not now',
    confirmReject: 'Reject',
    rejected: 'Task rejected',
    keysTitle: 'Open API',
    keysSubtitle: 'Keys live on the agent and are bound to this plugin identity',
    createKey: 'Create key',
    identityLabel: 'Plugin identity',
    connected: 'Connected',
    disconnected: 'Disconnected',
    keyActive: 'Active',
    keyRevoked: 'Revoked',
    copyPrefix: 'Copy prefix',
    revoke: 'Revoke',
    revokeConfirmTitle: 'Revoke this key?',
    revokeConfirmMsg: 'Third-party systems or CLI using this key will immediately lose access.',
    keyCreatedTitle: 'Key created',
    keyCreatedHint: 'The secret is shown only once. Copy it now.',
    copy: 'Copy',
    saved: 'Saved',
    keyName: 'Name',
    keyNamePlaceholder: 'e.g. Order system',
    keyExpiry: 'Expires',
    expiry30: '30 days',
    expiry90: '90 days',
    expiry365: '365 days',
    expiryNever: 'Never (revocable)',
    create: 'Create',
    keyNameRequired: 'Key name is required',
    copied: 'Copied',
    copyFailed: 'Copy failed',
    keyCreated: 'Key created',
    keyRevokedToast: 'Key revoked',
    actionFailed: 'Action failed: {error}',
    loadFailed: 'Load failed: {error}',
    identityUnavailable: 'This agent does not support the Open API. Please upgrade it.',
    noKeys: 'No keys yet',
    metaCallback: 'callback',
    untitled: 'Untitled task',
  },
});

const TASK_FILTERS = {
  pending: ['pending'],
  running: ['running'],
  finished: ['succeeded', 'failed', 'canceled', 'expired'],
  all: null,
};

// 入口容器与「收起面板」句柄：断线时需要整块隐藏并收起浮层
let panelContainer = null;
let closePanelFn = null;

/**
 * 入口可见性：与工作目录/终端一致，代理未连接时隐藏整个入口
 * （外部任务本来就依赖代理端存储与轮询，连不上时点开也只会是空列表）
 * @param {boolean} connected
 */
export function updateExternalTasksPanelVisibility(connected) {
  if (!panelContainer) return;
  if (connected) {
    panelContainer.style.display = '';
    return;
  }
  panelContainer.style.display = 'none';
  try { closePanelFn?.(); } catch { /* 面板未就绪时忽略 */ }
}

function send(cmd) {
  return chrome.runtime.sendMessage(cmd);
}

function fmtTime(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString(undefined, {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

function stateLabel(taskState) {
  const map = {
    pending: t('extTaskPanel.statePending'),
    running: t('extTaskPanel.stateRunning'),
    succeeded: t('extTaskPanel.stateSucceeded'),
    failed: t('extTaskPanel.stateFailed'),
    canceled: t('extTaskPanel.stateCanceled'),
    expired: t('extTaskPanel.stateExpired'),
  };
  return map[taskState] || taskState;
}

function stateBadge(taskState) {
  const cls = {
    pending: 'pending', running: 'running', succeeded: 'success',
    failed: 'failed', canceled: 'canceled', expired: 'canceled',
  }[taskState] || 'canceled';
  return `<span class="ext-badge ${cls}">${escapeHtml(stateLabel(taskState))}</span>`;
}

function taskTitle(task) {
  return task.title || (task.text || '').slice(0, 40) || t('extTaskPanel.untitled');
}

/** 提交该任务的密钥名称：代理端按 apiKeyId 解析后随任务下发（老任务/密钥已删时可能为空） */
function keyNameOf(task) {
  return typeof task?.api_key_name === 'string' ? task.api_key_name.trim() : '';
}

/** 切到执行会话并滚动到底部（与定时任务「立即执行」同体验） */
async function openSession(sessionId) {
  if (!sessionId) return;
  try {
    if (state.activeSessionId !== sessionId) {
      const ok = await switchToSession(sessionId);
      if (ok === false || state.activeSessionId !== sessionId) return;
      document.dispatchEvent(new CustomEvent('session-switched', {
        detail: { sessionId, previousSessionId: null, skipScrollRestore: true },
      }));
      const { renderSessionTabs } = await import('./session-manager-ui.js');
      renderSessionTabs();
    }
    setTimeout(() => {
      const chatContainer = document.getElementById('chatContainer');
      if (chatContainer) chatContainer.scrollTop = chatContainer.scrollHeight;
    }, 400);
  } catch { /* 切换失败保持原会话 */ }
}

export function initExternalTasksPanel() {
  const container = document.createElement('div');
  container.className = 'ext-panel-container';
  container.id = 'extPanelContainer';
  container.innerHTML = `
    <style>
      .ext-panel-container { position: relative; display: flex; justify-content: flex-end; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; width: 100%; background: transparent; }
      .ext-panel-toggle { position: relative; background: rgba(var(--brand-rgb), 0.12); color: rgba(var(--brand-rgb), 0.8); border: none; border-radius: 6px 0 0 6px; padding: 8px 4px; cursor: pointer; box-shadow: -1px 1px 4px rgba(var(--overlay-rgb), 0.06); transition: all 0.3s ease; display: flex; align-items: center; justify-content: center; }
      .ext-panel-toggle:hover { background: rgba(var(--brand-rgb), 0.22); color: var(--brand-600); box-shadow: -2px 2px 8px rgba(var(--brand-rgb), 0.18); }
      .ext-panel-toggle svg { width: 16px; height: 16px; }
      .ext-panel-toggle.running svg { animation: ext-spin 1.4s linear infinite; transform-origin: center; transform-box: fill-box; }
      .ext-panel-toggle.running { animation: ext-glow 1.4s ease-in-out infinite; }
      @keyframes ext-spin { to { transform: rotate(360deg); } }
      @keyframes ext-glow { 0%,100% { box-shadow: -2px 2px 8px rgba(var(--brand-rgb), 0.25); } 50% { box-shadow: -2px 2px 16px rgba(var(--brand-rgb), 0.7); } }
      .ext-panel-badge { position: absolute; top: -4px; right: 0; min-width: 14px; height: 14px; padding: 0 3px; border-radius: 7px; background: var(--danger-500); color: #fff; font-size: calc(9px * var(--ui-font-scale, 1)); line-height: 14px; font-weight: 700; text-align: center; display: none; box-shadow: 0 1px 3px var(--shadow-md); }
      .ext-panel-badge.show { display: block; }
      .ext-panel { position: absolute; right: 26px; bottom: -40px; width: min(372px, calc(100vw - 36px)); box-sizing: border-box; max-height: 72vh; background: rgba(var(--surface-rgb), 1); backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px); border: 1px solid var(--border-strong); border-radius: 12px; box-shadow: 0 8px 32px rgba(var(--overlay-rgb), 0.18); display: none; flex-direction: column; overflow: visible; transform: translateY(var(--clamp-y, 0px)); }
      .ext-panel.open { display: flex; }
      .ext-panel-header { display: flex; align-items: center; gap: 6px; padding: 10px 12px; border-bottom: 1px solid var(--border-subtle); flex-shrink: 0; }
      .ext-panel-header .title-wrap { display: flex; flex-direction: column; min-width: 0; flex: 1; }
      .ext-panel-header .title { display: flex; align-items: center; gap: 5px; font-weight: 600; font-size: calc(13px * var(--ui-font-scale, 1)); color: var(--text-primary); }
      .ext-panel-header .subtitle { font-size: calc(10px * var(--ui-font-scale, 1)); color: var(--text-tertiary); margin-top: 1px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ext-panel-count { font-weight: normal; font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--text-tertiary); }
      .ext-panel-header button { border: none; background: transparent; cursor: pointer; font-size: calc(12px * var(--ui-font-scale, 1)); padding: 4px 7px; border-radius: 6px; color: var(--text-secondary); display: inline-flex; align-items: center; gap: 3px; }
      .ext-panel-header button:hover { background: var(--bg-subtle); color: var(--text-primary); }
      .ext-panel-header .key-btn { color: var(--info-500); }
      .ext-refresh-btn.refreshing svg { animation: ext-spin 0.9s linear infinite; }
      .ext-refresh-btn.refreshing { background: var(--bg-subtle); color: var(--info-500); }
      .ext-refresh-btn:disabled { opacity: 0.6; cursor: default; }
      .ext-toolbar { display: flex; align-items: center; gap: 4px; padding: 7px 10px; border-bottom: 1px solid var(--border-subtle); flex-shrink: 0; flex-wrap: wrap; }
      .ext-filter { border: none; background: transparent; color: var(--text-secondary); font-size: calc(11px * var(--ui-font-scale, 1)); padding: 3px 7px; border-radius: 5px; cursor: pointer; white-space: nowrap; }
      .ext-filter:hover { color: var(--text-primary); }
      .ext-filter.active { background: var(--bg-subtle); color: var(--text-primary); font-weight: 600; }
      .ext-filter .n { color: var(--text-tertiary); font-weight: 400; }
      .ext-list-tools { display: flex; align-items: center; gap: 6px; flex: 1 1 100%; margin-top: 2px; }
      .ext-list-tools input { flex: 1; min-width: 0; box-sizing: border-box; border: 1px solid var(--border-default); border-radius: 6px; padding: 4px 7px; font-size: calc(11px * var(--ui-font-scale, 1)); background: var(--bg-surface); color: var(--text-primary); }
      .ext-list-tools input:focus { outline: none; border-color: var(--info-500); }
      .ext-list-tools select { flex: 0 0 auto; max-width: 132px; border: 1px solid var(--border-default); border-radius: 6px; padding: 4px 4px; font-size: calc(11px * var(--ui-font-scale, 1)); background: var(--bg-surface); color: var(--text-secondary); }
      .ext-list { flex: 1; min-height: 0; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 7px; }
      .ext-item { border: 1px solid var(--border-subtle); border-radius: 9px; padding: 9px 10px; cursor: pointer; transition: border-color 0.15s ease, background 0.15s ease; }
      .ext-item:hover { border-color: var(--border-strong); background: var(--bg-subtle); }
      .ext-item .row1 { display: flex; align-items: center; gap: 6px; }
      .ext-item .name { font-weight: 600; font-size: calc(13px * var(--ui-font-scale, 1)); flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ext-item .preview { font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--text-tertiary); margin-top: 3px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
      .ext-item .meta { display: flex; align-items: center; gap: 6px; font-size: calc(10px * var(--ui-font-scale, 1)); color: var(--text-tertiary); margin-top: 5px; flex-wrap: wrap; }
      .ext-item .actions { display: flex; gap: 6px; margin-top: 7px; }
      .ext-item .actions button { border: 1px solid var(--border-default); background: var(--bg-surface); border-radius: 6px; padding: 3px 8px; font-size: calc(11px * var(--ui-font-scale, 1)); cursor: pointer; color: var(--text-secondary); }
      .ext-item .actions button:hover { background: var(--bg-subtle); color: var(--text-primary); }
      .ext-item .actions button.primary { background: var(--info-500); border-color: var(--info-500); color: #fff; }
      .ext-badge { font-size: calc(10px * var(--ui-font-scale, 1)); padding: 1px 6px; border-radius: 4px; flex-shrink: 0; }
      .ext-badge.pending { background: var(--warning-soft-bg, rgba(245,158,11,0.15)); color: var(--warning-strong, #b45309); }
      .ext-badge.running { background: var(--brand-soft-bg); color: var(--info-500); }
      .ext-badge.success { background: var(--success-soft-bg); color: var(--success-strong); }
      .ext-badge.failed { background: var(--danger-soft-bg); color: var(--danger-strong); }
      .ext-badge.canceled { background: var(--border-subtle); color: var(--text-tertiary); }
      .ext-empty { text-align: center; color: var(--text-tertiary); font-size: calc(12px * var(--ui-font-scale, 1)); padding: 26px 0; }
      .ext-guide-link { border: none; background: transparent; padding: 0; font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--brand-500); cursor: pointer; }
      .ext-guide-link:hover, .ext-guide-link:focus-visible { text-decoration: underline; }
      .ext-empty .ext-guide-link { display: block; margin: 8px auto 0; }
      .ext-detail { flex: 1; min-height: 0; overflow-y: auto; padding: 10px 12px 12px; }
      .ext-detail .kv { display: grid; grid-template-columns: 76px 1fr; gap: 4px 8px; font-size: calc(11px * var(--ui-font-scale, 1)); margin: 0 0 10px; }
      .ext-detail .kv dt { color: var(--text-tertiary); }
      .ext-detail .kv dd { margin: 0; color: var(--text-secondary); word-break: break-all; }
      .ext-section-h { font-size: calc(11px * var(--ui-font-scale, 1)); font-weight: 600; color: var(--text-secondary); margin: 10px 0 5px; display: flex; align-items: center; gap: 6px; }
      .ext-block { font-size: calc(12px * var(--ui-font-scale, 1)); line-height: 1.6; color: var(--text-primary); background: var(--bg-subtle); border-radius: 8px; padding: 8px 10px; white-space: pre-wrap; word-break: break-word; max-height: 220px; overflow-y: auto; }
      .ext-block.error { color: var(--danger-strong); background: var(--danger-soft-bg); }
      .ext-progress { display: flex; flex-direction: column; gap: 4px; font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--text-secondary); }
      .ext-progress .item { display: flex; gap: 6px; align-items: baseline; }
      .ext-progress .dot { width: 5px; height: 5px; border-radius: 50%; background: var(--info-500); flex-shrink: 0; margin-top: 5px; }
      .ext-progress .time { color: var(--text-tertiary); flex-shrink: 0; }
      .ext-detail-actions { display: flex; gap: 6px; margin-top: 12px; flex-wrap: wrap; }
      .ext-detail-actions button { border: 1px solid var(--border-default); background: var(--bg-surface); border-radius: 6px; padding: 5px 10px; font-size: calc(12px * var(--ui-font-scale, 1)); cursor: pointer; color: var(--text-secondary); }
      .ext-detail-actions button:hover { background: var(--bg-subtle); color: var(--text-primary); }
      .ext-detail-actions button.primary { background: var(--info-500); border-color: var(--info-500); color: #fff; }
      .ext-detail-actions button.danger { color: var(--danger-500); }
      .ext-identity { border: 1px solid var(--border-subtle); border-radius: 9px; padding: 9px 10px; margin-bottom: 8px; }
      .ext-identity .row { display: flex; align-items: center; gap: 6px; font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--text-secondary); }
      .ext-identity .id { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: calc(10px * var(--ui-font-scale, 1)); color: var(--text-tertiary); margin-top: 4px; word-break: break-all; }
      .ext-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--success-500); }
      .ext-dot.off { background: var(--text-tertiary); }
      .ext-key { border: 1px solid var(--border-subtle); border-radius: 9px; padding: 9px 10px; margin-bottom: 7px; }
      .ext-key .row1 { display: flex; align-items: center; gap: 6px; }
      .ext-key .name { font-weight: 600; font-size: calc(12px * var(--ui-font-scale, 1)); flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ext-key .masked { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: calc(10px * var(--ui-font-scale, 1)); color: var(--text-tertiary); margin-top: 3px; }
      .ext-key .actions { display: flex; gap: 6px; margin-top: 6px; }
      .ext-key .actions button { border: 1px solid var(--border-default); background: var(--bg-surface); border-radius: 6px; padding: 3px 8px; font-size: calc(11px * var(--ui-font-scale, 1)); cursor: pointer; color: var(--text-secondary); }
      .ext-key .actions button.danger { color: var(--danger-500); }
      .ext-modal-overlay { position: fixed; inset: 0; padding: 12px; box-sizing: border-box; background: var(--scrim); display: none; align-items: center; justify-content: center; z-index: 10020; }
      .ext-modal-overlay.open { display: flex; }
      .ext-modal { width: 400px; max-width: 100%; background: var(--elev-surface); border-radius: 12px; max-height: 82vh; display: flex; flex-direction: column; overflow: hidden; box-shadow: var(--elev-float); }
      .ext-modal-header { display: flex; align-items: center; justify-content: space-between; padding: 14px 16px 10px; border-bottom: 1px solid var(--border-subtle); flex-shrink: 0; }
      .ext-modal-header h3 { margin: 0; font-size: calc(14px * var(--ui-font-scale, 1)); }
      .ext-modal-close { border: none; background: transparent; cursor: pointer; font-size: calc(13px * var(--ui-font-scale, 1)); color: var(--text-tertiary); padding: 2px 4px; border-radius: 4px; line-height: 1; }
      .ext-modal-close:hover { background: var(--border-subtle); color: var(--text-secondary); }
      .ext-modal-body { padding: 12px 16px 4px; overflow-y: auto; flex: 1; min-height: 0; }
      .ext-modal .field { margin-bottom: 10px; }
      .ext-modal label { display: block; font-size: calc(12px * var(--ui-font-scale, 1)); color: var(--text-secondary); margin-bottom: 4px; }
      .ext-modal input[type="text"], .ext-modal textarea, .ext-modal select { width: 100%; box-sizing: border-box; border: 1px solid var(--border-default); border-radius: 6px; padding: 7px 9px; font-size: calc(13px * var(--ui-font-scale, 1)); font-family: inherit; }
      .ext-modal textarea { resize: vertical; min-height: 44px; line-height: 1.4; }
      .ext-field-hint { font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--text-tertiary); margin-top: 4px; line-height: 1.5; }
      .ext-modal .modal-actions { display: flex; justify-content: flex-end; gap: 8px; padding: 10px 16px 14px; border-top: 1px solid var(--border-subtle); flex-shrink: 0; }
      .ext-modal .modal-actions button { border: 1px solid var(--border-default); background: var(--bg-surface); border-radius: 6px; padding: 6px 12px; font-size: calc(12px * var(--ui-font-scale, 1)); cursor: pointer; }
      .ext-modal .modal-actions .primary { background: var(--info-500); color: #fff; border-color: var(--info-500); }
      .ext-modal .modal-actions .danger { background: var(--danger-500); color: #fff; border-color: var(--danger-500); }
      .ext-mode { display: flex; gap: 8px; align-items: flex-start; border: 1px solid var(--border-subtle); border-radius: 8px; padding: 9px 10px; margin-bottom: 7px; cursor: pointer; }
      .ext-mode.selected { border-color: var(--info-500); background: var(--brand-soft-bg); }
      .ext-mode.disabled { opacity: 0.55; cursor: not-allowed; }
      .ext-mode .rt { font-size: calc(12px * var(--ui-font-scale, 1)); font-weight: 600; color: var(--text-primary); }
      .ext-mode .rd { font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--text-tertiary); margin-top: 2px; line-height: 1.5; }
      .ext-switch-row { display: flex; align-items: center; gap: 8px; border: 1px solid var(--border-subtle); border-radius: 8px; padding: 9px 10px; }
      .ext-switch-row .grow { flex: 1; }
      .ext-switch-row .st { font-size: calc(12px * var(--ui-font-scale, 1)); font-weight: 600; color: var(--text-primary); }
      .ext-switch-row .sd { font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--text-tertiary); margin-top: 2px; line-height: 1.5; }
      .ext-switch { position: relative; width: 34px; height: 18px; border-radius: 9px; background: var(--border-strong); cursor: pointer; transition: background 0.15s ease; flex-shrink: 0; }
      .ext-switch::after { content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: transform 0.15s ease; }
      .ext-switch.on { background: var(--info-500); }
      .ext-switch.on::after { transform: translateX(16px); }
      .ext-token { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: calc(11px * var(--ui-font-scale, 1)); background: var(--bg-subtle); border-radius: 8px; padding: 8px 10px; word-break: break-all; color: var(--text-primary); }
      .ext-hint { font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--text-tertiary); line-height: 1.6; }
    </style>
    <button class="ext-panel-toggle" id="extPanelToggle" title="${t('extTaskPanel.toggleTitle')}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M4 13h4l2 3h4l2-3h4"/><path d="M4 13V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7"/><path d="M4 13v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/>
      </svg>
      <span class="ext-panel-badge" id="extPanelBadge"></span>
    </button>
    <div class="ext-panel" id="extPanel">
      <div class="ext-panel-header">
        <div class="title-wrap">
          <span class="title">${t('extTaskPanel.title')}<span class="ext-panel-count" id="extPanelCount"></span></span>
          <span class="subtitle" id="extPanelSubtitle">${t('extTaskPanel.subtitle')}</span>
        </div>
        <button class="ext-refresh-btn" id="extRefreshBtn" title="${t('extTaskPanel.refresh')}" aria-label="${t('extTaskPanel.refresh')}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:13px;height:13px;">
            <path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 4v5h-5"/>
          </svg>
        </button>
        <button class="key-btn" id="extKeysBtn" title="${t('extTaskPanel.keysTitle')}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:13px;height:13px;">
            <circle cx="8" cy="12" r="4"/><path d="M12 12h8"/><path d="M17 12v3"/><path d="M20 12v2"/>
          </svg>${t('extTaskPanel.keys')}
        </button>
        <button class="key-btn" id="extKeyCreateBtn" style="display:none;">＋${t('extTaskPanel.createKey')}</button>
        <button class="close-btn" id="extPanelClose" title="${t('extTaskPanel.close')}">✕</button>
      </div>
      <div class="ext-toolbar" id="extToolbar"></div>
      <div class="ext-list" id="extPanelList"></div>
    </div>
  `;
  getSideRailSlot('external').appendChild(container);
  panelContainer = container;

  const overlayExecute = document.createElement('div');
  overlayExecute.className = 'ext-modal-overlay';
  overlayExecute.id = 'extExecuteOverlay';
  overlayExecute.innerHTML = `
    <div class="ext-modal">
      <div class="ext-modal-header">
        <h3>${t('extTaskPanel.executeTitle')}</h3>
        <button type="button" class="ext-modal-close" data-close>✕</button>
      </div>
      <div class="ext-modal-body">
        <div class="ext-mode selected" data-mode="new">
          <div>
            <div class="rt">${t('extTaskPanel.modeNew')}</div>
            <div class="rd">${t('extTaskPanel.modeNewDesc')}</div>
          </div>
        </div>
        <div class="ext-mode" data-mode="current">
          <div>
            <div class="rt">${t('extTaskPanel.modeCurrent')}</div>
            <div class="rd" data-current-desc>${t('extTaskPanel.modeCurrentDesc')}</div>
          </div>
        </div>
        <div class="field"><label>${t('extTaskPanel.modelLabel')}</label><select id="extExecuteModel"></select></div>
        <div class="field">
          <label for="extExecuteExtraPrompt">${t('extTaskPanel.extraPromptLabel')}</label>
          <textarea id="extExecuteExtraPrompt" rows="2" maxlength="4000" placeholder="${escapeHtml(t('extTaskPanel.extraPromptPlaceholder'))}"></textarea>
          <div class="ext-field-hint">${t('extTaskPanel.extraPromptDesc')}</div>
        </div>
        <div class="ext-switch-row">
          <div class="grow">
            <div class="st">${t('extTaskPanel.toolsLabel')}</div>
            <div class="sd">${t('extTaskPanel.toolsDesc')}</div>
          </div>
          <span class="ext-switch" id="extExecuteTools"></span>
        </div>
      </div>
      <div class="modal-actions">
        <button data-close>${t('extTaskPanel.cancel')}</button>
        <button class="primary" id="extExecuteConfirm">${t('extTaskPanel.start')}</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlayExecute);

  const overlayReject = document.createElement('div');
  overlayReject.className = 'ext-modal-overlay';
  overlayReject.id = 'extRejectOverlay';
  overlayReject.innerHTML = `
    <div class="ext-modal">
      <div class="ext-modal-header">
        <h3>${t('extTaskPanel.rejectTitle')}</h3>
        <button type="button" class="ext-modal-close" data-close>✕</button>
      </div>
      <div class="ext-modal-body">
        <div class="ext-hint" style="margin-bottom:8px;">${t('extTaskPanel.rejectDesc')}</div>
        <div class="field"><label>${t('extTaskPanel.reasonLabel')}</label>
          <select id="extRejectReason">
            <option value="">—</option>
            <option value="${t('extTaskPanel.reasonOutOfScope')}">${t('extTaskPanel.reasonOutOfScope')}</option>
            <option value="${t('extTaskPanel.reasonNotEnoughInfo')}">${t('extTaskPanel.reasonNotEnoughInfo')}</option>
            <option value="${t('extTaskPanel.reasonSensitive')}">${t('extTaskPanel.reasonSensitive')}</option>
            <option value="${t('extTaskPanel.reasonLater')}">${t('extTaskPanel.reasonLater')}</option>
          </select>
        </div>
      </div>
      <div class="modal-actions">
        <button data-close>${t('extTaskPanel.cancel')}</button>
        <button class="danger" id="extRejectConfirm">${t('extTaskPanel.confirmReject')}</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlayReject);

  const overlayKey = document.createElement('div');
  overlayKey.className = 'ext-modal-overlay';
  overlayKey.id = 'extKeyOverlay';
  overlayKey.innerHTML = `
    <div class="ext-modal">
      <div class="ext-modal-header">
        <h3 id="extKeyModalTitle">${t('extTaskPanel.createKey')}</h3>
        <button type="button" class="ext-modal-close" data-close>✕</button>
      </div>
      <div class="ext-modal-body">
        <div id="extKeyForm">
          <div class="field"><label>${t('extTaskPanel.keyName')}</label><input type="text" id="extKeyName" placeholder="${t('extTaskPanel.keyNamePlaceholder')}" /></div>
          <div class="field"><label>${t('extTaskPanel.keyExpiry')}</label>
            <select id="extKeyExpiry">
              <option value="30">${t('extTaskPanel.expiry30')}</option>
              <option value="90">${t('extTaskPanel.expiry90')}</option>
              <option value="365">${t('extTaskPanel.expiry365')}</option>
              <option value="0">${t('extTaskPanel.expiryNever')}</option>
            </select>
          </div>
        </div>
        <div id="extKeyResult" style="display:none;">
          <div class="ext-hint" style="margin-bottom:6px;">${t('extTaskPanel.keyCreatedHint')}</div>
          <div class="ext-token" id="extKeyToken"></div>
        </div>
      </div>
      <div class="modal-actions" id="extKeyActions"></div>
    </div>
  `;
  document.body.appendChild(overlayKey);

  const toggle = document.getElementById('extPanelToggle');
  const panel = document.getElementById('extPanel');
  const listEl = document.getElementById('extPanelList');
  const toolbarEl = document.getElementById('extToolbar');
  const countEl = document.getElementById('extPanelCount');
  const subtitleEl = document.getElementById('extPanelSubtitle');
  const badgeEl = document.getElementById('extPanelBadge');
  const keysBtn = document.getElementById('extKeysBtn');
  const keyCreateBtn = document.getElementById('extKeyCreateBtn');

  enablePanelFloat(panel, {
    header: panel.querySelector('.ext-panel-header'),
    minWidth: 320,
    minHeight: 220,
    autoHeight: true,
  });
  const closeBtn = document.getElementById('extPanelClose');
  const fsBtn = createFullscreenButton('close-btn');
  closeBtn.before(fsBtn);
  bindFullscreenButton(fsBtn, panel, {
    headerEl: panel.querySelector('.ext-panel-header'),
    onToggle: (on) => { if (!on) clampPanelToViewport(panel); },
  });

  let tasks = [];
  // 代理端过滤后的任务总数；大于 tasks.length 说明列表被 limit 截断（只截终态任务）
  let truncatedTotal = 0;
  let filter = 'pending';
  // 搜索与排序只存在内存中（与待办面板一致），关闭面板不保留
  let searchQuery = '';
  let sortMode = 'submitted_desc';
  let view = 'list'; // list | detail | keys
  let detailTaskId = null;
  let identityInfo = null;
  let pendingExecuteTask = null;
  let pendingRejectTask = null;
  let execMode = 'new';
  let execUseTools = false;
  let runningTaskIds = new Set();

  function counts() {
    return {
      pending: tasks.filter((x) => x.state === 'pending').length,
      running: tasks.filter((x) => x.state === 'running').length,
      finished: tasks.filter((x) => ['succeeded', 'failed', 'canceled', 'expired'].includes(x.state)).length,
      all: tasks.length,
    };
  }

  function syncBadge() {
    const pending = counts().pending;
    badgeEl.textContent = pending > 99 ? '99+' : String(pending);
    badgeEl.classList.toggle('show', pending > 0);
    countEl.textContent = tasks.length ? `（${tasks.length}）` : '';
    const running = runningTaskIds.size > 0 || counts().running > 0;
    toggle.classList.toggle('running', running);
    toggle.title = running
      ? `${t('extTaskPanel.toggleTitle')} · ${t('extTaskPanel.stateRunning')}`
      : t('extTaskPanel.toggleTitle');
  }

  function visibleTasks() {
    const states = TASK_FILTERS[filter];
    let list = states ? tasks.filter((x) => states.includes(x.state)) : [...tasks];
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((x) => {
        const haystack = [
          taskTitle(x),
          x.text || '',
          x.task_id || '',
          x.metadata ? Object.values(x.metadata).join(' ') : '',
        ].join(' ').toLowerCase();
        return haystack.includes(q);
      });
    }
    const priorityWeight = { high: 0, normal: 1, low: 2 };
    const submittedDesc = (a, b) => (b.submitted_at || 0) - (a.submitted_at || 0);
    if (sortMode === 'submitted_asc') return list.sort((a, b) => submittedDesc(b, a));
    if (sortMode === 'title') {
      return list.sort((a, b) => String(taskTitle(a)).localeCompare(String(taskTitle(b)), 'zh'));
    }
    if (sortMode === 'priority') {
      return list.sort((a, b) => {
        const wa = priorityWeight[a.metadata?.priority] ?? 3;
        const wb = priorityWeight[b.metadata?.priority] ?? 3;
        if (wa !== wb) return wa - wb;
        return submittedDesc(a, b);
      });
    }
    return list.sort(submittedDesc);
  }

  function renderToolbar() {
    const c = counts();
    if (view === 'keys') {
      toolbarEl.style.display = 'none';
      return;
    }
    toolbarEl.style.display = 'flex';
    // 重绘工具栏时保留搜索框的焦点与光标位置（后台轮询会周期性触发重绘）
    const active = document.activeElement;
    const keepSearch = active && active.id === 'extSearchInput';
    const caret = keepSearch ? active.selectionStart : 0;
    toolbarEl.innerHTML = `
      ${[['pending', c.pending], ['running', c.running], ['finished', c.finished], ['all', c.all]]
        .map(([key, n]) => `<button type="button" class="ext-filter ${filter === key ? 'active' : ''}" data-filter="${key}">
          ${t(`extTaskPanel.filter${key.charAt(0).toUpperCase()}${key.slice(1)}`)} <span class="n">(${n})</span>
        </button>`).join('')}
      <div class="ext-list-tools">
        <input type="text" id="extSearchInput" value="${escapeHtml(searchQuery)}" placeholder="${escapeHtml(t('extTaskPanel.searchPlaceholder'))}" autocomplete="off" />
        <select id="extSortSelect" title="${escapeHtml(t('extTaskPanel.sortLabel'))}">
          ${[['submitted_desc', 'sortSubmittedDesc'], ['submitted_asc', 'sortSubmittedAsc'], ['title', 'sortTitle'], ['priority', 'sortPriority']]
            .map(([value, key]) => `<option value="${value}" ${sortMode === value ? 'selected' : ''}>${escapeHtml(t(`extTaskPanel.${key}`))}</option>`).join('')}
        </select>
      </div>
    `;
    if (keepSearch) {
      const input = document.getElementById('extSearchInput');
      if (input) {
        input.focus();
        try { input.setSelectionRange(caret, caret); } catch { /* 忽略 */ }
      }
    }
  }

  function renderList() {
    if (view !== 'list') return;
    const list = visibleTasks();
    if (!list.length) {
      // 空收件箱是最需要指引的时刻：说清任务从哪来，并给出接入指引入口
      const emptyText = tasks.length ? t('extTaskPanel.emptyFiltered') : t('extTaskPanel.empty');
      const guide = tasks.length
        ? ''
        : `<div class="ext-hint" style="margin-top:6px;">${t('extTaskPanel.emptyGuideHint')}</div>
           <button type="button" class="ext-guide-link" data-act="guide" title="${escapeHtml(t('extTaskPanel.guideTitle'))}">${t('extTaskPanel.guide')} ↗</button>`;
      listEl.innerHTML = `<div class="ext-empty">${emptyText}${guide}</div>`;
      return;
    }
    listEl.innerHTML = list.map((task) => {
      const running = task.state === 'running';
      const pending = task.state === 'pending';
      // 失败/过期（含「执行中断」被回收的）允许手动重试：等于用户主动再跑一次同一任务
      const retryable = task.state === 'failed' || task.state === 'expired';
      const actions = pending
        ? `<button class="primary" data-act="run" data-id="${escapeHtml(task.task_id)}">${t('extTaskPanel.run')}</button>
           <button data-act="open" data-id="${escapeHtml(task.task_id)}">${t('extTaskPanel.detail')}</button>`
        : retryable
          ? `<button class="primary" data-act="run" data-id="${escapeHtml(task.task_id)}">${t('extTaskPanel.retry')}</button>
             <button data-act="open" data-id="${escapeHtml(task.task_id)}">${t('extTaskPanel.result')}</button>`
          : `<button data-act="open" data-id="${escapeHtml(task.task_id)}">${running ? t('extTaskPanel.progress') : t('extTaskPanel.result')}</button>`;
      return `
        <div class="ext-item" data-act="open" data-id="${escapeHtml(task.task_id)}">
          <div class="row1">
            <span class="name">${escapeHtml(taskTitle(task))}</span>
            ${stateBadge(task.state)}
          </div>
          <div class="preview">${escapeHtml(task.text || '')}</div>
          <div class="meta">
            <span>${escapeHtml(task.agentName || '')}</span>
            <span>·</span>
            ${keyNameOf(task) ? `<span>${escapeHtml(t('extTaskPanel.sourceKey'))}：${escapeHtml(keyNameOf(task))}</span><span>·</span>` : ''}
            <span>${fmtTime(task.submitted_at)}</span>
            ${task.callback_url ? `<span>· ${t('extTaskPanel.metaCallback')}</span>` : ''}
          </div>
          <div class="actions">${actions}</div>
        </div>
      `;
    }).join('') + (truncatedTotal > tasks.length
      ? `<div class="ext-hint" style="padding:6px 4px 2px;">${escapeHtml(t('extTaskPanel.truncatedHint', { total: truncatedTotal, shown: tasks.length }))}</div>`
      : '');
  }

  function renderDetail() {
    const task = tasks.find((x) => x.task_id === detailTaskId);
    if (!task) { view = 'list'; renderToolbar(); renderList(); return; }
    const finished = ['succeeded', 'failed', 'canceled', 'expired'].includes(task.state);
    const result = task.result || null;
    const hasSession = !!task.executor?.sessionId;

    let actions = '';
    if (task.state === 'pending') {
      actions = `
        <button class="danger" data-act="reject" data-id="${escapeHtml(task.task_id)}">${t('extTaskPanel.reject')}</button>
        <button class="primary" data-act="run" data-id="${escapeHtml(task.task_id)}">${t('extTaskPanel.run')}</button>
      `;
    } else if (task.state === 'failed' || task.state === 'expired') {
      // 失败/过期任务：主操作是重试（重新建会话跑一轮），原始失败结果仍可回看
      actions = `
        <button class="primary" data-act="run" data-id="${escapeHtml(task.task_id)}">${t('extTaskPanel.retry')}</button>
        ${hasSession ? `<button data-act="session" data-id="${escapeHtml(task.task_id)}">${t('extTaskPanel.viewInSession')}</button>` : ''}
        ${result?.content ? `<button data-act="copy" data-id="${escapeHtml(task.task_id)}">${t('extTaskPanel.copyResult')}</button>` : ''}
      `;
    } else if (hasSession) {
      actions = `<button data-act="session" data-id="${escapeHtml(task.task_id)}">${t('extTaskPanel.viewInSession')}</button>
        ${finished && result?.content ? `<button data-act="copy" data-id="${escapeHtml(task.task_id)}">${t('extTaskPanel.copyResult')}</button>` : ''}`;
    }

    listEl.innerHTML = `
      <div class="ext-detail">
        <div class="row1" style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">
          <button type="button" data-act="back" style="border:none;background:transparent;cursor:pointer;color:var(--text-secondary);font-size:calc(12px * var(--ui-font-scale, 1));padding:2px 4px;">← ${t('extTaskPanel.back')}</button>
          <span style="flex:1;font-size:calc(13px * var(--ui-font-scale, 1));font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(taskTitle(task))}</span>
          ${stateBadge(task.state)}
        </div>
        <dl class="kv">
          <dt>${t('extTaskPanel.taskId')}</dt><dd>${escapeHtml(task.task_id)}</dd>
          <dt>${t('extTaskPanel.submittedAt')}</dt><dd>${fmtTime(task.submitted_at)}</dd>
          <dt>${t('extTaskPanel.expiresAt')}</dt><dd>${fmtTime(task.expires_at)}</dd>
          <dt>${t('extTaskPanel.sourceAgent')}</dt><dd>${escapeHtml(task.agentName || '—')}</dd>
          <dt>${t('extTaskPanel.sourceKey')}</dt><dd>${escapeHtml(keyNameOf(task) || (task.api_key_id ? t('extTaskPanel.sourceKeyUnknown') : '—'))}</dd>
          <dt>${t('extTaskPanel.session')}</dt><dd>${escapeHtml(task.executor?.sessionTitle || task.executor?.sessionId || '—')}</dd>
          <dt>${t('extTaskPanel.callback')}</dt><dd>${task.callback_url ? t('extTaskPanel.callbackOn') : t('extTaskPanel.callbackOff')}</dd>
        </dl>
        <div class="ext-section-h">${t('extTaskPanel.question')}</div>
        <div class="ext-block">${escapeHtml(task.text || '')}</div>
        ${(task.progress || []).length ? `
          <div class="ext-section-h">${t('extTaskPanel.runProgress')}</div>
          <div class="ext-progress">
            ${task.progress.map((p) => `<div class="item"><span class="dot"></span><span class="time">${fmtTime(p.at)}</span><span>${escapeHtml(p.text)}</span></div>`).join('')}
          </div>` : ''}
        ${finished && result ? `
          <div class="ext-section-h">${t('extTaskPanel.runResult')}</div>
          <div class="ext-block ${task.state === 'failed' ? 'error' : ''}">${escapeHtml(result.content || result.error || t('extTaskPanel.noResult'))}</div>` : ''}
        ${task.rejected_reason ? `<div class="ext-section-h">${t('extTaskPanel.reject')}</div><div class="ext-block">${escapeHtml(task.rejected_reason)}</div>` : ''}
        <div class="ext-detail-actions">${actions}</div>
      </div>
    `;
  }

  function renderKeys() {
    const info = identityInfo;
    if (!info) {
      listEl.innerHTML = `<div class="ext-empty">${t('extTaskPanel.loadFailed', { error: '—' })}</div>`;
      return;
    }
    if (info.success === false) {
      listEl.innerHTML = `<div class="ext-empty">${escapeHtml(info.error || t('extTaskPanel.identityUnavailable'))}</div>`;
      return;
    }
    const keys = info.keys || [];
    listEl.innerHTML = `
      <div class="ext-detail">
        <div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">
          <button type="button" data-act="back" style="border:none;background:transparent;cursor:pointer;color:var(--text-secondary);font-size:calc(12px * var(--ui-font-scale, 1));padding:2px 4px;">← ${t('extTaskPanel.back')}</button>
          <span style="flex:1"></span>
          <button type="button" class="ext-guide-link" data-act="guide" title="${escapeHtml(t('extTaskPanel.guideTitle'))}">${t('extTaskPanel.guide')} ↗</button>
        </div>
        <div class="ext-identity">
          <div class="row">
            <span style="font-size:calc(11px * var(--ui-font-scale, 1));font-weight:600;">${t('extTaskPanel.identityLabel')}</span>
            <span style="flex:1"></span>
            <span class="ext-dot ${info.identityId ? '' : 'off'}"></span>
            <span style="font-size:calc(10px * var(--ui-font-scale, 1));color:var(--text-tertiary);">${info.identityId ? t('extTaskPanel.connected') : t('extTaskPanel.disconnected')}</span>
          </div>
          <div class="id">${escapeHtml(info.identityId || '—')}</div>
        </div>
        ${keys.length ? keys.map((key) => `
          <div class="ext-key">
            <div class="row1">
              <span class="name">${escapeHtml(key.name || key.id)}</span>
              <span class="ext-badge ${key.status === 'active' ? 'success' : 'canceled'}">${key.status === 'active' ? t('extTaskPanel.keyActive') : t('extTaskPanel.keyRevoked')}</span>
            </div>
            <div class="masked">${escapeHtml(key.masked || '')}</div>
            <div class="meta" style="font-size:calc(10px * var(--ui-font-scale, 1));color:var(--text-tertiary);margin-top:3px;">${fmtTime(key.createdAt)}</div>
            <div class="actions">
              <button data-act="copy-prefix" data-prefix="${escapeHtml(key.prefix || '')}" ${key.status === 'active' ? '' : 'disabled'}>${t('extTaskPanel.copyPrefix')}</button>
              <button class="danger" data-act="revoke-key" data-id="${escapeHtml(key.id)}" ${key.status === 'active' ? '' : 'disabled'}>${t('extTaskPanel.revoke')}</button>
            </div>
          </div>
        `).join('') : `<div class="ext-empty">${t('extTaskPanel.noKeys')}</div>`}
      </div>
    `;
  }

  function render() {
    renderToolbar();
    if (view === 'detail') renderDetail();
    else if (view === 'keys') renderKeys();
    else renderList();
    syncBadge();
  }
  function setView(next) {
    view = next;
    if (next !== 'detail') detailTaskId = null;
    subtitleEl.textContent = next === 'keys'
      ? t('extTaskPanel.keysSubtitle')
      : t('extTaskPanel.subtitle');
    keysBtn.style.display = next === 'keys' ? 'none' : '';
    keyCreateBtn.style.display = next === 'keys' ? '' : 'none';
    render();
  }

  async function loadKeys() {
    try {
      identityInfo = await send({ type: 'EXTERNAL_TASK_KEYS', action: 'identity' });
    } catch (err) {
      identityInfo = { success: false, error: err?.message || String(err) };
    }
    render();
  }

  async function refresh({ force = false } = {}) {
    let ok = false;
    try {
      const res = await send({ type: 'EXTERNAL_TASKS_SYNC', force });
      if (res?.success) {
        tasks = res.tasks || [];
        truncatedTotal = Number(res.total) || tasks.length;
        ok = true;
      }
    } catch { /* 保留上次缓存 */ }
    if (view === 'keys') await loadKeys();
    else render();
    return ok;
  }

  /**
   * 模型下拉：按厂商分组（optgroup），选项值编码 `profileId||model`
   * 执行时把 profileId 作为请求级厂商下发给后台（applyProviderOverride），
   * 只对本次执行生效，不切换全局激活厂商
   */
  async function fillModelOptions(sel) {
    let profiles = [];
    let activeProfileId = '';
    try {
      const st = await getProfilesState();
      profiles = st.profiles || [];
      activeProfileId = st.activeProfileId || '';
    } catch { /* 读取失败退回扁平列表 */ }
    const flat = await chrome.storage.local.get(['customModels']);
    const flatModels = normalizeModels(flat?.customModels);
    if (!profiles.length) {
      const names = new Set([state.currentModel].filter(Boolean));
      flatModels.forEach((m) => names.add(m.name));
      sel.innerHTML = Array.from(names)
        .map((n) => `<option value="||${escapeHtml(n)}">${escapeHtml(n)}</option>`)
        .join('');
      if (state.currentModel) sel.value = `||${state.currentModel}`;
      return;
    }
    // 激活厂商的模型以扁平键 customModels 为准（运行时投影最新），其他厂商读各自配置
    const groups = profiles.map((p) => {
      const models = p.id === activeProfileId && flatModels.length ? flatModels : normalizeModels(p.models);
      return {
        id: p.id,
        name: p.name || p.apiBase || p.id,
        models: [...models].sort((a, b) => compareByName(a.name, b.name)),
      };
    }).sort((a, b) => compareByName(a.name, b.name));
    sel.innerHTML = groups.map((g) => {
      const opts = g.models.length
        ? g.models.map((m) => `<option value="${escapeHtml(`${g.id}||${m.name}`)}">${escapeHtml(m.name)}</option>`).join('')
        : `<option value="" disabled>${escapeHtml(t('extTaskPanel.modelEmpty'))}</option>`;
      return `<optgroup label="${escapeHtml(g.name)}">${opts}</optgroup>`;
    }).join('');
    if (activeProfileId && state.currentModel) sel.value = `${activeProfileId}||${state.currentModel}`;
  }

  function openExecute(task) {
    pendingExecuteTask = task;
    execMode = 'new';
    const busy = state.isGenerating === true;
    const modes = overlayExecute.querySelectorAll('.ext-mode');
    modes.forEach((el) => {
      const isCurrent = el.dataset.mode === 'current';
      el.classList.toggle('disabled', isCurrent && busy);
      el.classList.toggle('selected', el.dataset.mode === execMode);
    });
    const currentDesc = overlayExecute.querySelector('[data-current-desc]');
    if (currentDesc) currentDesc.textContent = busy ? t('extTaskPanel.modeCurrentBusy') : t('extTaskPanel.modeCurrentDesc');
    // 模型下拉：按厂商分组，异步读取配置（读取期间先给占位）
    const sel = document.getElementById('extExecuteModel');
    sel.innerHTML = `<option value="">${t('extTaskPanel.modelLoading')}</option>`;
    fillModelOptions(sel).catch(() => {});
    // 附加指令按任务填写，每次打开都清空，避免把上一个任务的指令错带到新任务
    const extraInput = document.getElementById('extExecuteExtraPrompt');
    if (extraInput) extraInput.value = '';
    document.getElementById('extExecuteTools').classList.toggle('on', execUseTools);
    overlayExecute.classList.add('open');
  }

  function openReject(task) {
    pendingRejectTask = task;
    document.getElementById('extRejectReason').value = '';
    overlayReject.classList.add('open');
  }

  function closeOverlay(el) {
    el.classList.remove('open');
  }

  function buildKeyActions(created) {
    const actionsEl = document.getElementById('extKeyActions');
    if (!created) {
      actionsEl.innerHTML = `<button data-close>${t('extTaskPanel.cancel')}</button>
        <button class="primary" id="extKeyCreateConfirm">${t('extTaskPanel.create')}</button>`;
      document.getElementById('extKeyCreateConfirm').addEventListener('click', confirmCreateKey);
      return;
    }
    actionsEl.innerHTML = `<button id="extKeyCopyToken">${t('extTaskPanel.copy')}</button>
      <button class="primary" data-close>${t('extTaskPanel.saved')}</button>`;
    document.getElementById('extKeyCopyToken').addEventListener('click', () => copyText(created));
  }

  function openKeyCreate() {
    document.getElementById('extKeyForm').style.display = '';
    document.getElementById('extKeyResult').style.display = 'none';
    document.getElementById('extKeyModalTitle').textContent = t('extTaskPanel.createKey');
    document.getElementById('extKeyName').value = '';
    document.getElementById('extKeyExpiry').value = '90';
    buildKeyActions(null);
    overlayKey.classList.add('open');
  }

  async function confirmCreateKey() {
    const name = document.getElementById('extKeyName').value.trim();
    if (!name) { showToast(t('extTaskPanel.keyNameRequired'), 'warning'); return; }
    const expiresInDays = Number(document.getElementById('extKeyExpiry').value) || null;
    const res = await send({ type: 'EXTERNAL_TASK_KEYS', action: 'create', name, expiresInDays });
    if (!res?.success || !res.token) {
      showToast(t('extTaskPanel.actionFailed', { error: res?.error || '—' }), 'error');
      return;
    }
    document.getElementById('extKeyForm').style.display = 'none';
    document.getElementById('extKeyResult').style.display = '';
    document.getElementById('extKeyModalTitle').textContent = t('extTaskPanel.keyCreatedTitle');
    document.getElementById('extKeyToken').textContent = res.token;
    buildKeyActions(res.token);
    showToast(t('extTaskPanel.keyCreated'), 'success');
    loadKeys();
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(t('extTaskPanel.copied'), 'success');
    } catch {
      showToast(t('extTaskPanel.copyFailed'), 'error');
    }
  }

  async function confirmExecute() {
    if (!pendingExecuteTask) return;
    // 选项值形如 `profileId||model`：前半段是厂商配置 id，空串表示沿用当前激活厂商
    const raw = document.getElementById('extExecuteModel').value || '';
    const sep = raw.indexOf('||');
    const providerProfileId = sep >= 0 ? (raw.slice(0, sep) || undefined) : undefined;
    const model = (sep >= 0 ? raw.slice(sep + 2) : raw) || undefined;
    const extraPrompt = (document.getElementById('extExecuteExtraPrompt')?.value || '').trim();
    const res = await send({
      type: 'EXTERNAL_TASK_EXECUTE',
      taskId: pendingExecuteTask.task_id,
      agentId: pendingExecuteTask.agentId,
      mode: execMode,
      sessionId: execMode === 'current' ? state.activeSessionId : undefined,
      model,
      providerProfileId,
      useTools: execUseTools,
      extraPrompt: extraPrompt || undefined,
      // 失败/过期任务走重试通道（代理端只放开 failed/expired → running）
      retry: pendingExecuteTask.state === 'failed' || pendingExecuteTask.state === 'expired',
    });
    if (!res?.success) {
      showToast(t('extTaskPanel.actionFailed', { error: res?.error || '—' }), 'error');
      return;
    }
    closeOverlay(overlayExecute);
    showToast(t('extTaskPanel.started'), 'success');
    if (execMode === 'new' && res.sessionId) await openSession(res.sessionId);
    view = 'list';
    detailTaskId = null;
    refresh({ force: true });
  }

  async function confirmReject() {
    if (!pendingRejectTask) return;
    const reason = document.getElementById('extRejectReason').value || '';
    const res = await send({
      type: 'EXTERNAL_TASK_REJECT',
      taskId: pendingRejectTask.task_id,
      agentId: pendingRejectTask.agentId,
      reason,
    });
    if (!res?.success) {
      showToast(t('extTaskPanel.actionFailed', { error: res?.error || '—' }), 'error');
      return;
    }
    closeOverlay(overlayReject);
    showToast(t('extTaskPanel.rejected'), 'success');
    view = 'list';
    detailTaskId = null;
    refresh({ force: true });
  }

  // ==================== 事件绑定 ====================

  toolbarEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.ext-filter');
    if (!btn) return;
    filter = btn.dataset.filter;
    // 详情/密钥页会占满工具栏下方区域：切筛选时先退回列表，
    // 否则筛选虽已生效，用户看到的还是详情，像点了没反应
    if (view !== 'list') { setView('list'); return; }
    render();
  });

  // 搜索框逐字过滤（只重绘列表，不重建工具栏，避免输入时丢焦点）
  toolbarEl.addEventListener('input', (e) => {
    if (e.target.id !== 'extSearchInput') return;
    searchQuery = e.target.value;
    if (view !== 'list') { setView('list'); return; }
    renderList();
  });
  toolbarEl.addEventListener('change', (e) => {
    if (e.target.id !== 'extSortSelect') return;
    sortMode = e.target.value;
    if (view !== 'list') { setView('list'); return; }
    renderList();
  });

  listEl.addEventListener('click', async (e) => {
    const target = e.target.closest('[data-act]');
    if (!target) return;
    const act = target.dataset.act;
    const taskId = target.dataset.id;
    const task = tasks.find((x) => x.task_id === taskId);

    if (act === 'back') { setView('list'); return; }
    if (act === 'guide') { openGuide(); return; }
    if (act === 'open') {
      detailTaskId = taskId;
      setView('detail');
      return;
    }
    if (act === 'run' && task) { e.stopPropagation(); openExecute(task); return; }
    if (act === 'reject' && task) { openReject(task); return; }
    if (act === 'session' && task?.executor?.sessionId) { openSession(task.executor.sessionId); return; }
    if (act === 'copy' && task?.result?.content) { copyText(task.result.content); return; }
    if (act === 'copy-prefix') { copyText(target.dataset.prefix || ''); return; }
    if (act === 'revoke-key') { openRevokeKey(target.dataset.id); return; }
  });

  let pendingRevokeKeyId = null;
  function openRevokeKey(keyId) {
    pendingRevokeKeyId = keyId;
    const overlay = document.createElement('div');
    overlay.className = 'ext-modal-overlay open';
    overlay.innerHTML = `
      <div class="ext-modal" style="width:360px;">
        <div class="ext-modal-header"><h3>${t('extTaskPanel.revokeConfirmTitle')}</h3></div>
        <div class="ext-modal-body"><div class="ext-hint">${t('extTaskPanel.revokeConfirmMsg')}</div></div>
        <div class="modal-actions">
          <button data-cancel>${t('extTaskPanel.cancel')}</button>
          <button class="danger" data-confirm>${t('extTaskPanel.revoke')}</button>
        </div>
      </div>
    `;
    const close = () => overlay.remove();
    overlay.addEventListener('click', async (ev) => {
      if (ev.target === overlay || ev.target.closest('[data-cancel]')) { close(); return; }
      if (ev.target.closest('[data-confirm]')) {
        const res = await send({ type: 'EXTERNAL_TASK_KEYS', action: 'revoke', keyId: pendingRevokeKeyId });
        close();
        if (res?.success) {
          showToast(t('extTaskPanel.keyRevokedToast'), 'success');
          loadKeys();
        } else {
          showToast(t('extTaskPanel.actionFailed', { error: res?.error || '—' }), 'error');
        }
      }
    });
    document.body.appendChild(overlay);
  }

  overlayExecute.addEventListener('click', (e) => {
    if (e.target === overlayExecute || e.target.closest('[data-close]')) { closeOverlay(overlayExecute); return; }
    const modeEl = e.target.closest('.ext-mode');
    if (modeEl && !modeEl.classList.contains('disabled')) {
      execMode = modeEl.dataset.mode;
      overlayExecute.querySelectorAll('.ext-mode').forEach((el) => el.classList.toggle('selected', el === modeEl));
      return;
    }
    if (e.target.closest('#extExecuteConfirm')) confirmExecute();
    if (e.target.closest('#extExecuteTools')) {
      execUseTools = !execUseTools;
      document.getElementById('extExecuteTools').classList.toggle('on', execUseTools);
      try { chrome.storage.local.set({ [STORAGE_EXEC_USE_TOOLS]: execUseTools }).catch(() => {}); } catch { /* 忽略 */ }
    }
  });

  overlayReject.addEventListener('click', (e) => {
    if (e.target === overlayReject || e.target.closest('[data-close]')) { closeOverlay(overlayReject); return; }
    if (e.target.closest('#extRejectConfirm')) confirmReject();
  });

  overlayKey.addEventListener('click', (e) => {
    if (e.target === overlayKey || e.target.closest('[data-close]')) { closeOverlay(overlayKey); }
  });

  keysBtn.addEventListener('click', () => {
    setView(view === 'keys' ? 'list' : 'keys');
    if (view === 'keys') loadKeys();
  });
  keyCreateBtn.addEventListener('click', openKeyCreate);

  function setPanelOpen(open) {
    if (open) {
      panel.classList.add('open');
      clampPanelToViewport(panel);
      refresh({ force: true });
    } else {
      exitPanelFullscreen(panel);
      panel.classList.remove('open');
      releasePanelClamp(panel);
    }
  }
  closePanelFn = () => setPanelOpen(false);

  toggle.addEventListener('click', () => setPanelOpen(!panel.classList.contains('open')));
  closeBtn.addEventListener('click', () => setPanelOpen(false));

  // 立即同步：跳过 15s 节流强制拉一次代理端任务。
  // 本机代理毫秒级返回，动画几乎看不见 → 保证至少转 600ms，并用 toast 明确告知结果
  const refreshBtn = document.getElementById('extRefreshBtn');
  refreshBtn?.addEventListener('click', async () => {
    if (refreshBtn.disabled) return;
    refreshBtn.disabled = true;
    refreshBtn.classList.add('refreshing');
    const startedAt = Date.now();
    let ok = false;
    try {
      ok = await refresh({ force: true });
    } catch {
      ok = false;
    }
    const wait = 600 - (Date.now() - startedAt);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    refreshBtn.disabled = false;
    refreshBtn.classList.remove('refreshing');
    showToast(
      ok
        ? t('extTaskPanel.synced', { count: tasks.length })
        : t('extTaskPanel.syncFailed', { error: '—' }),
      ok ? 'success' : 'error',
    );
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // 后台执行结束前会问一句：这个任务的结果是不是正展现在用户眼前？
    // 只有「当前会话就是该任务的会话且面板可见」的实例才应答（并把可见性快照带回来，
    // 由后台用权威的窗口焦点 / 活跃 tab 镜像最终裁决）；其余实例静默，避免多面板抢答
    if (message.type === 'EXTERNAL_TASK_RESULT_VISIBLE') {
      const showing = !!message.sessionId
        && message.sessionId === state.activeSessionId
        && document.visibilityState === 'visible';
      if (!showing) return false;
      try {
        sendResponse({ visible: true, snapshot: getFeedbackSnapshot(message.sessionId) });
      } catch { /* 面板已卸载 */ }
      return true;
    }
    if (message.type === 'EXTERNAL_TASK_RUN_STATE' && message.taskId) {
      if (message.running) runningTaskIds.add(message.taskId);
      else runningTaskIds.delete(message.taskId);
      syncBadge();
      if (panel.classList.contains('open') && view !== 'keys') refresh().catch(() => {});
    }
    if (message.type === 'EXTERNAL_TASKS_CHANGED') {
      if (panel.classList.contains('open') && view !== 'keys') refresh().catch(() => {});
    }
    if (message.type === 'EXTERNAL_TASK_SESSION_UPDATED') {
      if (message.sessionId && message.sessionId === state.activeSessionId) {
        setTimeout(() => {
          const chatContainer = document.getElementById('chatContainer');
          if (chatContainer) chatContainer.scrollTop = chatContainer.scrollHeight;
        }, 500);
      }
    }
  });

  // 缓存变化即重算入口状态：面板关闭时后台跑完任务只会更新缓存，
  // 不再靠 RUN_STATE/CHANGED 广播（收不到时图标会一直转圈、角标不消失）
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[STORAGE_EXEC_USE_TOOLS]) {
      execUseTools = !!changes[STORAGE_EXEC_USE_TOOLS].newValue;
      if (overlayExecute.classList.contains('open')) {
        document.getElementById('extExecuteTools').classList.toggle('on', execUseTools);
      }
    }
    if (!changes.externalTasksCache) return;
    const next = changes.externalTasksCache.newValue;
    if (!next || !Array.isArray(next.tasks)) return;
    tasks = next.tasks;
    truncatedTotal = Number(next.total) || tasks.length;
    if (panel.classList.contains('open') && view !== 'keys') render();
    else syncBadge();
  });

  setView('list');
  setPanelOpen(false);
  // 初始可见性：与工作目录/终端一致，代理未连接时隐藏（后续由连接态更新驱动）
  updateExternalTasksPanelVisibility(state.agentPlatform?.connected === true);
  // 首次静默读缓存（秒开），随后后台强制同步一次拿最新
  (async () => {
    try {
      const stored = await chrome.storage.local.get([STORAGE_EXEC_USE_TOOLS]);
      if (stored?.[STORAGE_EXEC_USE_TOOLS] !== undefined) execUseTools = !!stored[STORAGE_EXEC_USE_TOOLS];
    } catch { /* 忽略 */ }
    try {
      const cache = (await chrome.storage.local.get('externalTasksCache'))?.externalTasksCache;
      if (cache?.tasks) { tasks = cache.tasks; render(); }
    } catch { /* 忽略 */ }
    refresh({ force: true });
  })();
}
