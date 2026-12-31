// side_panel/schedule-panel.js - 定时任务管理面板（创建/编辑/删除/启停/立即执行）

import { escapeHtml, showToast, clampPanelToViewport, releasePanelClamp } from './utils.js';
import { bindFullscreenButton, createFullscreenButton, exitPanelFullscreen } from './panel-fullscreen.js';
import { getSideRailSlot } from './side-rail.js';
import { enablePanelFloat } from './panel-float.js';
import { loadSessions } from '../storage/session-store.js';
import { t, registerTranslations } from '../shared/i18n.js';
import state from './state.js';
import { switchToSession } from './session-manager.js';

registerTranslations('zh', {
  schedPanel: {
    toggleTitle: '定时任务',
    toggleRunning: '执行中',
    title: '定时任务',
    aiHint: '除了在这里手动操作，也可以直接和 AI 对话：创建、修改和删除定时任务，以及管理待办任务。',
    newTask: '新建任务',
    close: '关闭',
    empty: '暂无定时任务',
    nameLabel: '任务名称',
    descLabel: '任务描述（可选）',
    promptLabel: '任务指令',
    scheduleLabel: '定时规则',
    scheduleTypeOnce: '一次性',
    scheduleTypeInterval: '间隔',
    scheduleTypeCron: 'Cron 表达式',
    intervalValuePlaceholder: '例如：30m / 2h / 1d',
    cronValuePlaceholder: '例如：0 9 * * *',
    relativeValuePlaceholder: '例如：30',
    onceModeLabel: '执行方式',
    onceModeRelative: '多少分钟后',
    onceModeAbsolute: '指定时间点',
    valueLabelInterval: '间隔时间',
    valueLabelCron: 'Cron 表达式',
    minutesSuffix: ' 分钟后',
    contextUrlLabel: '上下文网页地址（可选）',
    useCurrentPage: '使用当前页面',
    sessionLabel: '宿主会话',
    sessionAuto: '自动（会话被删时自动新建）',
    save: '保存',
    cancel: '取消',
    edit: '编辑',
    editTitle: '编辑任务',
    delete: '删除',
    runNow: '立即执行',
    enable: '启用',
    disable: '停用',
    statusSuccess: '成功',
    statusFailed: '失败',
    statusRunning: '运行中',
    statusDisabled: '已停用',
    nextRun: '下次执行',
    deleted: '任务已删除',
    saved: '任务已保存',
    runNowToast: '已触发执行',
    deleteConfirmTitle: '删除定时任务',
    deleteConfirmMsg: '确定删除任务「{name}」吗？',
    createFailed: '创建任务失败',
    nameRequired: '请填写任务名称',
    promptRequired: '请填写任务指令',
    scheduleRequired: '请填写定时规则',
    loading: '加载中...',
    contextModeLabel: '网页上下文方式',
    contextModeFetch: '抓取网页正文',
    contextModeUrlOnly: '仅使用 URL（不抓正文）',
    maxRunsLabel: '最多执行次数（可选）',
    endAtLabel: '截止时间（可选）',
    runHistoryLabel: '运行历史',
    runHistoryEmpty: '暂无运行记录',
    runCountLabel: '运行历史 ({count})',
    filterAll: '全部',
    filterEnabled: '启用中',
    filterDisabled: '已停用',
    sortLabel: '排序',
    sortCreated: '创建时间',
    sortLastRun: '最近执行',
    sortUpdated: '更新时间',
    emptyFiltered: '没有符合筛选条件的任务',
  },
});

registerTranslations('en', {
  schedPanel: {
    toggleTitle: 'Scheduled tasks',
    toggleRunning: 'Running',
    title: 'Scheduled tasks',
    aiHint: 'Besides doing it here, you can just ask the AI in chat: create, edit and delete scheduled tasks, and manage todos.',
    newTask: 'New task',
    close: 'Close',
    empty: 'No scheduled tasks',
    nameLabel: 'Name',
    descLabel: 'Description (optional)',
    promptLabel: 'Prompt',
    scheduleLabel: 'Schedule',
    scheduleTypeOnce: 'Once',
    scheduleTypeInterval: 'Interval',
    scheduleTypeCron: 'Cron expression',
    intervalValuePlaceholder: 'e.g. 30m / 2h / 1d',
    cronValuePlaceholder: 'e.g. 0 9 * * *',
    relativeValuePlaceholder: 'e.g. 30',
    onceModeLabel: 'Run mode',
    onceModeRelative: 'After some minutes',
    onceModeAbsolute: 'At specific time',
    valueLabelInterval: 'Interval',
    valueLabelCron: 'Cron expression',
    minutesSuffix: ' minutes later',
    contextUrlLabel: 'Context page URL (optional)',
    useCurrentPage: 'Use current page',
    sessionLabel: 'Host session',
    sessionAuto: 'Auto (recreate if deleted)',
    save: 'Save',
    cancel: 'Cancel',
    edit: 'Edit',
    editTitle: 'Edit task',
    delete: 'Delete',
    runNow: 'Run now',
    enable: 'Enable',
    disable: 'Disable',
    statusSuccess: 'Success',
    statusFailed: 'Failed',
    statusRunning: 'Running',
    statusDisabled: 'Disabled',
    nextRun: 'Next run',
    deleted: 'Task deleted',
    saved: 'Task saved',
    runNowToast: 'Execution triggered',
    deleteConfirmTitle: 'Delete scheduled task',
    deleteConfirmMsg: 'Delete task "{name}"?',
    createFailed: 'Failed to create task',
    nameRequired: 'Name is required',
    promptRequired: 'Prompt is required',
    scheduleRequired: 'Schedule is required',
    loading: 'Loading...',
    contextModeLabel: 'Page context mode',
    contextModeFetch: 'Fetch page content',
    contextModeUrlOnly: 'URL only',
    maxRunsLabel: 'Max runs (optional)',
    endAtLabel: 'End time (optional)',
    runHistoryLabel: 'Run history',
    runHistoryEmpty: 'No runs yet',
    runCountLabel: 'Run history ({count})',
    filterAll: 'All',
    filterEnabled: 'Enabled',
    filterDisabled: 'Disabled',
    sortLabel: 'Sort',
    sortCreated: 'Created',
    sortLastRun: 'Last run',
    sortUpdated: 'Updated',
    emptyFiltered: 'No tasks match the filter',
  },
});

function send(cmd) {
  return chrome.runtime.sendMessage(cmd);
}

function fmtTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return d.toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function fmtDuration(ms) {
  if (ms == null) return '';
  if (ms < 1000) return ms + 'ms';
  if (ms < 60000) return (ms / 1000).toFixed(1).replace(/\.0$/, '') + 's';
  return (ms / 60000).toFixed(1).replace(/\.0$/, '') + 'min';
}

function statusText(status) {
  if (status === 'success') return t('schedPanel.statusSuccess');
  if (status === 'failed') return t('schedPanel.statusFailed');
  if (status === 'running') return t('schedPanel.statusRunning');
  return '';
}

function toDatetimeLocal(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function describeSchedule(task) {
  const s = task.schedule || {};
  if (s.type === 'once') {
    if (s.onceMode === 'relative') return t('schedPanel.scheduleTypeOnce') + ' · ' + (s.value || '') + t('schedPanel.minutesSuffix');
    return t('schedPanel.scheduleTypeOnce') + ' · ' + fmtTime(new Date(s.value).getTime());
  }
  if (s.type === 'interval') return t('schedPanel.scheduleTypeInterval') + ' · ' + (s.value || '');
  if (s.type === 'cron') return t('schedPanel.scheduleTypeCron') + ' · ' + (s.value || '');
  return '';
}

function statusBadge(task) {
  if (!task.enabled) return `<span class="sched-badge muted">${t('schedPanel.statusDisabled')}</span>`;
  if (task.lastStatus === 'running') return `<span class="sched-badge running">${t('schedPanel.statusRunning')}</span>`;
  if (task.lastStatus === 'failed') return `<span class="sched-badge failed">${t('schedPanel.statusFailed')}</span>`;
  if (task.lastStatus === 'success') return `<span class="sched-badge success">${t('schedPanel.statusSuccess')}</span>`;
  return '';
}

// 滚动到会话底部（等待/查看定时任务执行结果）
function scrollChatToBottom() {
  const chatContainer = document.getElementById('chatContainer');
  if (chatContainer) chatContainer.scrollTop = chatContainer.scrollHeight;
}

// 立即执行后定位到宿主会话：切换到该会话并滚动到底部，等待执行结果
async function navigateToScheduledSession(sessionId) {
  if (!sessionId) return;
  if (state.activeSessionId !== sessionId) {
    const previousSessionId = state.activeSessionId;
    try {
      const switched = await switchToSession(sessionId);
      if (switched === false || state.activeSessionId !== sessionId) return;
    } catch (e) {
      return;
    }
    document.dispatchEvent(new CustomEvent('session-switched', {
      detail: { sessionId, previousSessionId, skipScrollRestore: true },
    }));
    try {
      const { renderSessionTabs } = await import('./session-manager-ui.js');
      renderSessionTabs();
    } catch (e) { /* 忽略 */ }
  }
  // 等待会话 DOM 重建完成后滚动到底部
  setTimeout(scrollChatToBottom, 500);
}

export function initSchedulePanel() {
  const container = document.createElement('div');
  container.className = 'schedule-panel-container';
  container.id = 'schedulePanelContainer';
  container.innerHTML = `
    <style>
      .schedule-panel-container { position: relative; display: flex; justify-content: flex-end; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; width: 100%; background: transparent; }
      .schedule-panel-toggle { background: rgba(var(--brand-rgb), 0.12); color: rgba(var(--brand-rgb), 0.8); border: none; border-radius: 6px 0 0 6px; padding: 8px 4px; cursor: pointer; font-size: calc(14px * var(--ui-font-scale, 1)); box-shadow: -1px 1px 4px rgba(var(--overlay-rgb), 0.06); transition: all 0.3s ease; display: flex; align-items: center; justify-content: center; }
      .schedule-panel-toggle:hover { background: rgba(var(--brand-rgb), 0.22); color: var(--brand-600); box-shadow: -2px 2px 8px rgba(var(--brand-rgb), 0.18); }
      .schedule-panel-toggle svg { width: 16px; height: 16px; }
      .schedule-panel-toggle.running svg { animation: sched-icon-spin 1.4s linear infinite; transform-origin: center; transform-box: fill-box; }
      .schedule-panel-toggle.running { animation: sched-btn-glow 1.4s ease-in-out infinite; }
      @keyframes sched-icon-spin { to { transform: rotate(360deg); } }
      @keyframes sched-btn-glow { 0%, 100% { box-shadow: -2px 2px 8px rgba(var(--brand-rgb), 0.3); } 50% { box-shadow: -2px 2px 18px rgba(var(--brand-rgb), 0.85); } }
      .schedule-panel { position: absolute; right: 26px; bottom: -40px; width: min(360px, calc(100vw - 36px)); box-sizing: border-box; max-height: 70vh; background: rgba(var(--surface-rgb), 1); backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px); border: 1px solid var(--border-strong); border-radius: 12px; box-shadow: 0 8px 32px rgba(var(--overlay-rgb), 0.18); display: none; flex-direction: column; overflow: visible; transform: translateY(var(--clamp-y, 0px)); }
      .schedule-panel.open { display: flex; }
      .schedule-panel-header { display: flex; align-items: center; gap: 6px; padding: 10px 14px; border-bottom: 1px solid var(--border-subtle); flex-shrink: 0; }
      .schedule-panel-header .title { display: flex; align-items: center; gap: 4px; font-weight: 600; font-size: calc(13px * var(--ui-font-scale, 1)); color: var(--text-primary); flex: 1; }
      /* 标题右侧的 AI 对话提示：只做悬停说明，不占交互 */
      .sched-hint { position: relative; display: inline-flex; align-items: center; flex: none; color: var(--text-tertiary); cursor: help; }
      .sched-hint:hover { color: var(--success-strong); }
      .sched-hint svg { display: block; width: 14px; height: 14px; }
      .sched-hint-tip { position: absolute; left: -10px; top: calc(100% + 6px); z-index: 30; width: max-content; max-width: 210px; padding: 8px 10px; border-radius: 8px; background: var(--tooltip-bg); color: #fff; font-size: calc(12px * var(--ui-font-scale, 1)); font-weight: 400; line-height: 1.55; text-align: left; white-space: normal; box-shadow: 0 6px 20px rgba(0, 0, 0, 0.22); opacity: 0; visibility: hidden; transform: translateY(-2px); transition: opacity 0.15s ease, transform 0.15s ease, visibility 0s linear; pointer-events: none; }
      .sched-hint:hover .sched-hint-tip { opacity: 1; visibility: visible; transform: none; transition-delay: 0.35s; }
      .schedule-panel-count { font-weight: normal; font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--text-tertiary); }
      .schedule-panel-header button { border: none; background: transparent; cursor: pointer; font-size: calc(13px * var(--ui-font-scale, 1)); padding: 4px 8px; border-radius: 6px; }
      .schedule-panel-header .new-btn { color: var(--text-inverse); background: var(--info-500); }
      .schedule-panel-header .close-btn { color: var(--text-tertiary); }
      .sched-toolbar { display: flex; align-items: center; gap: 6px; row-gap: 6px; flex-wrap: wrap; padding: 8px 12px; border-bottom: 1px solid var(--border-subtle); flex-shrink: 0; }
      .sched-filter-group { display: flex; gap: 2px; background: var(--bg-subtle); border-radius: 6px; padding: 2px; }
      .sched-filter-btn { border: none; background: transparent; color: var(--text-secondary); font-size: calc(11px * var(--ui-font-scale, 1)); padding: 3px 8px; border-radius: 4px; cursor: pointer; white-space: nowrap; }
      .sched-filter-btn:hover { color: var(--text-primary); }
      .sched-filter-btn.active { background: var(--bg-surface); color: var(--text-primary); font-weight: 600; box-shadow: 0 1px 2px rgba(var(--overlay-rgb), 0.12); }
      .sched-sort-wrap { margin-left: auto; display: flex; align-items: center; gap: 4px; }
      .sched-sort-wrap label { font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--text-tertiary); }
      .sched-sort { border: 1px solid var(--border-default); background: var(--bg-surface); color: var(--text-secondary); font-size: calc(11px * var(--ui-font-scale, 1)); border-radius: 6px; padding: 3px 4px; cursor: pointer; }
      .schedule-panel-list { flex: 1; min-height: 0; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 8px; }
      .sched-item { border: 1px solid var(--border-subtle); border-radius: 10px; padding: 10px 12px; }
      .sched-item .row1 { display: flex; align-items: center; gap: 8px; }
      .sched-item .name { font-weight: 600; font-size: calc(14px * var(--ui-font-scale, 1)); flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .sched-item .desc { font-size: calc(12px * var(--ui-font-scale, 1)); color: var(--text-tertiary); margin-top: 2px; }
      .sched-item .meta { font-size: calc(12px * var(--ui-font-scale, 1)); color: var(--text-secondary); margin-top: 4px; }
      .sched-item .actions { display: flex; gap: 6px; margin-top: 8px; }
      .sched-item .actions button { border: 1px solid var(--border-default); background: var(--bg-surface); border-radius: 6px; padding: 4px 8px; font-size: calc(12px * var(--ui-font-scale, 1)); cursor: pointer; }
      .sched-item .actions button:hover { background: var(--bg-subtle); }
      .sched-item .actions button.danger { color: var(--danger-500); }
      .sched-item .actions button.primary { color: var(--info-500); }
      .sched-badge { font-size: calc(11px * var(--ui-font-scale, 1)); padding: 2px 6px; border-radius: 4px; }
      .sched-badge.success { background: var(--success-soft-bg); color: var(--success-strong); }
      .sched-badge.failed { background: var(--danger-soft-bg); color: var(--danger-strong); }
      .sched-badge.running { background: var(--brand-soft-bg); color: var(--info-500); }
      .sched-badge.muted { background: var(--border-subtle); color: var(--text-tertiary); }
      .sched-empty { text-align: center; color: var(--text-tertiary); font-size: calc(13px * var(--ui-font-scale, 1)); padding: 24px 0; }
      .sched-history { margin-top: 8px; border-top: 1px dashed var(--border-subtle); padding-top: 6px; }
      .sched-run { display: flex; align-items: center; gap: 6px; font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--text-secondary); padding: 3px 0; }
      .sched-run .time { color: var(--text-tertiary); }
      .sched-run .dur { color: var(--text-tertiary); }
      .sched-run .err { display: block; color: var(--danger-strong); margin-left: 4px; flex-basis: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .sched-run .dot { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }
      .sched-run .dot.success { background: var(--success-500); }
      .sched-run .dot.failed { background: var(--danger-strong); }
      .sched-run .dot.running { background: var(--info-500); }
      .sched-history-btn { border: none; background: transparent; color: var(--text-tertiary); font-size: calc(11px * var(--ui-font-scale, 1)); cursor: pointer; padding: 0; }
      .sched-modal-overlay { position: fixed; inset: 0; padding: 12px; box-sizing: border-box; background: var(--shadow-lg); display: none; align-items: center; justify-content: center; z-index: 10020; }
      .sched-modal-overlay.open { display: flex; }
      .sched-modal { width: 400px; max-width: 100%; background: var(--bg-surface); border-radius: 12px; max-height: 80vh; display: flex; flex-direction: column; overflow: hidden; }
      .sched-modal-header { display: flex; align-items: center; justify-content: space-between; padding: 16px 16px 12px; border-bottom: 1px solid var(--border-subtle); flex-shrink: 0; }
      .sched-modal-header h3 { margin: 0; font-size: calc(15px * var(--ui-font-scale, 1)); }
      .sched-modal-close { border: none; background: transparent; cursor: pointer; font-size: calc(14px * var(--ui-font-scale, 1)); color: var(--text-tertiary); padding: 2px 4px; border-radius: 4px; line-height: 1; }
      .sched-modal-close:hover { background: var(--border-subtle); color: var(--text-secondary); }
      .sched-modal-body { padding: 12px 16px 4px; overflow-y: auto; flex: 1; min-height: 0; }
      .sched-modal .field { margin-bottom: 10px; }
      .sched-modal label { display: block; font-size: calc(12px * var(--ui-font-scale, 1)); color: var(--text-secondary); margin-bottom: 4px; }
      .sched-modal input, .sched-modal textarea, .sched-modal select { width: 100%; box-sizing: border-box; border: 1px solid var(--border-default); border-radius: 6px; padding: 7px 9px; font-size: calc(13px * var(--ui-font-scale, 1)); }
      .sched-url-row { display: flex; gap: 6px; align-items: center; }
      .sched-url-row input { flex: 1; }
      .sched-use-current { white-space: nowrap; border: 1px solid var(--border-default); background: var(--bg-subtle); border-radius: 6px; padding: 7px 10px; font-size: calc(12px * var(--ui-font-scale, 1)); cursor: pointer; color: var(--info-500); }
      .sched-use-current:hover { background: var(--brand-soft-bg); }
      .sched-modal textarea { resize: vertical; min-height: 64px; }
      .sched-modal .row { display: flex; gap: 8px; }
      .sched-modal .row .field { flex: 1; }
      .sched-modal .modal-actions { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 16px 16px; border-top: 1px solid var(--border-subtle); flex-shrink: 0; }
      .sched-modal .modal-actions button { border: 1px solid var(--border-default); background: var(--bg-surface); border-radius: 6px; padding: 7px 14px; font-size: calc(13px * var(--ui-font-scale, 1)); cursor: pointer; }
      .sched-modal .modal-actions .primary { background: var(--info-500); color: var(--text-inverse); border-color: var(--info-500); }
    </style>
    <button class="schedule-panel-toggle" id="schedulePanelToggle" title="${t('schedPanel.toggleTitle')}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/>
      </svg>
    </button>
    <div class="schedule-panel" id="schedulePanel">
      <div class="schedule-panel-header">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px;color:var(--success-strong);">
          <circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/>
        </svg>
        <span class="title">${t('schedPanel.title')}<span class="sched-hint">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 7.6v.01"/>
          </svg>
          <span class="sched-hint-tip">${t('schedPanel.aiHint')}</span>
        </span></span>
        <span class="schedule-panel-count" id="schedulePanelCount"></span>
        <button class="new-btn" id="scheduleNewTask">${t('schedPanel.newTask')}</button>
        <button class="close-btn" id="schedulePanelClose" title="${t('schedPanel.close')}">✕</button>
      </div>
      <div class="sched-toolbar">
        <div class="sched-filter-group" id="schedFilterGroup">
          <button type="button" class="sched-filter-btn active" data-filter="all">${t('schedPanel.filterAll')}</button>
          <button type="button" class="sched-filter-btn" data-filter="enabled">${t('schedPanel.filterEnabled')}</button>
          <button type="button" class="sched-filter-btn" data-filter="disabled">${t('schedPanel.filterDisabled')}</button>
        </div>
        <div class="sched-sort-wrap">
          <label for="schedSortSelect">${t('schedPanel.sortLabel')}</label>
          <select class="sched-sort" id="schedSortSelect">
            <option value="created">${t('schedPanel.sortCreated')}</option>
            <option value="lastRun">${t('schedPanel.sortLastRun')}</option>
            <option value="updated">${t('schedPanel.sortUpdated')}</option>
          </select>
        </div>
      </div>
      <div class="schedule-panel-list" id="schedulePanelList"></div>
    </div>
    `;
  getSideRailSlot('schedule').appendChild(container);

  const modalOverlay = document.createElement('div');
  modalOverlay.className = 'sched-modal-overlay';
  modalOverlay.id = 'scheduleModalOverlay';
  modalOverlay.innerHTML = `
    <div class="sched-modal">
      <div class="sched-modal-header">
        <h3 id="scheduleModalTitle"></h3>
        <button type="button" class="sched-modal-close" id="scheduleModalCloseBtn" title="${t('schedPanel.close')}">✕</button>
      </div>
      <div class="sched-modal-body">
        <div class="field"><label>${t('schedPanel.nameLabel')}</label><input type="text" id="schedFormName" /></div>
        <div class="field"><label>${t('schedPanel.descLabel')}</label><input type="text" id="schedFormDesc" /></div>
        <div class="field"><label>${t('schedPanel.promptLabel')}</label><textarea id="schedFormPrompt"></textarea></div>
        <div class="field"><label>${t('schedPanel.scheduleLabel')}</label>
          <select id="schedFormType">
            <option value="once">${t('schedPanel.scheduleTypeOnce')}</option>
            <option value="interval">${t('schedPanel.scheduleTypeInterval')}</option>
            <option value="cron">${t('schedPanel.scheduleTypeCron')}</option>
          </select>
        </div>
        <div class="field" id="schedOnceModeWrap" style="display:none;"><label>${t('schedPanel.onceModeLabel')}</label>
          <select id="schedFormOnceMode">
            <option value="relative">${t('schedPanel.onceModeRelative')}</option>
            <option value="absolute">${t('schedPanel.onceModeAbsolute')}</option>
          </select>
        </div>
        <div class="field"><label id="schedValueLabel">${t('schedPanel.valueLabelInterval')}</label><input type="text" id="schedFormValue" /></div>
        <div class="row" id="schedEndWrap" style="display:none;">
          <div class="field"><label>${t('schedPanel.maxRunsLabel')}</label><input type="number" id="schedFormMaxRuns" min="1" /></div>
          <div class="field"><label>${t('schedPanel.endAtLabel')}</label><input type="datetime-local" id="schedFormEndAt" /></div>
        </div>
        <div class="field"><label>${t('schedPanel.contextUrlLabel')}</label>
          <div class="sched-url-row">
            <input type="text" id="schedFormUrl" placeholder="https://" />
            <button type="button" class="sched-use-current" id="schedUseCurrentPage">${t('schedPanel.useCurrentPage')}</button>
          </div>
        </div>
        <div class="field"><label>${t('schedPanel.contextModeLabel')}</label>
          <select id="schedFormContextMode">
            <option value="fetch">${t('schedPanel.contextModeFetch')}</option>
            <option value="url_only">${t('schedPanel.contextModeUrlOnly')}</option>
          </select>
        </div>
        <div class="field"><label>${t('schedPanel.sessionLabel')}</label><select id="schedFormSession"></select></div>
      </div>
      <div class="modal-actions">
        <button id="scheduleModalCancel">${t('schedPanel.cancel')}</button>
        <button class="primary" id="scheduleModalSave">${t('schedPanel.save')}</button>
      </div>
    </div>
  `;
  document.body.appendChild(modalOverlay);

  const toggle = document.getElementById('schedulePanelToggle');
  const panel = document.getElementById('schedulePanel');

  // 支持标题栏拖拽移动 + 右下角拖拽缩放；默认随任务列表自动调整高度（手动缩放过才固定）
  enablePanelFloat(panel, {
    header: panel.querySelector('.schedule-panel-header'),
    minWidth: 300,
    minHeight: 220,
    autoHeight: true,
  });

  // 正在执行的任务 ID 集合（可能有多个任务并发执行）
  const runningTaskIds = new Set();
  function syncToggleRunning() {
    const running = runningTaskIds.size > 0;
    toggle.classList.toggle('running', running);
    toggle.title = running
      ? `${t('schedPanel.toggleTitle')} · ${t('schedPanel.toggleRunning')}`
      : t('schedPanel.toggleTitle');
  }
  const closeBtn = document.getElementById('schedulePanelClose');
  // 全屏：退出后重新夹取一次位置，避免全屏期间窗口尺寸变化留下偏差
  const fsBtn = createFullscreenButton('close-btn');
  closeBtn.before(fsBtn);
  bindFullscreenButton(fsBtn, panel, {
    headerEl: panel.querySelector('.schedule-panel-header'),
    onToggle: (on) => {
      if (!on) clampPanelToViewport(panel);
    },
  });
  const newBtn = document.getElementById('scheduleNewTask');
  const listEl = document.getElementById('schedulePanelList');
  const overlay = document.getElementById('scheduleModalOverlay');
  const modalTitle = document.getElementById('scheduleModalTitle');
  const cancelBtn = document.getElementById('scheduleModalCancel');
  const saveBtn = document.getElementById('scheduleModalSave');
  const typeSel = document.getElementById('schedFormType');
  const valueInput = document.getElementById('schedFormValue');
  const onceModeSel = document.getElementById('schedFormOnceMode');
  const onceModeWrap = document.getElementById('schedOnceModeWrap');
  const valueLabel = document.getElementById('schedValueLabel');
  const endWrap = document.getElementById('schedEndWrap');

  let editingTask = null;

  // 面板视图偏好：筛选（全部/启用/停用）+ 排序字段，记住上次选择
  const VIEW_PREF_KEY = 'schedPanelView';
  let viewFilter = 'all';
  let viewSort = 'created';
  // 最近一次加载的任务列表：切换筛选/排序时只重渲染，不重新请求
  let latestTasks = [];
  const filterGroup = document.getElementById('schedFilterGroup');
  const sortSelect = document.getElementById('schedSortSelect');

  function toMs(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    const parsed = Date.parse(value || '');
    return Number.isFinite(parsed) ? parsed : 0;
  }

  // 三种排序都按倒序：最新的在最上面。改动一个任务会刷新 updatedAt，
  // 因此「更新时间」能把刚编辑/刚跑完的任务顶到前面。
  function sortTimeOf(task) {
    if (viewSort === 'lastRun') {
      // 从未执行过的任务没有 lastRunAt，回落到创建时间，避免全部沉到底部
      return toMs(task.lastRunAt) || toMs(task.createdAt);
    }
    if (viewSort === 'updated') return toMs(task.updatedAt) || toMs(task.createdAt);
    return toMs(task.createdAt);
  }

  function syncViewControls() {
    filterGroup.querySelectorAll('.sched-filter-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.filter === viewFilter);
    });
    sortSelect.value = viewSort;
  }

  function saveViewPref() {
    try {
      // chrome.storage.local.set 返回 Promise，同步 try/catch 抓不到 rejection
      Promise.resolve(chrome.storage.local.set({ [VIEW_PREF_KEY]: { filter: viewFilter, sort: viewSort } }))
        .catch(() => { /* 存储不可用时仅本次生效 */ });
    } catch { /* 存储不可用时仅本次生效 */ }
  }

  filterGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('.sched-filter-btn');
    if (!btn || btn.dataset.filter === viewFilter) return;
    viewFilter = btn.dataset.filter;
    syncViewControls();
    saveViewPref();
    renderTasks(latestTasks);
  });

  sortSelect.addEventListener('change', () => {
    viewSort = sortSelect.value;
    saveViewPref();
    renderTasks(latestTasks);
  });

  (async () => {
    try {
      const stored = (await chrome.storage.local.get(VIEW_PREF_KEY))?.[VIEW_PREF_KEY];
      if (stored?.filter === 'enabled' || stored?.filter === 'disabled' || stored?.filter === 'all') viewFilter = stored.filter;
      if (stored?.sort === 'lastRun' || stored?.sort === 'updated' || stored?.sort === 'created') viewSort = stored.sort;
    } catch { /* 用默认值 */ }
    syncViewControls();
    if (latestTasks.length) renderTasks(latestTasks);
  })();

  function updateScheduleInputs() {
    const type = typeSel.value;
    const onceMode = onceModeSel.value;
    onceModeWrap.style.display = (type === 'once') ? '' : 'none';
    endWrap.style.display = (type === 'interval') ? '' : 'none';

    if (type === 'once') {
      if (onceMode === 'relative') {
        valueLabel.textContent = t('schedPanel.onceModeRelative');
        valueInput.type = 'text';
        valueInput.placeholder = t('schedPanel.relativeValuePlaceholder');
      } else {
        valueLabel.textContent = t('schedPanel.onceModeAbsolute');
        valueInput.type = 'datetime-local';
        valueInput.placeholder = '';
      }
    } else if (type === 'interval') {
      valueLabel.textContent = t('schedPanel.valueLabelInterval');
      valueInput.type = 'text';
      valueInput.placeholder = t('schedPanel.intervalValuePlaceholder');
    } else {
      valueLabel.textContent = t('schedPanel.valueLabelCron');
      valueInput.type = 'text';
      valueInput.placeholder = t('schedPanel.cronValuePlaceholder');
    }
  }

  function setPanelOpen(open) {
    if (open) {
      panel.classList.add('open');
      clampPanelToViewport(panel);
      refreshTaskList();
    } else {
      exitPanelFullscreen(panel);
      panel.classList.remove('open');
      releasePanelClamp(panel);
    }
  }

  toggle.addEventListener('click', () => {
    setPanelOpen(!panel.classList.contains('open'));
  });
  closeBtn.addEventListener('click', () => setPanelOpen(false));

  typeSel.addEventListener('change', updateScheduleInputs);
  onceModeSel.addEventListener('change', updateScheduleInputs);
  document.getElementById('scheduleModalCloseBtn').addEventListener('click', closeForm);
  cancelBtn.addEventListener('click', closeForm);
  saveBtn.addEventListener('click', submitForm);
  newBtn.addEventListener('click', () => openTaskForm(null));

  const useCurrentBtn = document.getElementById('schedUseCurrentPage');
  useCurrentBtn.addEventListener('click', async () => {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const url = tabs?.[0]?.url || '';
      if (url) document.getElementById('schedFormUrl').value = url;
    } catch { /* 非扩展上下文 */ }
  });

  async function refreshTaskList() {
    try {
      const res = await send({ type: 'SCHEDULED_TASK_LIST' });
      const tasks = res?.tasks || [];
      renderTasks(tasks);
      // 以任务列表中的运行状态为准同步入口图标（覆盖侧边栏晚于任务启动的场景）
      runningTaskIds.clear();
      tasks.forEach((task) => { if (task.lastStatus === 'running') runningTaskIds.add(task.id); });
      syncToggleRunning();
    } catch (e) {
      listEl.innerHTML = `<div class="sched-empty">${escapeHtml(String(e?.message || e))}</div>`;
    }
  }

  function renderRunHistory(runs) {
    if (!runs || !runs.length) return `<div class="sched-history"><div class="sched-run">${t('schedPanel.runHistoryEmpty')}</div></div>`;
    const items = runs.slice().reverse().map((r) => `
      <div class="sched-run">
        <span class="dot ${escapeHtml(r.status || '')}"></span>
        <span class="time">${escapeHtml(fmtTime(r.startedAt))}</span>
        <span>${escapeHtml(statusText(r.status))}</span>
        <span class="dur">${escapeHtml(fmtDuration(r.durationMs))}</span>
        ${r.error ? `<span class="err" title="${escapeHtml(r.error)}">${escapeHtml(r.error)}</span>` : ''}
      </div>
    `).join('');
    return `<div class="sched-history">${items}</div>`;
  }

  function renderTasks(tasks) {
    latestTasks = Array.isArray(tasks) ? tasks : [];
    const filtered = latestTasks.filter((task) => {
      if (viewFilter === 'enabled') return task.enabled !== false;
      if (viewFilter === 'disabled') return task.enabled === false;
      return true;
    });
    // 排序：时间倒序（新的在上面）；同时间按创建时间兜底，保证顺序稳定
    const shown = filtered.slice().sort((a, b) => {
      const diff = sortTimeOf(b) - sortTimeOf(a);
      if (diff !== 0) return diff;
      return toMs(b.createdAt) - toMs(a.createdAt);
    });

    const countEl = document.getElementById('schedulePanelCount');
    if (countEl) {
      if (!latestTasks.length) countEl.textContent = '';
      else if (viewFilter === 'all') countEl.textContent = `(${latestTasks.length})`;
      else countEl.textContent = `(${shown.length}/${latestTasks.length})`;
    }

    if (!latestTasks.length) {
      listEl.innerHTML = `<div class="sched-empty">${t('schedPanel.empty')}</div>`;
      return;
    }
    if (!shown.length) {
      listEl.innerHTML = `<div class="sched-empty">${t('schedPanel.emptyFiltered')}</div>`;
      return;
    }
    listEl.innerHTML = shown.map((task) => {
      const runCount = task.runHistory?.length || 0;
      const historyBtn = runCount > 0
        ? `<button class="sched-history-btn" data-act="history">${t('schedPanel.runCountLabel', { count: runCount })}</button>`
        : '';
      return `
      <div class="sched-item" data-id="${escapeHtml(task.id)}">
        <div class="row1">
          <span class="name" title="${escapeHtml(task.name)}">${escapeHtml(task.name)}</span>
          ${statusBadge(task)}
        </div>
        ${task.description ? `<div class="desc">${escapeHtml(task.description)}</div>` : ''}
        <div class="meta">${escapeHtml(describeSchedule(task))}</div>
        <div class="meta">${t('schedPanel.nextRun')}: ${escapeHtml(fmtTime(task.nextRunAt))}</div>
        ${historyBtn}
        <div class="sched-history" data-history style="display:none;">${renderRunHistory(task.runHistory)}</div>
        <div class="actions">
          <button data-act="toggle" class="${task.enabled ? 'danger' : 'primary'}">${task.enabled ? t('schedPanel.disable') : t('schedPanel.enable')}</button>
          <button data-act="run" class="primary">${t('schedPanel.runNow')}</button>
          <button data-act="edit">${t('schedPanel.edit')}</button>
          <button data-act="delete" class="danger">${t('schedPanel.delete')}</button>
        </div>
      </div>
    `}).join('');
  }

  listEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const item = btn.closest('.sched-item');
    const id = item?.dataset.id;
    if (!id) return;
    const act = btn.dataset.act;

    if (act === 'toggle') {
      const all = await loadTaskMap();
      const task = all[id];
      if (!task) return;
      await send({ type: 'SCHEDULED_TASK_TOGGLE', id, enabled: !task.enabled });
      refreshTaskList();
    } else if (act === 'run') {
      const res = await send({ type: 'SCHEDULED_TASK_RUN_NOW', id });
      if (res?.success) {
        showToast(t('schedPanel.runNowToast'), 'success');
        navigateToScheduledSession(res.sessionId);
        setTimeout(refreshTaskList, 1500);
      } else {
        showToast(res?.error || t('schedPanel.createFailed'), 'error');
      }
    } else if (act === 'history') {
      const historyEl = item.querySelector('[data-history]');
      if (historyEl) historyEl.style.display = historyEl.style.display === 'none' ? '' : 'none';
    } else if (act === 'edit') {
      const all = await loadTaskMap();
      openTaskForm(all[id]);
    } else if (act === 'delete') {
      const all = await loadTaskMap();
      const task = all[id];
      const ok = await window.showCustomConfirm(
        t('schedPanel.deleteConfirmMsg', { name: task?.name || '' }),
        t('schedPanel.deleteConfirmTitle')
      );
      if (ok) {
        await send({ type: 'SCHEDULED_TASK_DELETE', id });
        showToast(t('schedPanel.deleted'), 'success');
        refreshTaskList();
      }
    }
  });

  async function loadTaskMap() {
    const res = await send({ type: 'SCHEDULED_TASK_LIST' });
    const map = {};
    (res?.tasks || []).forEach((t) => { map[t.id] = t; });
    return map;
  }

  async function openTaskForm(task) {
    editingTask = task || null;
    modalTitle.textContent = task ? t('schedPanel.editTitle') : t('schedPanel.newTask');
    document.getElementById('schedFormName').value = task?.name || '';
    document.getElementById('schedFormDesc').value = task?.description || '';
    document.getElementById('schedFormPrompt').value = task?.prompt || '';
    document.getElementById('schedFormUrl').value = task?.contextUrl || '';
    typeSel.value = task?.schedule?.type || 'interval';
    onceModeSel.value = task?.schedule?.onceMode || 'relative';
    updateScheduleInputs();
    valueInput.value = task?.schedule?.value || '';
    document.getElementById('schedFormContextMode').value = task?.contextMode || 'fetch';
    document.getElementById('schedFormMaxRuns').value = task?.maxRuns ?? '';
    document.getElementById('schedFormEndAt').value = task?.endAt ? toDatetimeLocal(task.endAt) : '';

    // 会话选择器
    const sessionSel = document.getElementById('schedFormSession');
    let options = `<option value="">${t('schedPanel.sessionAuto')}</option>`;
    try {
      const { list } = await loadSessions();
      // 会话按时间倒序：最新的排在最上面
      const sorted = [...list].sort((a, b) => {
        const ao = a.order ?? 0;
        const bo = b.order ?? 0;
        if (ao !== bo) return bo - ao;
        return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
      });
      for (const s of sorted) {
        const selected = task?.sessionId === s.id ? 'selected' : '';
        const label = escapeHtml(s.title || s.id);
        options += `<option value="${escapeHtml(s.id)}" ${selected}>${label}</option>`;
      }
    } catch { /* 会话加载失败时仅提供自动选项 */ }
    sessionSel.innerHTML = options;

    overlay.classList.add('open');
  }

  function closeForm() {
    overlay.classList.remove('open');
    editingTask = null;
  }

  async function submitForm() {
    const name = document.getElementById('schedFormName').value.trim();
    const prompt = document.getElementById('schedFormPrompt').value.trim();
    const type = typeSel.value;
    const value = valueInput.value.trim();

    if (!name) { showToast(t('schedPanel.nameRequired'), 'warning'); return; }
    if (!prompt) { showToast(t('schedPanel.promptRequired'), 'warning'); return; }
    if (!value) { showToast(t('schedPanel.scheduleRequired'), 'warning'); return; }

    // 最大执行次数 / 截止时间仅对「间隔」类型生效，其余类型清空
    const maxRuns = type === 'interval'
      ? (parseInt(document.getElementById('schedFormMaxRuns').value, 10) || null)
      : null;
    const endAtRaw = type === 'interval' ? document.getElementById('schedFormEndAt').value : '';
    const endAt = endAtRaw ? new Date(endAtRaw).getTime() : null;

    const payload = {
      name,
      description: document.getElementById('schedFormDesc').value.trim(),
      prompt,
      schedule: type === 'once' ? { type, value, onceMode: onceModeSel.value } : { type, value },
      contextUrl: document.getElementById('schedFormUrl').value.trim() || null,
      contextMode: document.getElementById('schedFormContextMode').value || 'fetch',
      sessionId: document.getElementById('schedFormSession').value || null,
      maxRuns,
      endAt,
      enabled: editingTask ? editingTask.enabled : true,
    };

    try {
      const res = await send({
        type: editingTask ? 'SCHEDULED_TASK_UPDATE' : 'SCHEDULED_TASK_CREATE',
        task: editingTask ? { ...payload, id: editingTask.id } : payload,
      });
      if (res?.success) {
        showToast(t('schedPanel.saved'), 'success');
        closeForm();
        refreshTaskList();
      } else {
        showToast(res?.error || t('schedPanel.createFailed'), 'error');
      }
    } catch (e) {
      showToast(e?.message || t('schedPanel.createFailed'), 'error');
    }
  }

  // 后台定时任务执行状态：开始/结束时切换入口图标「运行中」动效
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'SCHEDULED_TASK_RUN_STATE' && message.taskId) {
      if (message.running) runningTaskIds.add(message.taskId);
      else runningTaskIds.delete(message.taskId);
      syncToggleRunning();
    }
  });

  // 后台定时任务执行完成（可能更新运行历史/状态/停用标记），面板打开时自动刷新列表
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'SCHEDULED_SESSION_UPDATED') {
      if (panel.classList.contains('open')) refreshTaskList().catch(() => {});
      // 结果已写入会话，滚动到底部让用户看到最新执行结果
      if (message.sessionId && message.sessionId === state.activeSessionId) {
        setTimeout(scrollChatToBottom, 600);
      }
    }
  });

  // AI 工具（后台）增删改定时任务：面板未感知到变化，收到广播后刷新
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'SCHEDULED_TASKS_CHANGED') refreshTaskList().catch(() => {});
  });

  updateScheduleInputs();
  setPanelOpen(false);
  // 初始同步一次：覆盖侧边栏在任务执行中（重新）加载、错过开始广播的场景
  refreshTaskList().catch(() => {});
}